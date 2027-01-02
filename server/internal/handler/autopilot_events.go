package handler

// App events that start automations: a task reaches a step, a pull request is
// merged into the branch a project releases from. Each becomes a job, kept in
// the database, that is dispatched like any other trigger.
//
// An automation never starts itself, directly or through another. What led to
// an event is read from what caused it: the automation that made the task, the
// chain of runs behind the agent that moved it, and, for moves the app makes on
// its own, the automations that moved it before.

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"strconv"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/multica-ai/multica/server/internal/events"
	"github.com/multica-ai/multica/server/internal/issueworkflow"
	"github.com/multica-ai/multica/server/internal/projectaccess"
	"github.com/multica-ai/multica/server/internal/service"
	"github.com/multica-ai/multica/server/internal/util"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
	"github.com/multica-ai/multica/server/pkg/protocol"
)

const (
	automationJobEvent = "event"

	// A run still going is looked at again this much later.
	automationSettleRecheck = 30 * time.Second
	// Long enough for the listeners of a move to have said who made it.
	automationStepDelay = 3 * time.Second
	// A machine reports the run behind a merge shortly after the merge is seen.
	automationMergeDelay  = time.Minute
	automationSweepEvery  = 5 * time.Second
	automationRecoverBack = 10 * time.Minute
	automationLease       = time.Minute
	// A stop for what the causes above could miss: one trigger does not start
	// more than this many runs for one task in a day.
	maxEventRunsPerTask = 5
	// Bounds the walk back through the runs behind a run.
	maxLineageDepth = 25
)

func issueIdentifier(prefix string, number int32) string {
	return prefix + "-" + strconv.Itoa(int(number))
}

// ── Lineage ─────────────────────────────────────────────────────────────────

type lineageSet struct {
	ids  []pgtype.UUID
	seen map[[16]byte]bool
	// visited guards the walk against cycles.
	visited map[[16]byte]bool
}

func newLineageSet() *lineageSet {
	return &lineageSet{seen: map[[16]byte]bool{}, visited: map[[16]byte]bool{}}
}

func (s *lineageSet) add(ids ...pgtype.UUID) {
	for _, id := range ids {
		if id.Valid && !s.seen[id.Bytes] {
			s.seen[id.Bytes] = true
			s.ids = append(s.ids, id)
		}
	}
}

// visit reports whether id is new to the walk.
func (s *lineageSet) visit(id pgtype.UUID) bool {
	if !id.Valid || s.visited[id.Bytes] {
		return false
	}
	s.visited[id.Bytes] = true
	return true
}

// addIssueBirth adds the automations that made the task or one above it.
func (h *Handler) addIssueBirth(ctx context.Context, set *lineageSet, workspaceID, issueID pgtype.UUID, depth int) {
	for ; depth < maxLineageDepth && set.visit(issueID); depth++ {
		issue, err := h.Queries.GetIssueInWorkspace(ctx, db.GetIssueInWorkspaceParams{ID: issueID, WorkspaceID: workspaceID})
		if err != nil {
			return
		}
		switch issue.OriginType.String {
		case "autopilot":
			set.add(issue.OriginID)
		case "agent_create", "quick_create":
			h.addTaskCause(ctx, set, workspaceID, issue.OriginID, depth+1)
		}
		born, err := h.Queries.ListIssueBirthLineage(ctx, issue.ID)
		if err != nil {
			slog.Warn("automation lineage: read runs failed", "issue_id", uuidToString(issue.ID), "error", err)
		}
		set.add(born...)
		rows, err := h.Queries.ListAutopilotLineage(ctx, db.ListAutopilotLineageParams{WorkspaceID: workspaceID, SubjectIds: []pgtype.UUID{issue.ID}})
		if err != nil {
			slog.Warn("automation lineage: read marks failed", "issue_id", uuidToString(issue.ID), "error", err)
		}
		for _, row := range rows {
			if row.Born {
				set.add(row.AutopilotID)
			}
		}
		issueID = issue.ParentIssueID
	}
}

