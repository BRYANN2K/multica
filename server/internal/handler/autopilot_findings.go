package handler

// Findings: what a run of an automation reports, and the tasks they become once
// the run has ended. A finding is stored before anything else happens and each
// step of the way is marked on it, so a server stopped in between takes it up
// again where it was.

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/multica-ai/multica/server/internal/fieldlimit"
	"github.com/multica-ai/multica/server/internal/inbox"
	"github.com/multica-ai/multica/server/internal/issuestatus"
	"github.com/multica-ai/multica/server/internal/issueworkflow"
	"github.com/multica-ai/multica/server/internal/logger"
	"github.com/multica-ai/multica/server/internal/projectaccess"
	"github.com/multica-ai/multica/server/internal/service"
	"github.com/multica-ai/multica/server/internal/util"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
	"github.com/multica-ai/multica/server/pkg/dbid"
	"github.com/multica-ai/multica/server/pkg/protocol"
)

// AutomationFindingInboxType tells a member who asked of a serious finding.
const AutomationFindingInboxType = "autopilot_finding"

const (
	findingOpened    = "opened"
	findingAdded     = "added"
	findingEscalated = "escalated"
	findingOverCap   = "over_cap"
	findingKept      = "kept"

	automationJobSettle = "settle"
)

// errFindingTaken: another worker dealt with the finding first.
var errFindingTaken = errors.New("finding already dealt with")

type reportFindingRequest struct {
	Key      string `json:"key"`
	Title    string `json:"title"`
	Body     string `json:"body"`
	Severity string `json:"severity"`
	Source   string `json:"source"`
	// CannotCheck is set instead of a finding: the run could not look, so it
	// must not read as having found nothing.
	CannotCheck string `json:"cannot_check"`
}

func (req *reportFindingRequest) validate() string {
	req.Key = strings.TrimSpace(sanitizeNullBytes(req.Key))
	req.Title = strings.TrimSpace(sanitizeNullBytes(req.Title))
	req.Body = strings.TrimSpace(sanitizeNullBytes(req.Body))
	req.Source = strings.TrimSpace(sanitizeNullBytes(req.Source))
	req.CannotCheck = strings.TrimSpace(sanitizeNullBytes(req.CannotCheck))
	runes := utf8.RuneCountInString
	switch {
	case req.CannotCheck != "":
		if runes(req.CannotCheck) > service.MaxUncheckedReasonRunes {
			return "cannot_check must be at most 2000 characters"
		}
	case req.Key == "" || runes(req.Key) > service.MaxFindingKeyRunes || strings.ContainsAny(req.Key, "\r\n"):
		return "key must be one line of 1-200 characters"
	case req.Title == "" || runes(req.Title) > service.MaxFindingTitleRunes:
		return "title must be 1-256 characters"
	case service.SeverityRank(req.Severity) == len(service.FindingSeverities):
		return "severity must be critical, high, medium or low"
	case runes(req.Body) > service.MaxFindingBodyRunes:
		return "body must be at most 50000 characters"
	case runes(req.Source) > service.MaxFindingSourceRunes:
		return "source must be at most 500 characters"
	}
	return ""
}

