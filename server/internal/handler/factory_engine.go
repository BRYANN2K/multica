package handler

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"maps"
	"net/http"
	"slices"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/multica-ai/multica/server/internal/inbox"
	"github.com/multica-ai/multica/server/internal/issuestatus"
	"github.com/multica-ai/multica/server/internal/issueworkflow"
	"github.com/multica-ai/multica/server/internal/projectaccess"
	"github.com/multica-ai/multica/server/internal/service"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
	"github.com/multica-ai/multica/server/pkg/dbid"
	"github.com/multica-ai/multica/server/pkg/protocol"
)

// HoldReasonReturnsLimit is the reason of a hold put on a task that came back
// to a step more often than the step allows.
const HoldReasonReturnsLimit = "returns_limit"

// workflowHold stops a task at a step and gives it to a person.
type workflowHold struct {
	returns    int32
	maxReturns int32
	personID   pgtype.UUID
}

// workflowDefinition is the workflow a task follows, including the Default
// that only limits statuses outside any project. def is nil when nothing
// applies.
func (h *Handler) workflowDefinition(ctx context.Context, issue db.Issue) (*issueworkflow.Definition, db.Project, error) {
	def, project, err := issueworkflow.ForIssue(ctx, h.Queries, issue.WorkspaceID, issue.ProjectID, issue.WorkflowID)
	if err != nil || def != nil {
		return def, project, err
	}
	def, err = issueworkflow.OutsideProject(ctx, h.Queries, issue.WorkspaceID)
	return def, project, err
}

// returnsHold is the hold that entering target puts on the task, or nil: the
// step limits how often a task may come back to it, and this would be one time
// too many.
func (h *Handler) returnsHold(ctx context.Context, def issueworkflow.Definition, issue db.Issue, project db.Project, target string) (*workflowHold, error) {
	step, ok := def.Step(target)
	if !ok || step.MaxReturns <= 0 {
		return nil, nil
	}
	switch issue.Status {
	case issuestatus.Blocked, issuestatus.Done, issuestatus.Cancelled:
		return nil, nil
	}
	order := def.Order()
	from, fromListed := order[issue.Status]
	to := order[target]
	if !fromListed || from <= to {
		return nil, nil
	}
	later := []string{}
	for _, s := range def.Steps[to+1:] {
		switch s.StatusKey {
		case issuestatus.Blocked, issuestatus.Done, issuestatus.Cancelled:
		default:
			later = append(later, s.StatusKey)
		}
	}
	returned, err := h.Queries.CountIssueStepReturns(ctx, db.CountIssueStepReturnsParams{
		IssueID: issue.ID, WorkspaceID: issue.WorkspaceID, StatusKey: target, LaterStatusKeys: later,
	})
	if err != nil {
		return nil, err
	}
	if int(returned) < step.MaxReturns {
		return nil, nil
	}
	return &workflowHold{
		returns:    returned + 1,
		maxReturns: int32(step.MaxReturns),
		personID:   h.workflowPerson(ctx, issue, project),
	}, nil
}

// workflowPerson is who a held task waits for: the member who created it, else
// the project's lead, else a workspace owner.
func (h *Handler) workflowPerson(ctx context.Context, issue db.Issue, project db.Project) pgtype.UUID {
	isMember := func(id pgtype.UUID) bool {
		_, err := h.Queries.GetMemberByUserAndWorkspace(ctx, db.GetMemberByUserAndWorkspaceParams{UserID: id, WorkspaceID: issue.WorkspaceID})
		return err == nil
	}
	if issue.CreatorType == "member" && isMember(issue.CreatorID) {
		return issue.CreatorID
	}
	if project.LeadType.String == "member" && project.LeadID.Valid && isMember(project.LeadID) {
		return project.LeadID
	}
	members, err := h.Queries.ListMembers(ctx, issue.WorkspaceID)
	if err != nil {
		slog.Warn("workflow hold: list members failed", "issue_id", uuidToString(issue.ID), "error", err)
		return pgtype.UUID{}
	}
	for _, m := range members {
		if m.Role == "owner" {
			return m.UserID
		}
	}
	return pgtype.UUID{}
}