// addTaskCause adds the automations behind a run: its own, that of its task,
// and those of the runs that started it.
func (h *Handler) addTaskCause(ctx context.Context, set *lineageSet, workspaceID, taskID pgtype.UUID, depth int) {
	if depth >= maxLineageDepth || !set.visit(taskID) {
		return
	}
	task, err := h.Queries.GetAgentTask(ctx, taskID)
	if err != nil {
		return
	}
	if task.AutopilotRunID.Valid {
		if run, err := h.Queries.GetAutopilotRun(ctx, task.AutopilotRunID); err == nil {
			set.add(run.AutopilotID)
			set.add(run.Lineage...)
		}
	}
	if task.IssueID.Valid {
		h.addIssueBirth(ctx, set, workspaceID, task.IssueID, depth+1)
	}
	h.addTaskCause(ctx, set, workspaceID, task.DelegatedFromTaskID, depth+1)
	h.addTaskCause(ctx, set, workspaceID, task.RetryOfTaskID, depth+1)
	if task.TriggerCommentID.Valid {
		comment, err := h.Queries.GetCommentInWorkspace(ctx, db.GetCommentInWorkspaceParams{ID: task.TriggerCommentID, WorkspaceID: workspaceID})
		if err == nil {
			h.addTaskCause(ctx, set, workspaceID, comment.SourceTaskID, depth+1)
		}
	}
}

// addAgentCause adds what led to the run an agent acts from: the task it named,
// else every run it has going.
func (h *Handler) addAgentCause(ctx context.Context, set *lineageSet, workspaceID pgtype.UUID, agentID, taskID string) {
	agent, err := util.ParseUUID(agentID)
	if err != nil {
		return
	}
	if id, err := util.ParseUUID(taskID); err == nil {
		if task, err := h.Queries.GetAgentTask(ctx, id); err == nil && task.AgentID == agent {
			h.addTaskCause(ctx, set, workspaceID, task.ID, 0)
			return
		}
	}
	tasks, err := h.Queries.ListAgentActiveTasks(ctx, agent)
	if err != nil {
		slog.Warn("automation lineage: read the agent's runs failed", "agent_id", agentID, "error", err)
		return
	}
	for _, task := range tasks {
		h.addTaskCause(ctx, set, workspaceID, task.ID, 0)
	}
}

// actorLineage is what led to the run an agent acts from.
func (h *Handler) actorLineage(ctx context.Context, workspaceID pgtype.UUID, agentID, taskID string) []pgtype.UUID {
	set := newLineageSet()
	h.addAgentCause(ctx, set, workspaceID, agentID, taskID)
	return set.ids
}

// ── Events ──────────────────────────────────────────────────────────────────

func (h *Handler) subscribeAutomations() {
	if h.Bus == nil || h.Queries == nil {
		return
	}
	moved := func(e events.Event) {
		payload, _ := e.Payload.(map[string]any)
		if e.Type == protocol.EventIssueUpdated {
			if changed, _ := payload["status_changed"].(bool); !changed {
				return
			}
		}
		id := ""
		switch issue := payload["issue"].(type) {
		case IssueResponse:
			id = issue.ID
		case map[string]any:
			id, _ = issue["id"].(string)
		}
		workspaceID, werr := util.ParseUUID(e.WorkspaceID)
		issueID, ierr := util.ParseUUID(id)
		if werr != nil || ierr != nil {
			return
		}
		taskID, _ := payload["actor_task_id"].(string)
		if err := h.noteStepReached(context.Background(), workspaceID, issueID, e.ActorType, e.ActorID, taskID); err != nil {
			slog.Warn("automation event: step not noted", "issue_id", id, "error", err)
		}
	}
	h.Bus.Subscribe(protocol.EventIssueCreated, moved)
	h.Bus.Subscribe(protocol.EventIssueUpdated, moved)
	// A run that ends has its findings dealt with at once.
	h.Bus.Subscribe(protocol.EventAutopilotRunDone, func(e events.Event) {
		payload, _ := e.Payload.(map[string]any)
		if settled, _ := payload["findings_settled"].(bool); settled {
			return
		}
		autopilotRaw, _ := payload["autopilot_id"].(string)
		runRaw, _ := payload["run_id"].(string)
		autopilotID, aerr := util.ParseUUID(autopilotRaw)
		runID, rerr := util.ParseUUID(runRaw)
		if aerr != nil || rerr != nil {
			return
		}
		if status, _ := payload["status"].(string); status == "completed" {
			if err := h.noteSilentRun(context.Background(), autopilotID, runID); err != nil {
				slog.Warn("automation: run not queued to be summed up", "run_id", runRaw, "error", err)
			}
		}
		if err := h.Queries.ScheduleAutopilotJob(context.Background(), db.ScheduleAutopilotJobParams{
			ScopeID: autopilotID, SubjectID: runID, DueAt: pgtype.Timestamptz{Time: time.Now(), Valid: true},
		}); err != nil {
			slog.Warn("automation: run not queued for its findings", "run_id", runRaw, "error", err)
		}
		h.kickAutomations()
	})
}