// ReportAutopilotFinding is POST /api/autopilots/findings, for the agent of a
// run of an automation that opens tasks from findings. The run is the one of the
// caller's task; nobody reports into another's.
func (h *Handler) ReportAutopilotFinding(w http.ResponseWriter, r *http.Request) {
	workspaceID := h.resolveWorkspaceID(r)
	userID, ok := requireUserID(w, r)
	if !ok {
		return
	}
	actorType, actorID := h.resolveActor(r, userID, workspaceID)
	taskID, err := util.ParseUUID(r.Header.Get("X-Task-ID"))
	if actorType != "agent" || err != nil {
		writeErrorCode(w, http.StatusForbidden, "findings_need_a_run", "only the agent of an automation's run reports findings")
		return
	}
	var req reportFindingRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<19)).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	if msg := req.validate(); msg != "" {
		writeError(w, http.StatusBadRequest, msg)
		return
	}
	ctx := r.Context()
	fail := func(err error) {
		slog.Warn("ReportAutopilotFinding failed", append(logger.RequestAttrs(r), "error", err)...)
		writeError(w, http.StatusInternalServerError, "failed to record the finding")
	}
	refuse := func() {
		writeErrorCode(w, http.StatusConflict, "findings_not_expected", "this task is not a running run of an automation that takes findings")
	}
	task, err := h.Queries.GetAgentTask(ctx, taskID)
	if err != nil || uuidToString(task.AgentID) != actorID || !task.AutopilotRunID.Valid ||
		(task.Status != "running" && task.Status != "dispatched") {
		refuse()
		return
	}
	tx, err := h.TxStarter.Begin(ctx)
	if err != nil {
		fail(err)
		return
	}
	defer tx.Rollback(ctx)
	qtx := h.Queries.WithTx(tx)
	run, err := qtx.LockAutopilotRunForReport(ctx, task.AutopilotRunID)
	if errors.Is(err, pgx.ErrNoRows) {
		refuse()
		return
	}
	if err != nil {
		fail(err)
		return
	}
	ap, err := qtx.GetAutopilot(ctx, run.AutopilotID)
	if err != nil {
		fail(err)
		return
	}
	if uuidToString(ap.WorkspaceID) != workspaceID || ap.ExecutionMode != service.ExecutionModeFindings ||
		(run.Status != "running" && run.Status != "pending") || service.DraftOf(run) != nil {
		refuse()
		return
	}
	reported := 0
	if req.CannotCheck != "" {
		summary, err := json.Marshal(map[string]string{"unchecked": req.CannotCheck})
		if err != nil {
			fail(err)
			return
		}
		if err := qtx.SetAutopilotRunFindingsSummary(ctx, db.SetAutopilotRunFindingsSummaryParams{ID: run.ID, Summary: summary}); err != nil {
			fail(err)
			return
		}
	} else {
		existing, err := qtx.ListAutopilotRunFindings(ctx, db.ListAutopilotRunFindingsParams{AutopilotID: ap.ID, RunID: run.ID})
		if err != nil {
			fail(err)
			return
		}
		again := slices.ContainsFunc(existing, func(f db.AutopilotFinding) bool { return f.Key == req.Key })
		if !again && len(existing) >= service.MaxFindingsPerRun {
			writeErrorCode(w, http.StatusConflict, "too_many_findings", "this run already reported 200 findings; sum up the rest in one of them")
			return
		}
		if _, err := qtx.UpsertAutopilotFinding(ctx, db.UpsertAutopilotFindingParams{
			AutopilotID: ap.ID, Key: req.Key, RunID: run.ID, WorkspaceID: ap.WorkspaceID, ProjectID: ap.ProjectID,
			Title: req.Title, Body: req.Body, Severity: req.Severity, Source: req.Source,
			ReporterUserID: task.OriginatorUserID,
		}); err != nil {
			fail(err)
			return
		}
		reported = len(existing)
		if !again {
			reported++
		}
	}
	if _, err := qtx.InsertAutopilotJob(ctx, db.InsertAutopilotJobParams{
		ScopeID: ap.ID, SubjectID: run.ID, Kind: automationJobSettle, WorkspaceID: ap.WorkspaceID, AutopilotID: ap.ID,
		DueAt: pgtype.Timestamptz{Time: time.Now().Add(automationSettleRecheck), Valid: true},
	}); err != nil {
		fail(err)
		return
	}
	if err := tx.Commit(ctx); err != nil {
		fail(err)
		return
	}
	if req.CannotCheck == "" {
		h.tellSeriousFinding(ctx, ap, run, req)
	}
	writeJSON(w, http.StatusOK, map[string]any{"run_id": uuidToString(run.ID), "reported": reported})
}