// recordWorkflowHold stores a hold after the write that put the task on the
// step, and tells the person. A status or assignee change ends the hold.
func (h *Handler) recordWorkflowHold(ctx context.Context, issue db.Issue, hold workflowHold) {
	if err := h.Queries.HoldIssueWorkflow(ctx, db.HoldIssueWorkflowParams{
		IssueID: issue.ID, WorkspaceID: issue.WorkspaceID, Reason: HoldReasonReturnsLimit,
		StatusKey: issue.Status, Returns: hold.returns, MaxReturns: hold.maxReturns, PersonID: hold.personID,
	}); err != nil {
		slog.Warn("workflow hold: store failed", "issue_id", uuidToString(issue.ID), "error", err)
		return
	}
	resolver := issuestatus.NewResolver(issue.WorkspaceID)
	step := resolver.Words(ctx, h.Queries, issue.Status)
	h.noteTriggerFailure(ctx, issue, fmt.Sprintf(
		"This task came back to %q %d times; the step allows %d. No run starts: it waits for a person, who can let it go again.",
		step, hold.returns, hold.maxReturns), service.CommentNotice{
		Code:   service.NoticeReturnsHeld,
		Values: map[string]any{"step": issue.Status, "step_name": step, "returns": hold.returns, "max_returns": hold.maxReturns},
	}, pgtype.UUID{})
	if !hold.personID.Valid {
		return
	}
	details, err := json.Marshal(map[string]any{
		"reason": HoldReasonReturnsLimit, "step": issue.Status,
		"returns": hold.returns, "max_returns": hold.maxReturns,
	})
	if err != nil {
		return
	}
	if _, _, err := inbox.Deliver(ctx, h.Queries, h.Bus, inbox.Notification{
		Params: db.CreateInboxItemParams{
			ID: dbid.NewV7(), WorkspaceID: issue.WorkspaceID, RecipientType: "member", RecipientID: hold.personID,
			Type: service.StepStalledInboxType, Severity: "action_required", IssueID: issue.ID, Title: issue.Title,
			ActorType: pgtype.Text{String: "system", Valid: true}, Details: details,
		},
		IssueStatus: &issue.Status,
	}); err != nil {
		slog.Warn("workflow hold: notify failed", "issue_id", uuidToString(issue.ID), "error", err)
	}
}

// moveByWorkflow is a status move the engine makes itself: a gate acting on
// checks, or a held task let go (target is then its current status, entered
// again). It hands the task to the step's handler and starts its run, the way
// a person moving it there would. ok is false when someone else changed the
// task first. source names the rule on the event.
func (h *Handler) moveByWorkflow(ctx context.Context, issue db.Issue, target, source string) (db.Issue, bool, error) {
	return h.moveByWorkflowBecause(ctx, issue, target, source, nil)
}

// moveByWorkflowBecause is moveByWorkflow with more said about why on the event.
func (h *Handler) moveByWorkflowBecause(ctx context.Context, issue db.Issue, target, source string, why map[string]any) (db.Issue, bool, error) {
	move, err := h.planWorkflowMove(ctx, issue, target)
	if err != nil || move == nil {
		return issue, false, err
	}
	tx, err := h.beginWakeupWrite(ctx)
	if err != nil {
		return issue, false, err
	}
	defer tx.Rollback(ctx)
	updated, cancelled, err := writeWorkflowMove(ctx, h.Queries.WithTx(tx), *move)
	if errors.Is(err, pgx.ErrNoRows) {
		return issue, false, nil
	}
	if err != nil {
		return issue, false, err
	}
	if err := tx.Commit(ctx); err != nil {
		return issue, false, err
	}
	h.publishWorkflowMove(ctx, *move, updated, cancelled, source, why)
	return updated, true, nil
}

// workflowMove is a move the engine decided, to be written in a transaction of
// the caller's and published once it is committed.
type workflowMove struct {
	prev    db.Issue
	params  db.UpdateIssueParams
	handoff *workflowHandoff
	hold    *workflowHold
}