// noteSilentRun has a run that was asked for findings and reported none summed
// up like the others, so that its history says it found nothing. One that
// reported already has its job, which stays as it is.
func (h *Handler) noteSilentRun(ctx context.Context, autopilotID, runID pgtype.UUID) error {
	ap, err := h.Queries.GetAutopilot(ctx, autopilotID)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	if err != nil || ap.ExecutionMode != service.ExecutionModeFindings {
		return err
	}
	run, err := h.Queries.GetAutopilotRun(ctx, runID)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	if err != nil || service.DraftOf(run) != nil {
		return err
	}
	_, err = h.Queries.InsertAutopilotJob(ctx, db.InsertAutopilotJobParams{
		ScopeID: ap.ID, SubjectID: run.ID, Kind: automationJobSettle, WorkspaceID: ap.WorkspaceID, AutopilotID: ap.ID,
		DueAt: pgtype.Timestamptz{Time: time.Now(), Valid: true},
	})
	return err
}

// stepSubject names one stay of a task on a step, so that it starts a trigger
// once.
func stepSubject(issueID pgtype.UUID, entered pgtype.Timestamptz) pgtype.UUID {
	id := uuid.NewSHA1(uuid.UUID(issueID.Bytes), []byte("entry:"+strconv.FormatInt(entered.Time.UnixMicro(), 10)))
	return pgtype.UUID{Bytes: id, Valid: true}
}

// noteStepReached writes a job for each trigger that waits for the step the
// task is now on.
func (h *Handler) noteStepReached(ctx context.Context, workspaceID, issueID pgtype.UUID, actorType, actorID, taskID string) error {
	triggers, err := h.Queries.ListAutopilotEventTriggers(ctx, workspaceID)
	if err != nil || len(triggers) == 0 {
		return err
	}
	issue, err := h.Queries.GetIssueInWorkspace(ctx, db.GetIssueInWorkspaceParams{ID: issueID, WorkspaceID: workspaceID})
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	set := newLineageSet()
	switch actorType {
	case "agent":
		h.addAgentCause(ctx, set, workspaceID, actorID, taskID)
		// Kept on the task for the moves the app makes after this one.
		if len(set.ids) > 0 {
			if err := h.Queries.MarkAutopilotLineage(ctx, db.MarkAutopilotLineageParams{
				SubjectID: issue.ID, WorkspaceID: workspaceID, AutopilotIds: set.ids,
			}); err != nil {
				return err
			}
		}
	case "member":
		// A person's own move is a new cause: only who made the task counts.
	default:
		h.addIssueMarks(ctx, set, workspaceID, issue.ID)
	}
	entry, err := h.Queries.GetStepEntry(ctx, issue.ID)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	if entry.StatusKey != issue.Status {
		return nil
	}
	for _, row := range triggers {
		if err := h.queueStepEvent(ctx, row.AutopilotTrigger, row.Autopilot, issue, entry.EnteredAt, set); err != nil {
			return err
		}
	}
	return nil
}

// addIssueMarks adds every automation that ever moved the task.
func (h *Handler) addIssueMarks(ctx context.Context, set *lineageSet, workspaceID, issueID pgtype.UUID) {
	rows, err := h.Queries.ListAutopilotLineage(ctx, db.ListAutopilotLineageParams{WorkspaceID: workspaceID, SubjectIds: []pgtype.UUID{issueID}})
	if err != nil {
		slog.Warn("automation lineage: read marks failed", "issue_id", uuidToString(issueID), "error", err)
		return
	}
	for _, row := range rows {
		set.add(row.AutopilotID)
	}
}