// tellSeriousFinding tells at once whoever asked to hear of a serious finding:
// an inbox item waits for no run to end and for no quiet hours. A finding whose
// task is open and no worse than before was already said.
func (h *Handler) tellSeriousFinding(ctx context.Context, ap db.Autopilot, run db.AutopilotRun, req reportFindingRequest) {
	policy := service.ParseFindingPolicy(ap.FindingPolicy)
	if !policy.Serious(req.Severity) || len(policy.NotifyUserIDs) == 0 {
		return
	}
	history, err := h.Queries.GetAutopilotFindingsByKey(ctx, db.GetAutopilotFindingsByKeyParams{AutopilotID: ap.ID, Key: req.Key, ProjectID: ap.ProjectID})
	if err != nil {
		slog.Warn("finding notice: read the key failed", "autopilot_id", uuidToString(ap.ID), "error", err)
	}
	resolver := issuestatus.NewResolver(ap.WorkspaceID)
	for _, past := range history {
		if !h.statusIsOver(ctx, resolver, past.IssueStatus) && service.SeverityRank(past.Severity) <= service.SeverityRank(req.Severity) {
			return
		}
	}
	details, err := json.Marshal(map[string]string{
		"autopilot_id": uuidToString(ap.ID), "run_id": uuidToString(run.ID),
		"autopilot_title": ap.Title, "severity": req.Severity, "key": req.Key,
	})
	if err != nil {
		return
	}
	for _, raw := range policy.NotifyUserIDs {
		userID, err := util.ParseUUID(raw)
		if err != nil {
			continue
		}
		// A member who left, or can no longer see the project, hears nothing.
		if _, err := h.getWorkspaceMember(ctx, raw, uuidToString(ap.WorkspaceID)); err != nil {
			continue
		}
		hidden, err := projectaccess.ForPrincipals(ctx, h.Queries, ap.WorkspaceID, userID)
		if err != nil || !hidden.CanSeeProject(ap.ProjectID) {
			continue
		}
		if already, err := h.findingAlreadyTold(ctx, ap.WorkspaceID, userID, run.ID, req.Key); err != nil || already {
			continue
		}
		if _, _, err := inbox.Deliver(ctx, h.Queries, h.Bus, inbox.Notification{
			Params: db.CreateInboxItemParams{
				ID: dbid.NewV7(), WorkspaceID: ap.WorkspaceID, RecipientType: "member", RecipientID: userID,
				Type: AutomationFindingInboxType, Severity: "action_required", Title: req.Title,
				Body:      pgtype.Text{String: ap.Title, Valid: true},
				ActorType: pgtype.Text{String: "system", Valid: true}, Details: details,
			},
		}); err != nil {
			slog.Warn("finding notice: deliver failed", "autopilot_id", uuidToString(ap.ID), "error", err)
		}
	}
}

// findingAlreadyTold: a run that reports a key twice says it once.
func (h *Handler) findingAlreadyTold(ctx context.Context, workspaceID, userID, runID pgtype.UUID, key string) (bool, error) {
	var told bool
	err := h.DB.QueryRow(ctx, `
SELECT EXISTS (
    SELECT 1 FROM inbox_item
    WHERE workspace_id = $1 AND recipient_type = 'member' AND recipient_id = $2 AND type = $3
      AND details->>'run_id' = $4 AND details->>'key' = $5
)`, workspaceID, userID, AutomationFindingInboxType, uuidToString(runID), key).Scan(&told)
	return told, err
}

// statusIsOver reports whether a task on the status is done or cancelled.
func (h *Handler) statusIsOver(ctx context.Context, resolver *issuestatus.Resolver, status string) bool {
	switch resolver.Effective(ctx, h.issueStatusCatalog(), status) {
	case issuestatus.Done, issuestatus.Cancelled:
		return true
	}
	return false
}

// ── Settling a run ──────────────────────────────────────────────────────────

var errRunNotEnded = errors.New("the run has not ended")

// settleAutomationRun turns the findings of an ended run into tasks, the worst
// first. A run that failed keeps what it reported before it did, and stays
// failed. Calling it again does only what is left to do.
func (h *Handler) settleAutomationRun(ctx context.Context, autopilotID, runID pgtype.UUID) error {
	run, err := h.Queries.GetAutopilotRun(ctx, runID)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	switch run.Status {
	case "completed", "failed":
	case "skipped":
		return nil
	default:
		return errRunNotEnded
	}
	ap, err := h.Queries.GetAutopilot(ctx, autopilotID)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	list := func() ([]db.AutopilotFinding, error) {
		return h.Queries.ListAutopilotRunFindings(ctx, db.ListAutopilotRunFindingsParams{AutopilotID: ap.ID, RunID: run.ID})
	}
	findings, err := list()
	if err != nil {
		return err
	}
	problem := ""
	for _, f := range findings {
		if f.Outcome.Valid {
			continue
		}
		why, err := h.decideFinding(ctx, ap, run, f)
		if err != nil && !errors.Is(err, errFindingTaken) {
			return fmt.Errorf("finding %q: %w", f.Key, err)
		}
		if why != "" {
			problem = why
		}
	}
	if findings, err = list(); err != nil {
		return err
	}
	for _, f := range findings {
		if f.FollowedUpAt.Valid || !f.Outcome.Valid {
			continue
		}
		if err := h.followUpFinding(ctx, ap, f); err != nil {
			return fmt.Errorf("finding %q: %w", f.Key, err)
		}
		if err := h.Queries.MarkAutopilotFindingFollowedUp(ctx, db.MarkAutopilotFindingFollowedUpParams{AutopilotID: ap.ID, Key: f.Key, RunID: run.ID}); err != nil {
			return err
		}
	}
	return h.sumUpRun(ctx, ap, run.ID, findings, problem)
}