// planWorkflowMove decides a move of issue to target; nil when its workflow
// has no such status.
func (h *Handler) planWorkflowMove(ctx context.Context, issue db.Issue, target string) (*workflowMove, error) {
	def, project, err := h.workflowDefinition(ctx, issue)
	if err != nil || def == nil || !def.Has(target) {
		return nil, err
	}
	step, _ := def.Step(target)
	var hold *workflowHold
	if target != issue.Status {
		if hold, err = h.returnsHold(ctx, *def, issue, project, target); err != nil {
			return nil, err
		}
	}
	assigneeType, assigneeID := issue.AssigneeType, issue.AssigneeID
	var handoff *workflowHandoff
	switch {
	case hold != nil:
		if hold.personID.Valid {
			assigneeType, assigneeID = pgtype.Text{String: "member", Valid: true}, hold.personID
			handoff = &workflowHandoff{def: *def, step: step, project: project}
		}
	case project.ID.Valid && step.HandsOff():
		t, id, ok := issueworkflow.ResolveHandler(step, project, issue.CreatorType, issue.CreatorID)
		if ok && !h.handoffTargetRetired(ctx, issue.WorkspaceID, t, id) {
			assigneeType, assigneeID = pgtype.Text{String: t, Valid: true}, id
			handoff = &workflowHandoff{def: *def, step: step, project: project}
		}
	}
	return &workflowMove{prev: issue, handoff: handoff, hold: hold, params: db.UpdateIssueParams{
		ID:               issue.ID,
		ExpectedRevision: pgtype.Int8{Int64: issue.Revision, Valid: true},
		Status:           pgtype.Text{String: target, Valid: true},
		AssigneeType:     assigneeType,
		AssigneeID:       assigneeID,
		StartDate:        issue.StartDate,
		DueDate:          issue.DueDate,
		ParentIssueID:    issue.ParentIssueID,
		ProjectID:        issue.ProjectID,
		Stage:            issue.Stage,
	}}, nil
}

// writeWorkflowMove writes a planned move; pgx.ErrNoRows when the task changed
// since it was planned.
func writeWorkflowMove(ctx context.Context, qtx *db.Queries, move workflowMove) (db.Issue, []db.AgentTaskQueue, error) {
	updated, err := qtx.UpdateIssue(ctx, move.params)
	if err != nil {
		return db.Issue{}, nil, err
	}
	cancelled, err := service.StopClosedIssueWakeups(ctx, qtx, updated)
	return updated, cancelled, err
}

func (h *Handler) publishWorkflowMove(ctx context.Context, move workflowMove, updated db.Issue, cancelledWakeups []db.AgentTaskQueue, source string, why map[string]any) {
	issue, handoff, hold := move.prev, move.handoff, move.hold
	h.broadcastCancelledWakeups(ctx, updated.WorkspaceID, cancelledWakeups)

	statusChanged := issue.Status != updated.Status
	assigneeChanged := issue.AssigneeType != updated.AssigneeType || issue.AssigneeID != updated.AssigneeID
	if statusChanged || assigneeChanged {
		h.reconcileUnclaimedRuns(ctx, issue, updated, handoff != nil, "system", "")
	}
	resp := issueToResponse(updated, h.getIssuePrefix(ctx, updated.WorkspaceID))
	h.fillStatusCategory(ctx, updated.WorkspaceID, projectaccess.Hidden{}, &resp)
	payload := map[string]any{
		"issue":              resp,
		"status_changed":     statusChanged,
		"assignee_changed":   assigneeChanged,
		"prev_status":        issue.Status,
		"prev_assignee_type": textToPtr(issue.AssigneeType),
		"prev_assignee_id":   uuidToPtr(issue.AssigneeID),
		"creator_type":       issue.CreatorType,
		"creator_id":         uuidToString(issue.CreatorID),
		"source":             source,
	}
	maps.Copy(payload, why)
	runs := hold == nil && handoff != nil &&
		(updated.AssigneeType.String == "agent" || updated.AssigneeType.String == "squad")
	brief := ""
	if handoff != nil {
		brief = h.workflowHandoffBrief(ctx, updated, handoff)
		payload["workflow_handoff"] = workflowHandoffPayload(updated, handoff, brief, runs)
	}
	h.publish(protocol.EventIssueUpdated, uuidToString(updated.WorkspaceID), "system", "", payload)

	if runs {
		h.startWorkflowRun(ctx, updated)
	}
	if hold != nil {
		h.recordWorkflowHold(ctx, updated, *hold)
	}
	if statusChanged && updated.ParentIssueID.Valid {
		h.processChildEvents(ctx, updated.ParentIssueID)
	}
}