// queueStepEvent writes the job of one trigger for one stay on a step, if the
// trigger waits for it.
func (h *Handler) queueStepEvent(ctx context.Context, trigger db.AutopilotTrigger, ap db.Autopilot, issue db.Issue, entered pgtype.Timestamptz, cause *lineageSet) error {
	wait := service.ParseAppEvent(trigger.AppEvent)
	if !trigger.Enabled || ap.Status != "active" || wait.Type != service.AppEventStepReached ||
		wait.StatusKey != issue.Status || issue.TriageState.Valid ||
		(ap.ProjectID.Valid && ap.ProjectID != issue.ProjectID) {
		return nil
	}
	if wait.WorkflowID != "" {
		def, _, err := issueworkflow.ForIssue(ctx, h.Queries, issue.WorkspaceID, issue.ProjectID, issue.WorkflowID)
		if err != nil {
			return err
		}
		if def == nil || uuidToString(def.ID) != wait.WorkflowID {
			return nil
		}
	}
	if !h.triggerOwnerSees(ctx, trigger, ap, issue.ProjectID) {
		return nil
	}
	set := newLineageSet()
	set.add(cause.ids...)
	h.addIssueBirth(ctx, set, issue.WorkspaceID, issue.ID, 0)
	payload, err := json.Marshal(map[string]any{
		"event": service.AppEventStepReached,
		"eventPayload": map[string]string{
			"issue_id": uuidToString(issue.ID), "task": issueIdentifier(h.getIssuePrefix(ctx, issue.WorkspaceID), issue.Number),
			"title": issue.Title, "status": issue.Status,
		},
	})
	if err != nil {
		return err
	}
	_, err = h.Queries.InsertAutopilotJob(ctx, db.InsertAutopilotJobParams{
		ScopeID: trigger.ID, SubjectID: stepSubject(issue.ID, entered), Kind: automationJobEvent,
		WorkspaceID: issue.WorkspaceID, AutopilotID: ap.ID, Lineage: set.ids, Payload: payload,
		DueAt: pgtype.Timestamptz{Time: time.Now().Add(automationStepDelay), Valid: true},
	})
	return err
}

// triggerOwnerSees keeps what happens in a private project from an automation
// whose owner cannot see it.
func (h *Handler) triggerOwnerSees(ctx context.Context, trigger db.AutopilotTrigger, ap db.Autopilot, projectID pgtype.UUID) bool {
	if !projectID.Valid {
		return true
	}
	principal := service.ResolveAutopilotTriggerPrincipal(ctx, h.Queries, trigger.ID, ap.ID, ap.WorkspaceID)
	if !principal.Valid {
		return false
	}
	hidden, err := projectaccess.ForPrincipals(ctx, h.Queries, ap.WorkspaceID, principal)
	return err == nil && hidden.CanSeeProject(projectID)
}

// noteAutomationPullRequest keeps, on a pull request a machine reports, what led
// to the run that touched it: a merge is traced through it when its job is
// dispatched, after the report came in.
func (h *Handler) noteAutomationPullRequest(ctx context.Context, workspaceID pgtype.UUID, owner, name string, number int32, taskID string) {
	task, err := util.ParseUUID(taskID)
	if err != nil {
		return
	}
	triggers, err := h.Queries.ListAutopilotEventTriggers(ctx, workspaceID)
	if err != nil || len(triggers) == 0 {
		return
	}
	pr, err := h.Queries.GetGitHubPullRequest(ctx, db.GetGitHubPullRequestParams{WorkspaceID: workspaceID, RepoOwner: owner, RepoName: name, PrNumber: number})
	if err != nil {
		return
	}
	set := newLineageSet()
	h.addTaskCause(ctx, set, workspaceID, task, 0)
	if len(set.ids) == 0 {
		return
	}
	if err := h.Queries.MarkAutopilotLineage(ctx, db.MarkAutopilotLineageParams{SubjectID: pr.ID, WorkspaceID: workspaceID, AutopilotIds: set.ids}); err != nil {
		slog.Warn("automation lineage: mark the pull request failed", "pull_request_id", uuidToString(pr.ID), "error", err)
	}
}