// sumUpRun writes on the run what became of its findings.
func (h *Handler) sumUpRun(ctx context.Context, ap db.Autopilot, runID pgtype.UUID, findings []db.AutopilotFinding, problem string) error {
	tx, err := h.TxStarter.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	qtx := h.Queries.WithTx(tx)
	run, err := qtx.LockAutopilotRunForSettle(ctx, runID)
	if err != nil {
		return err
	}
	var stored struct {
		findingsSummary
		Unchecked string `json:"unchecked,omitempty"`
	}
	if len(run.FindingsSummary) > 0 {
		_ = json.Unmarshal(run.FindingsSummary, &stored)
	}
	if problem != "" {
		stored.Problem = problem
	}
	stored.Reported, stored.Opened, stored.Added, stored.Over = len(findings), 0, 0, []findingsSummaryRow{}
	for _, f := range findings {
		switch f.Outcome.String {
		case findingOpened:
			stored.Opened++
		case findingAdded, findingEscalated:
			stored.Added++
		case findingOverCap, findingKept:
			stored.Over = append(stored.Over, findingsSummaryRow{Key: f.Key, Title: f.Title, Severity: f.Severity})
		}
	}
	summary, err := json.Marshal(stored)
	if err != nil {
		return err
	}
	if err := qtx.SetAutopilotRunFindingsSummary(ctx, db.SetAutopilotRunFindingsSummaryParams{ID: run.ID, Summary: summary}); err != nil {
		return err
	}
	if stored.Unchecked != "" {
		if err := qtx.FailAutopilotRunUnchecked(ctx, db.FailAutopilotRunUncheckedParams{ID: run.ID, Reason: stored.Unchecked}); err != nil {
			return err
		}
		run.Status = "failed"
	}
	if err := tx.Commit(ctx); err != nil {
		return err
	}
	h.publish(protocol.EventAutopilotRunDone, uuidToString(ap.WorkspaceID), "system", "", map[string]any{
		"run_id": uuidToString(run.ID), "autopilot_id": uuidToString(ap.ID), "status": run.Status, "findings_settled": true,
	})
	return nil
}

// errFindingMoved: what was read before creating the task no longer holds.
var errFindingMoved = errors.New("the findings of this key or run changed")

// decideFinding settles what one finding becomes: an outcome alone, or a task
// made by the function every finding goes through. It returns why the task
// could not take the road chosen, if it could not.
func (h *Handler) decideFinding(ctx context.Context, ap db.Autopilot, run db.AutopilotRun, f db.AutopilotFinding) (string, error) {
	var standing pgtype.UUID
	for attempt := 1; ; attempt++ {
		problem, born, err := h.weighFinding(ctx, ap, run, f, standing)
		if err != nil || born == nil {
			return problem, err
		}
		standing, err = h.openFindingTask(ctx, ap, run, f, *born)
		if err == nil && !standing.Valid {
			return problem, nil
		}
		if err != nil && !errors.Is(err, errFindingMoved) {
			return "", err
		}
		if attempt == handoffWriteRetries {
			return "", errFindingMoved
		}
	}
}

// openFindingTask creates the task of a finding and writes, with it, that the
// finding opened it. When another run opened the task of this key first, it
// returns that one.
func (h *Handler) openFindingTask(ctx context.Context, ap db.Autopilot, run db.AutopilotRun, f db.AutopilotFinding, born findingBirth) (pgtype.UUID, error) {
	policy := service.ParseFindingPolicy(ap.FindingPolicy)
	scope := "autopilot:" + uuidToString(ap.ID) + ":" + uuidToString(f.ProjectID)
	if !policy.UpdateOpen {
		// Every run opens its own task for the key.
		scope += ":" + uuidToString(run.ID)
	}
	results, err := h.CreateFindingTasks(ctx, FindingBatch{
		Project: born.project, Scope: scope, WhileOpen: true, HoldRuns: true,
		Actor:    linkActor{Type: born.task.params.CreatorType, ID: born.task.params.CreatorID},
		Findings: []FindingInput{{Key: f.Key, planned: &born.task}},
		InTx: func(ctx context.Context, _ pgx.Tx, qtx *db.Queries, issues []db.Issue) error {
			if _, err := qtx.LockAutopilotRunForSettle(ctx, run.ID); err != nil {
				return err
			}
			opened, err := qtx.CountOpenedAutopilotFindings(ctx, db.CountOpenedAutopilotFindingsParams{AutopilotID: ap.ID, RunID: run.ID})
			if err != nil {
				return err
			}
			if opened >= int64(policy.Cap) {
				return errFindingMoved
			}
			issue := issues[0]
			if err := service.SubscribeAutomationIssue(ctx, qtx, ap.ID, issue.ID); err != nil {
				return err
			}
			if err := qtx.MarkAutopilotLineage(ctx, db.MarkAutopilotLineageParams{
				SubjectID: issue.ID, WorkspaceID: ap.WorkspaceID, Born: true,
				AutopilotIds: append(append([]pgtype.UUID{}, run.Lineage...), ap.ID),
			}); err != nil {
				return err
			}
			return writeFindingOutcome(ctx, qtx, f, findingOpened, issue.ID)
		},
	})
	if err != nil {
		return pgtype.UUID{}, err
	}
	if !results[0].Created {
		return results[0].Link.TargetIssueID, nil
	}
	return pgtype.UUID{}, nil
}