// startWorkflowRun starts the assignee's run for the step the engine moved the
// task to. No person made the move, so no one is named as its author; who may
// run the handler was checked when the workflow was saved.
func (h *Handler) startWorkflowRun(ctx context.Context, issue db.Issue) {
	if h.TaskService == nil {
		return
	}
	var err error
	if issue.AssigneeType.String == "squad" {
		var squad db.Squad
		squad, err = h.Queries.GetSquadInWorkspace(ctx, db.GetSquadInWorkspaceParams{ID: issue.AssigneeID, WorkspaceID: issue.WorkspaceID})
		if err == nil {
			_, err = h.TaskService.EnqueueTaskForSquadLeaderWithHandoff(ctx, issue, squad.LeaderID, squad.ID, "", service.RunActor{})
		}
	} else {
		_, err = h.TaskService.EnqueueTaskForWorkflowHandoff(ctx, issue, "", service.RunActor{})
	}
	if err != nil && !errors.Is(err, service.ErrDuplicatePendingTask) {
		slog.Warn("workflow: run for the step did not start", "issue_id", uuidToString(issue.ID), "error", err)
		resolver := issuestatus.NewResolver(issue.WorkspaceID)
		h.noteTriggerFailure(ctx, issue, "The workflow moved this task, but the step's run could not start.", service.CommentNotice{
			Code:   service.NoticeRunNotStarted,
			Values: map[string]any{"step": issue.Status, "step_name": resolver.Words(ctx, h.Queries, issue.Status)},
		}, pgtype.UUID{})
	}
}

// ReleaseIssueWorkflowHold is POST /api/issues/{id}/workflow-hold/release: a
// person lets a held task go again. Returns are counted again from now, and
// the step's handler gets the task back.
func (h *Handler) ReleaseIssueWorkflowHold(w http.ResponseWriter, r *http.Request) {
	issue, ok := h.loadIssueForUser(w, r, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	userID, ok := requireUserID(w, r)
	if !ok {
		return
	}
	if actorType, _ := h.resolveActor(r, userID, uuidToString(issue.WorkspaceID)); actorType != "member" {
		writeError(w, http.StatusForbidden, "only a person can let a held task go")
		return
	}
	state, err := h.Queries.GetIssueWorkflowState(r.Context(), db.GetIssueWorkflowStateParams{
		IssueID: issue.ID, WorkspaceID: issue.WorkspaceID,
	})
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		writeError(w, http.StatusInternalServerError, "failed to release the task")
		return
	}
	released, err := h.Queries.ReleaseIssueWorkflowHold(r.Context(), db.ReleaseIssueWorkflowHoldParams{
		IssueID: issue.ID, WorkspaceID: issue.WorkspaceID,
	})
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to release the task")
		return
	}
	if released == 0 {
		writeErrorCode(w, http.StatusConflict, "issue_not_held", "this task is not held")
		return
	}
	// A task held for a model starts the run it was waiting to start, whoever
	// asked for it; entering the step again would start another one.
	if state.HoldReason == HoldReasonNoModel {
		if source, err := h.Queries.GetLastExhaustedRun(r.Context(), issue.ID); err == nil {
			h.publishIssueSnapshots(r.Context(), []db.Issue{issue}, "member", userID)
			h.rerunIssue(w, r, issue, source, false)
			return
		}
	}
	ctx := h.withWakeupActor(r).Context()
	updated, moved, err := h.moveByWorkflow(ctx, issue, issue.Status, "workflow_release")
	if err != nil {
		slog.Warn("workflow hold: resume failed", "issue_id", uuidToString(issue.ID), "error", err)
		writeError(w, http.StatusInternalServerError, "the task was released but its step could not start")
		return
	}
	if !moved {
		// A task with no step to re-enter is simply no longer held.
		h.publishIssueSnapshots(ctx, []db.Issue{issue}, "member", userID)
		updated = issue
	}
	writeJSON(w, http.StatusOK, map[string]any{"issue_id": uuidToString(updated.ID), "status": updated.Status})
}

// hasLane reports whether the workflow the task follows has the lane.
func hasLane(def *issueworkflow.Definition, key string) bool {
	return def != nil && slices.ContainsFunc(def.Lanes, func(l issueworkflow.Lane) bool { return l.Key == key })
}