// noteAutomationMerge writes a job for each trigger that waits for a merge into
// a release branch.
func (h *Handler) noteAutomationMerge(ctx context.Context, prID pgtype.UUID) {
	if err := h.queueMergeEvents(ctx, prID); err != nil {
		slog.Warn("automation event: merge not noted", "pull_request_id", uuidToString(prID), "error", err)
	}
}

func (h *Handler) queueMergeEvents(ctx context.Context, prID pgtype.UUID) error {
	pr, err := h.Queries.GetGitHubPullRequestByID(ctx, prID)
	if err != nil {
		return err
	}
	triggers, err := h.Queries.ListAutopilotEventTriggers(ctx, pr.WorkspaceID)
	if err != nil || len(triggers) == 0 {
		return err
	}
	repos, err := h.releaseRepositories(ctx, pr.WorkspaceID)
	if err != nil {
		return err
	}
	released := []releaseRepository{}
	for _, repo := range repos {
		// A merge from before the branch was named is history, not an event.
		if repo.takes(pr.RepoOwner, pr.RepoName, pr.BaseRef.String) && !(pr.MergedAt.Valid && repo.since.Valid && pr.MergedAt.Time.Before(repo.since.Time)) {
			released = append(released, repo)
		}
	}
	if len(released) == 0 {
		return nil
	}
	issueIDs, err := h.Queries.ListIssueIDsForPullRequest(ctx, pr.ID)
	if err != nil {
		return err
	}
	set := newLineageSet()
	marks, err := h.Queries.ListAutopilotLineage(ctx, db.ListAutopilotLineageParams{WorkspaceID: pr.WorkspaceID, SubjectIds: []pgtype.UUID{pr.ID}})
	if err != nil {
		return err
	}
	for _, mark := range marks {
		set.add(mark.AutopilotID)
	}
	for _, id := range issueIDs {
		h.addIssueBirth(ctx, set, pr.WorkspaceID, id, 0)
	}
	for _, row := range triggers {
		trigger, ap := row.AutopilotTrigger, row.Autopilot
		if !trigger.Enabled || ap.Status != "active" || service.ParseAppEvent(trigger.AppEvent).Type != service.AppEventReleaseMerged ||
			(pr.MergedAt.Valid && pr.MergedAt.Time.Before(trigger.CreatedAt.Time)) {
			continue
		}
		for _, repo := range released {
			if (ap.ProjectID.Valid && ap.ProjectID != repo.projectID) || !h.triggerOwnerSees(ctx, trigger, ap, repo.projectID) {
				continue
			}
			// A merge nothing traces, seen while the automation itself is at
			// work, is taken as its own.
			if len(issueIDs) == 0 && len(marks) == 0 {
				active, err := h.Queries.HasActiveAutopilotRun(ctx, ap.ID)
				if err != nil {
					return err
				}
				if active {
					continue
				}
			}
			payload, err := json.Marshal(map[string]any{
				"event": service.AppEventReleaseMerged,
				"eventPayload": map[string]string{
					"pull_request": pr.HtmlUrl, "title": pr.Title, "branch": pr.BaseRef.String,
				},
			})
			if err != nil {
				return err
			}
			if _, err := h.Queries.InsertAutopilotJob(ctx, db.InsertAutopilotJobParams{
				ScopeID: trigger.ID, SubjectID: pr.ID, Kind: automationJobEvent, WorkspaceID: pr.WorkspaceID,
				AutopilotID: ap.ID, Lineage: set.ids, Payload: payload,
				DueAt: pgtype.Timestamptz{Time: time.Now().Add(automationMergeDelay), Valid: true},
			}); err != nil {
				return err
			}
			break
		}
	}
	return nil
}

// ── Jobs ────────────────────────────────────────────────────────────────────

func (h *Handler) kickAutomations() {
	select {
	case h.automationKick <- struct{}{}:
	default:
	}
}