func writeFindingOutcome(ctx context.Context, qtx *db.Queries, f db.AutopilotFinding, outcome string, issueID pgtype.UUID) error {
	n, err := qtx.DecideAutopilotFinding(ctx, db.DecideAutopilotFindingParams{
		Outcome: pgtype.Text{String: outcome, Valid: true}, IssueID: issueID,
		AutopilotID: f.AutopilotID, Key: f.Key, RunID: f.RunID,
	})
	if err == nil && n == 0 {
		return errFindingTaken
	}
	return err
}

// weighFinding writes the outcome of a finding that makes no task, and plans
// the task of one that does. standing is a task known to be open for the key.
func (h *Handler) weighFinding(ctx context.Context, ap db.Autopilot, run db.AutopilotRun, f db.AutopilotFinding, standing pgtype.UUID) (string, *findingBirth, error) {
	tx, err := h.TxStarter.Begin(ctx)
	if err != nil {
		return "", nil, err
	}
	defer tx.Rollback(ctx)
	qtx := h.Queries.WithTx(tx)
	// The run first, then the key: the order every worker takes them in.
	if _, err := qtx.LockAutopilotRunForSettle(ctx, run.ID); err != nil {
		return "", nil, err
	}
	if err := qtx.LockIssueDuplicateKey(ctx, "automation-finding:"+uuidToString(ap.ID)+":"+uuidToString(f.ProjectID)+":"+f.Key); err != nil {
		return "", nil, err
	}
	decide := func(outcome string, issueID pgtype.UUID) error {
		if err := writeFindingOutcome(ctx, qtx, f, outcome, issueID); err != nil {
			return err
		}
		return tx.Commit(ctx)
	}

	history, err := qtx.GetAutopilotFindingsByKey(ctx, db.GetAutopilotFindingsByKeyParams{AutopilotID: ap.ID, Key: f.Key, ProjectID: f.ProjectID})
	if err != nil {
		return "", nil, err
	}
	resolver := issuestatus.NewResolver(ap.WorkspaceID)
	open, previous := standing, pgtype.UUID{}
	for _, past := range history {
		switch {
		case h.statusIsOver(ctx, resolver, past.IssueStatus):
			if !previous.Valid {
				previous = past.IssueID
			}
		case !open.Valid:
			open = past.IssueID
		}
	}
	policy := service.ParseFindingPolicy(ap.FindingPolicy)
	if open.Valid && policy.UpdateOpen {
		worst := len(service.FindingSeverities)
		for _, past := range history {
			if past.IssueID == open {
				worst = min(worst, service.SeverityRank(past.Severity))
			}
		}
		outcome := findingAdded
		if service.SeverityRank(f.Severity) < worst {
			outcome = findingEscalated
		}
		return "", nil, decide(outcome, open)
	}
	opened, err := qtx.CountOpenedAutopilotFindings(ctx, db.CountOpenedAutopilotFindingsParams{AutopilotID: ap.ID, RunID: run.ID})
	if err != nil {
		return "", nil, err
	}
	if opened >= int64(policy.Cap) {
		return "", nil, decide(findingOverCap, pgtype.UUID{})
	}

	in := automationPlaceInput(ap, policy)
	in.ProjectID = f.ProjectID
	place, err := service.ResolveAutomationPlace(ctx, qtx, in)
	if err != nil {
		return "", nil, err
	}
	if place.Problem == service.PlaceProjectArchived {
		// An archived project takes no new task: the finding stays on the run.
		return place.Problem, nil, decide(findingKept, pgtype.UUID{})
	}
	born, err := h.findingTask(ctx, qtx, ap, run, f, place, open, previous)
	if err != nil {
		return "", nil, err
	}
	return place.Problem, &born, nil
}