// RunAutomationSweeper deals with the jobs of automations until ctx ends.
func (h *Handler) RunAutomationSweeper(ctx context.Context) {
	ticker := time.NewTicker(automationSweepEvery)
	defer ticker.Stop()
	recovered := time.Time{}
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		case <-h.automationKick:
		}
		if time.Since(recovered) >= time.Minute {
			recovered = time.Now()
			if err := h.RecoverAutomationEvents(ctx, recovered.Add(-automationRecoverBack), recovered.Add(-automationSettleRecheck)); err != nil {
				slog.Warn("automation events: recovery failed", "error", err)
			}
		}
		if err := h.ProcessAutomationJobs(ctx, pgtype.UUID{}); err != nil && ctx.Err() == nil {
			slog.Warn("automation jobs failed", "error", err)
		}
	}
}

// RecoverAutomationEvents writes the jobs of events between since and until
// that a stopped server did not.
func (h *Handler) RecoverAutomationEvents(ctx context.Context, since, until time.Time) error {
	from, to := pgtype.Timestamptz{Time: since, Valid: true}, pgtype.Timestamptz{Time: until, Valid: true}
	steps, err := h.Queries.ListRecentStepEvents(ctx, db.ListRecentStepEventsParams{Since: from, Until: to})
	if err != nil {
		return err
	}
	for _, step := range steps {
		trigger, err := h.Queries.GetAutopilotTrigger(ctx, step.TriggerID)
		if err != nil {
			continue
		}
		ap, err := h.Queries.GetAutopilot(ctx, step.AutopilotID)
		if err != nil {
			continue
		}
		issue, err := h.Queries.GetIssueInWorkspace(ctx, db.GetIssueInWorkspaceParams{ID: step.IssueID, WorkspaceID: step.WorkspaceID})
		if err != nil || issue.Status != step.StatusKey {
			continue
		}
		// Who moved it is not known any more: every automation that did counts.
		set := newLineageSet()
		h.addIssueMarks(ctx, set, issue.WorkspaceID, issue.ID)
		if err := h.queueStepEvent(ctx, trigger, ap, issue, step.EnteredAt, set); err != nil {
			return err
		}
	}
	merges, err := h.Queries.ListMissedMergeEvents(ctx, db.ListMissedMergeEventsParams{Since: from, Until: to})
	if err != nil {
		return err
	}
	for _, merge := range merges {
		h.noteAutomationMerge(ctx, merge.PullRequestID)
	}
	return nil
}

// ProcessAutomationJobs deals with the jobs that are due, of one workspace or,
// with an invalid id, of all.
func (h *Handler) ProcessAutomationJobs(ctx context.Context, workspaceID pgtype.UUID) error {
	jobs, err := h.Queries.ClaimDueAutopilotJobs(ctx, db.ClaimDueAutopilotJobsParams{
		WorkspaceID: workspaceID, Max: 50, LeaseSeconds: int32(automationLease / time.Second),
	})
	if err != nil {
		return err
	}
	var failed error
	for _, job := range jobs {
		// A job that fails keeps its lease and is taken up again after it.
		var err error
		switch job.Kind {
		case automationJobSettle:
			err = h.processSettleJob(ctx, job)
		case automationJobEvent:
			err = h.processEventJob(ctx, job)
		}
		if err != nil {
			slog.Warn("automation job failed", "kind", job.Kind, "autopilot_id", uuidToString(job.AutopilotID), "error", err)
			failed = errors.Join(failed, err)
		}
	}
	return failed
}

func (h *Handler) finishAutomationJob(ctx context.Context, job db.AutopilotJob, runID pgtype.UUID, note string) error {
	return h.Queries.FinishAutopilotJob(ctx, db.FinishAutopilotJobParams{
		ScopeID: job.ScopeID, SubjectID: job.SubjectID, RunID: runID, Note: pgtype.Text{String: note, Valid: note != ""},
	})
}

func (h *Handler) deferAutomationJob(ctx context.Context, job db.AutopilotJob, due time.Time) error {
	return h.Queries.ScheduleAutopilotJob(ctx, db.ScheduleAutopilotJobParams{
		ScopeID: job.ScopeID, SubjectID: job.SubjectID, DueAt: pgtype.Timestamptz{Time: due, Valid: true},
	})
}