// findingBirth is the task a finding is about to become, and the project it is in,
// which only names the workspace when there is none.
type findingBirth struct {
	project db.Project
	task    plannedTask
}

// findingTask says where the task of a finding is born and who holds it.
func (h *Handler) findingTask(
	ctx context.Context, qtx *db.Queries, ap db.Autopilot, run db.AutopilotRun, f db.AutopilotFinding,
	place service.AutomationPlace, open, previous pgtype.UUID,
) (findingBirth, error) {
	born := findingBirth{project: place.Project}
	born.project.WorkspaceID = ap.WorkspaceID
	task := service.IssueCreateParams{
		WorkspaceID: ap.WorkspaceID, ProjectID: place.Project.ID, Title: f.Title,
		Status: issueworkflow.StartStatus, Priority: service.SeverityPriority(f.Severity),
		OriginType: pgtype.Text{String: "autopilot", Valid: true}, OriginID: ap.ID,
		// The key says whether the task exists, not its title.
		AllowDuplicate: true,
	}
	assign := func(holderType string, id pgtype.UUID) {
		task.AssigneeType, task.AssigneeID = pgtype.Text{String: holderType, Valid: holderType != ""}, id
	}
	assign(ap.AssigneeType, ap.AssigneeID)
	agent, err := h.automationAgent(ctx, qtx, ap)
	if err != nil {
		return born, err
	}
	person := h.automationPerson(ctx, ap, run, place.Project)
	task.CreatorType, task.CreatorID = "agent", agent
	if !agent.Valid {
		task.CreatorType, task.CreatorID = "member", person
	}
	switch {
	case place.Problem != "" || !agent.Valid:
		// The road cannot be taken, so nothing runs: a person has the task.
		if !person.Valid {
			return born, errors.New("no member to give the task to")
		}
		assign("member", person)
	default:
		task.WorkflowID, born.task.laneKey = place.StudioID, place.LaneKey
		if task.ProjectID.Valid && place.Chosen() && place.Definition != nil {
			view := place.Definition.ForLane(place.LaneKey, issueworkflow.StartStatus)
			if step, ok := view.Step(issueworkflow.StartStatus); ok && step.HandsOff() {
				if t, id, ok := issueworkflow.ResolveHandler(step, place.Project, task.CreatorType, task.CreatorID); ok &&
					!h.handoffTargetRetired(ctx, ap.WorkspaceID, t, id) {
					assign(t, id)
				}
			}
		}
	}
	previousID := previous
	if open.Valid {
		previousID = open
	}
	task.Description = pgtype.Text{String: h.findingDescription(ctx, qtx, ap, run, f, place, previousID), Valid: true}
	born.task.params = task
	return born, nil
}

// automationAgent is the agent that does the automation's work, invalid when it
// is gone.
func (h *Handler) automationAgent(ctx context.Context, qtx *db.Queries, ap db.Autopilot) (pgtype.UUID, error) {
	id := ap.AssigneeID
	if ap.AssigneeType == "squad" {
		squad, err := qtx.GetSquad(ctx, id)
		if errors.Is(err, pgx.ErrNoRows) {
			return pgtype.UUID{}, nil
		}
		if err != nil {
			return pgtype.UUID{}, err
		}
		if squad.ArchivedAt.Valid {
			return pgtype.UUID{}, nil
		}
		id = squad.LeaderID
	}
	agent, err := qtx.GetAgent(ctx, id)
	if errors.Is(err, pgx.ErrNoRows) {
		return pgtype.UUID{}, nil
	}
	if err != nil {
		return pgtype.UUID{}, err
	}
	if agent.ArchivedAt.Valid {
		return pgtype.UUID{}, nil
	}
	return agent.ID, nil
}

// automationPerson is who answers for the automation: the member whose trigger
// fired it, else its creator, else as for a held task.
func (h *Handler) automationPerson(ctx context.Context, ap db.Autopilot, run db.AutopilotRun, project db.Project) pgtype.UUID {
	creator := pgtype.UUID{}
	if ap.CreatedByType == "member" {
		creator = ap.CreatedByID
	}
	if run.TriggerID.Valid {
		if principal := service.ResolveAutopilotTriggerPrincipal(ctx, h.Queries, run.TriggerID, ap.ID, ap.WorkspaceID); principal.Valid {
			creator = principal
		}
	}
	return h.workflowPerson(ctx, db.Issue{WorkspaceID: ap.WorkspaceID, CreatorType: "member", CreatorID: creator}, project)
}