func (h *Handler) processSettleJob(ctx context.Context, job db.AutopilotJob) error {
	err := h.settleAutomationRun(ctx, job.AutopilotID, job.SubjectID)
	if errors.Is(err, errRunNotEnded) {
		return h.deferAutomationJob(ctx, job, time.Now().Add(automationSettleRecheck))
	}
	if err != nil {
		return err
	}
	return h.finishAutomationJob(ctx, job, job.SubjectID, "")
}

func (h *Handler) processEventJob(ctx context.Context, job db.AutopilotJob) error {
	trigger, err := h.Queries.GetAutopilotTrigger(ctx, job.ScopeID)
	if errors.Is(err, pgx.ErrNoRows) {
		return h.finishAutomationJob(ctx, job, pgtype.UUID{}, "trigger_gone")
	}
	if err != nil {
		return err
	}
	ap, err := h.Queries.GetAutopilot(ctx, job.AutopilotID)
	if errors.Is(err, pgx.ErrNoRows) {
		return h.finishAutomationJob(ctx, job, pgtype.UUID{}, "autopilot_gone")
	}
	if err != nil {
		return err
	}
	if !trigger.Enabled || ap.Status != "active" {
		return h.finishAutomationJob(ctx, job, pgtype.UUID{}, "switched_off")
	}
	cause := newLineageSet()
	cause.add(job.Lineage...)
	if service.ParseAppEvent(trigger.AppEvent).Type == service.AppEventReleaseMerged {
		// A machine may have named the run behind the merge since.
		h.addIssueMarks(ctx, cause, ap.WorkspaceID, job.SubjectID)
	}
	if cause.seen[ap.ID.Bytes] {
		return h.finishAutomationJob(ctx, job, pgtype.UUID{}, "own_work")
	}
	workspace, err := h.Queries.GetWorkspace(ctx, ap.WorkspaceID)
	if err != nil {
		return err
	}
	quiet, _ := service.ResolveEffectiveQuietHours(ap.QuietHours, service.ParseWorkspaceAutomationSettings(workspace.Settings).QuietHours)
	if inside, end := quiet.Boundary(time.Now()); inside {
		return h.deferAutomationJob(ctx, job, end)
	}
	var envelope struct {
		EventPayload struct {
			IssueID string `json:"issue_id"`
		} `json:"eventPayload"`
	}
	_ = json.Unmarshal(job.Payload, &envelope)
	if id := envelope.EventPayload.IssueID; id != "" {
		var runs int
		if err := h.DB.QueryRow(ctx, `
SELECT count(*) FROM autopilot_job
WHERE scope_id = $1 AND payload->'eventPayload'->>'issue_id' = $2 AND run_id IS NOT NULL
  AND created_at > now() - interval '1 day'`, job.ScopeID, id).Scan(&runs); err != nil {
			return err
		}
		if runs >= maxEventRunsPerTask {
			return h.finishAutomationJob(ctx, job, pgtype.UUID{}, "too_often")
		}
	}
	run, err := h.AutopilotService.DispatchAutopilotForEvent(ctx, ap, trigger.ID, uuidToString(job.SubjectID), job.Payload, cause.ids)
	if run == nil {
		if err != nil {
			return err
		}
		return h.finishAutomationJob(ctx, job, pgtype.UUID{}, "no_run")
	}
	if err != nil {
		// The run says what went wrong.
		slog.Warn("automation event: dispatch failed", "autopilot_id", uuidToString(ap.ID), "run_id", uuidToString(run.ID), "error", err)
	}
	if err := h.Queries.TouchAutopilotTriggerFiredAt(ctx, trigger.ID); err != nil {
		slog.Warn("automation event: touch the trigger failed", "trigger_id", uuidToString(trigger.ID), "error", err)
	}
	return h.finishAutomationJob(ctx, job, run.ID, "")
}

// noteActingTask names, for the listeners in this process, the run an agent
// moved a task from.
func noteActingTask(payload map[string]any, r *http.Request, actorType string) {
	if actorType == "agent" {
		payload["actor_task_id"] = r.Header.Get("X-Task-ID")
	}
}