// findingDescription is what the task says: the finding, where it came from and
// what whoever works on it must not do with it.
func (h *Handler) findingDescription(
	ctx context.Context, qtx *db.Queries, ap db.Autopilot, run db.AutopilotRun, f db.AutopilotFinding,
	place service.AutomationPlace, previous pgtype.UUID,
) string {
	var foot strings.Builder
	foot.WriteString("\n\n---\n")
	fmt.Fprintf(&foot, "**Severity:** %s · **Key:** `%s`", f.Severity, strings.ReplaceAll(f.Key, "`", "'"))
	if f.Source != "" {
		fmt.Fprintf(&foot, " · **Source:** %s", strings.Join(strings.Fields(f.Source), " "))
	}
	fmt.Fprintf(&foot, "\n\nFound by the automation %q on %s UTC.", ap.Title, run.TriggeredAt.Time.UTC().Format("2006-01-02 15:04"))
	if previous.Valid {
		if issue, err := qtx.GetIssueInWorkspace(ctx, db.GetIssueInWorkspaceParams{ID: previous, WorkspaceID: ap.WorkspaceID}); err == nil {
			fmt.Fprintf(&foot, "\n\nBefore this: [%s](mention://issue/%s).",
				issueIdentifier(h.getIssuePrefix(ctx, ap.WorkspaceID), issue.Number), uuidToString(issue.ID))
		}
	}
	if place.Problem != "" {
		fmt.Fprintf(&foot, "\n\nWaits for a person: %s.", service.PlaceProblemText(place.Problem))
	}
	fmt.Fprintf(&foot, "\n\n_%s_", service.SecurityRule)
	body := f.Body
	if body == "" {
		body = f.Title
	}
	// The body gives way, never what follows it.
	if room := fieldlimit.IssueDescriptionMaxChars - utf8.RuneCountInString(foot.String()) - 1; utf8.RuneCountInString(body) > room {
		body = string([]rune(body)[:max(room, 0)]) + "…"
	}
	return body + foot.String()
}

// followUpFinding does what follows a decision: the comment on an open task,
// its priority, the run of a new or worse one.
func (h *Handler) followUpFinding(ctx context.Context, ap db.Autopilot, f db.AutopilotFinding) error {
	if !f.IssueID.Valid {
		return nil
	}
	issue, err := h.Queries.GetIssueInWorkspace(ctx, db.GetIssueInWorkspaceParams{ID: f.IssueID, WorkspaceID: ap.WorkspaceID})
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	prefix := h.getIssuePrefix(ctx, ap.WorkspaceID)
	switch f.Outcome.String {
	case findingOpened:
		return h.startFindingRun(ctx, issue, f)
	case findingAdded, findingEscalated:
		if err := h.commentFinding(ctx, ap, issue, f); err != nil {
			return err
		}
		if f.Outcome.String != findingEscalated {
			return nil
		}
		raised, err := h.Queries.RaiseIssuePriority(ctx, db.RaiseIssuePriorityParams{ID: issue.ID, WorkspaceID: ap.WorkspaceID, Priority: service.SeverityPriority(f.Severity)})
		switch {
		case err == nil:
			resp := issueToResponse(raised, prefix)
			h.fillStatusCategory(ctx, ap.WorkspaceID, projectaccess.Hidden{}, &resp)
			h.publish(protocol.EventIssueUpdated, uuidToString(ap.WorkspaceID), "system", "", map[string]any{
				"issue": resp, "priority_changed": true, "prev_priority": issue.Priority,
			})
			issue = raised
		case !errors.Is(err, pgx.ErrNoRows):
			return err
		}
		return h.startFindingRun(ctx, issue, f)
	}
	return nil
}

// commentFinding adds the one comment a key seen again leaves on its task. Its
// id comes from the finding, so a retry writes it once.
func (h *Handler) commentFinding(ctx context.Context, ap db.Autopilot, issue db.Issue, f db.AutopilotFinding) error {
	id := findingCommentID(f)
	if _, err := h.Queries.GetComment(ctx, id); err == nil {
		return nil
	} else if !errors.Is(err, pgx.ErrNoRows) {
		return err
	}
	head := fmt.Sprintf("Found again by the automation %q (severity: %s).", ap.Title, f.Severity)
	if f.Outcome.String == findingEscalated {
		head = fmt.Sprintf("Found again by the automation %q, and worse than before (severity: %s).", ap.Title, f.Severity)
	}
	content := head + "\n\n**" + f.Title + "**"
	if f.Body != "" {
		content += "\n\n" + f.Body
	}
	created, err := h.Queries.CreateComment(ctx, db.CreateCommentParams{
		ID: id, IssueID: issue.ID, WorkspaceID: issue.WorkspaceID,
		AuthorType: "system", AuthorID: pgtype.UUID{Valid: true},
		Content: fieldlimit.TruncateCommentContent(content), Type: "system",
	})
	// Another worker writing it first is the same as having written it.
	var pgErr *pgconn.PgError
	if errors.Is(err, pgx.ErrNoRows) || errors.As(err, &pgErr) && pgErr.Code == "23505" {
		return nil
	}
	if err != nil {
		return err
	}
	payload := map[string]any{
		"comment":             commentToResponse(created.Comment(), nil, nil),
		"issue_title":         issue.Title,
		"issue_assignee_type": textToPtr(issue.AssigneeType),
		"issue_assignee_id":   uuidToPtr(issue.AssigneeID),
		"issue_status":        issue.Status,
		"issue_revision":      created.IssueRevision,
	}
	service.AddCommentIssueTouch(payload, created.IssueUpdatedAt, created.IssueLastActivityAt)
	h.publish(protocol.EventCommentCreated, uuidToString(issue.WorkspaceID), "system", "", payload)
	return nil
}

// startFindingRun starts the run of a task whose holder is an agent, once: a
// task that already has one since the finding was decided is left alone.
func (h *Handler) startFindingRun(ctx context.Context, issue db.Issue, f db.AutopilotFinding) error {
	if h.TaskService == nil || !issue.AssigneeType.Valid ||
		(issue.AssigneeType.String != "agent" && issue.AssigneeType.String != "squad") {
		return nil
	}
	started, err := h.Queries.HasTaskForIssueSince(ctx, db.HasTaskForIssueSinceParams{IssueID: issue.ID, Since: f.DecidedAt})
	if err != nil || started {
		return err
	}
	def, _, err := h.workflowDefinition(ctx, issue)
	if err != nil {
		return err
	}
	// The run acts for the person the reporting run acted for.
	actor := service.RunActor{UserID: f.ReporterUserID}
	var step issueworkflow.Step
	if def != nil {
		step, _ = def.Step(issue.Status)
	}
	switch {
	case issue.AssigneeType.String == "squad":
		var squad db.Squad
		if squad, err = h.Queries.GetSquadInWorkspace(ctx, db.GetSquadInWorkspaceParams{ID: issue.AssigneeID, WorkspaceID: issue.WorkspaceID}); err == nil {
			_, err = h.TaskService.EnqueueTaskForSquadLeaderWithHandoff(ctx, issue, squad.LeaderID, squad.ID, "", actor)
		}
	case issue.ProjectID.Valid && step.HandsOff():
		_, err = h.TaskService.EnqueueTaskForWorkflowHandoff(ctx, issue, "", actor)
	case actor.UserID.Valid:
		_, err = h.TaskService.EnqueueTaskForIssueByActor(ctx, issue, actor.UserID)
	default:
		_, err = h.TaskService.EnqueueTaskForIssue(ctx, issue)
	}
	if err == nil || errors.Is(err, service.ErrDuplicatePendingTask) {
		return nil
	}
	// The task stands and says why nothing works on it.
	slog.Warn("finding: the run of its task did not start", "issue_id", uuidToString(issue.ID), "error", err)
	resolver := issuestatus.NewResolver(issue.WorkspaceID)
	h.noteTriggerFailure(ctx, issue, "An automation opened this task, but its run could not start.", service.CommentNotice{
		Code:   service.NoticeRunNotStarted,
		Values: map[string]any{"step": issue.Status, "step_name": resolver.Words(ctx, h.Queries, issue.Status)},
	}, pgtype.UUID{})
	return nil
}

// findingCommentID is the id of the comment a finding seen again leaves.
func findingCommentID(f db.AutopilotFinding) pgtype.UUID {
	id := uuid.NewSHA1(uuid.UUID(f.RunID.Bytes), []byte("finding-comment:"+f.Key))
	return pgtype.UUID{Bytes: id, Valid: true}
}
