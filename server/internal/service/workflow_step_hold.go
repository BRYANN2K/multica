package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/multica-ai/multica/server/internal/inbox"
	"github.com/multica-ai/multica/server/internal/issuestatus"
	"github.com/multica-ai/multica/server/internal/issueworkflow"
	"github.com/multica-ai/multica/server/internal/util"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
	"github.com/multica-ai/multica/server/pkg/dbid"
)

// StepStalledInboxType tells a member that a step's agent stopped without
// moving the issue on, after its one automatic follow-up.
const StepStalledInboxType = "step_stalled"

// stepHeldByAgent reports whether the issue is at a workflow step that is its
// agent or squad assignee's own work: the step hands off to an agent or a
// squad, and the issue is assigned to one. A step without a handler, a step
// handed to a member, and a terminal or parked status are nobody's to move on
// automatically.
func stepHeldByAgent(ctx context.Context, q *db.Queries, issue db.Issue) (bool, error) {
	if !issue.ProjectID.Valid || !issue.AssigneeID.Valid || !runsAgents(issue.AssigneeType.String) {
		return false, nil
	}
	def, project, err := issueworkflow.ForIssue(ctx, q, issue.WorkspaceID, issue.ProjectID, issue.WorkflowID)
	if err != nil || def == nil {
		return false, err
	}
	step, ok := def.Step(issue.Status)
	if !ok {
		return false, nil
	}
	// A held task waits for a person, and a gated step with an open pull
	// request waits for its checks: neither is stalled.
	state, err := q.GetIssueWorkflowState(ctx, db.GetIssueWorkflowStateParams{IssueID: issue.ID, WorkspaceID: issue.WorkspaceID})
	if err == nil && state.HoldReason != "" {
		return false, nil
	}
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return false, err
	}
	if step.Gate == issueworkflow.GateChecks {
		prs, err := ListGatePullRequests(ctx, q, issue)
		if err != nil || len(prs) > 0 {
			return false, err
		}
	}
	handler, _, ok := issueworkflow.ResolveHandler(step, project, issue.CreatorType, issue.CreatorID)
	if !ok || !runsAgents(handler) {
		return false, nil
	}
	category, err := issuestatus.CategoryWithError(ctx, q, issue.WorkspaceID, issue.Status)
	if err != nil || category == issuestatus.CategoryDone || category == issuestatus.CategoryClosed {
		return false, err
	}
	parked, err := issuestatus.IsParkedWithError(ctx, q, issue.WorkspaceID, issue.Status)
	return err == nil && !parked, err
}

func runsAgents(assigneeType string) bool { return assigneeType == "agent" || assigneeType == "squad" }

// wakeupStep names the workflow step a wakeup's run works on when it is not
// the registering run's: the issue is now at a step held by the woken agent,
// itself or as its squad's leader. Someone moving the issue there handed that
// agent the step, so binding its run to the step it left would refuse the one
// move the step asks for. Invalid keeps the default (CreateWakeupTask).
func wakeupStep(ctx context.Context, q *db.Queries, issue db.Issue, agentID pgtype.UUID, leads bool) (pgtype.Text, error) {
	if !leads && (issue.AssigneeType.String != "agent" || issue.AssigneeID != agentID) {
		return pgtype.Text{}, nil
	}
	held, err := stepHeldByAgent(ctx, q, issue)
	return pgtype.Text{String: issue.Status, Valid: held}, err
}

// ResumeStalledStep keeps an issue from dying at an agent's step. The status
// never advances by itself, so a run that ends without moving the issue, and
// without leaving anything that will resume it, leaves work nobody returns to.
// The step's agent then gets one follow-up run; if the step is still idle after
// that, a member is told. Both happen at most once each time the issue enters
// the step.
//
// It looks at the issue after any run on it, not only the assignee's: a
// mentioned agent may be the last to run on an issue whose own agent stopped.
func (s *TaskService) ResumeStalledStep(ctx context.Context, ended db.AgentTaskQueue) {
	if !ended.IssueID.Valid || ended.Status != "completed" {
		return
	}
	if err := s.resumeStalledStep(ctx, ended); err != nil {
		slog.Warn("resume stalled workflow step failed", "issue_id", util.UUIDToString(ended.IssueID),
			"task_id", util.UUIDToString(ended.ID), "error", err)
	}
}

func (s *TaskService) resumeStalledStep(ctx context.Context, ended db.AgentTaskQueue) error {
	issue, err := s.Queries.GetIssue(ctx, ended.IssueID)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}
	if issue.TriageState.Valid {
		return nil
	}
	if held, err := stepHeldByAgent(ctx, s.Queries, issue); err != nil || !held {
		return err
	}
	next, err := s.Queries.GetIssueContinuation(ctx, issue.ID)
	if err != nil {
		return err
	}
	if next.HasOpenRun || next.HasWakeup || next.Blocked || next.HasOpenChildren || next.HasOpenQuestion {
		return nil
	}
	if asked, err := s.runAddressedMember(ctx, ended.ID); err != nil || asked {
		return err
	}

	claimed, err := s.Queries.ClaimStepFollowUp(ctx, ended.ID)
	if err != nil {
		return err
	}
	if claimed > 0 {
		err := s.enqueueStepFollowUp(ctx, issue)
		if err == nil || errors.Is(err, ErrDuplicatePendingTask) {
			return nil
		}
		// The agent cannot run, so the step needs a member now.
		slog.Info("workflow step follow-up refused", "issue_id", util.UUIDToString(issue.ID), "error", err)
	}
	return s.notifyStepStalled(ctx, issue, ended)
}

// runAddressedMember reports whether the run left a comment that calls a
// member by name. They were notified, and the next move is theirs.
func (s *TaskService) runAddressedMember(ctx context.Context, taskID pgtype.UUID) (bool, error) {
	contents, err := s.Queries.ListAgentCommentContentsForTask(ctx, taskID)
	if err != nil {
		return false, err
	}
	for _, content := range contents {
		for _, m := range util.ParseMentions(content) {
			if m.Type == "member" {
				return true, nil
			}
		}
	}
	return false, nil
}

func (s *TaskService) enqueueStepFollowUp(ctx context.Context, issue db.Issue) error {
	note := stepFollowUpNote(util.UUIDToString(issue.ID), issue.Status)
	if issue.AssigneeType.String == "squad" {
		squad, err := s.Queries.GetSquadInWorkspace(ctx, db.GetSquadInWorkspaceParams{ID: issue.AssigneeID, WorkspaceID: issue.WorkspaceID})
		if err != nil {
			return fmt.Errorf("load squad: %w", err)
		}
		_, err = s.EnqueueTaskForSquadLeaderWithHandoff(ctx, issue, squad.LeaderID, squad.ID, note, RunActor{})
		return err
	}
	_, err := s.EnqueueTaskForIssueWithHandoff(ctx, issue, note, RunActor{})
	return err
}

// stepFollowUpNote asks for whatever the ended run left out. It names every
// way to hold the issue on purpose, because an agent that already believes its
// work is done would otherwise only repeat its last report.
func stepFollowUpNote(issueID, status string) string {
	return fmt.Sprintf(`The last run on this issue ended, but the issue is still at %[2]q, your step, and nothing will resume it: no run is queued, no wakeup is set, and no open blocker, sub-issue or question holds it.

Read the latest comments, then leave the issue in one of these states before this run ends:
- The step's work is done: change the status, as the project workflow says. If it is not done and nothing prevents it, finish it first.
- It waits for another issue: multica issue update %[1]s --blocked-by <issue>. You get a run when that issue closes.
- It waits for a time, a pull request or another issue's status: multica issue wakeup create %[1]s, with --after or one --until-* flag.
- It waits for a person: ask with multica issue question ask %[1]s.

Do not repeat a report that is already posted. This is the only automatic follow-up for this step; if the issue is left like this again, a member is told.`, issueID, status)
}

// notifyStepStalled puts the stalled step in one member's inbox: the person
// the run was accountable to, or whoever filed the issue.
func (s *TaskService) notifyStepStalled(ctx context.Context, issue db.Issue, ended db.AgentTaskQueue) error {
	if told, err := s.Queries.HasStepStalledNotice(ctx, issue.ID); err != nil || told {
		return err
	}
	recipients := []pgtype.UUID{ended.AccountableUserID, ended.OriginatorUserID}
	if issue.CreatorType == "member" {
		recipients = append(recipients, issue.CreatorID)
	}
	details, err := json.Marshal(map[string]string{
		"step": issue.Status, "task_id": util.UUIDToString(ended.ID),
		"assignee_type": issue.AssigneeType.String, "assignee_id": util.UUIDToString(issue.AssigneeID),
	})
	if err != nil {
		return err
	}
	for _, recipient := range recipients {
		if !recipient.Valid {
			continue
		}
		// inserted is false for someone who left the workspace: try the next.
		_, inserted, err := inbox.Deliver(ctx, s.Queries, s.Bus, inbox.Notification{
			Params: db.CreateInboxItemParams{
				ID: dbid.NewV7(), WorkspaceID: issue.WorkspaceID, RecipientType: "member", RecipientID: recipient,
				Type: StepStalledInboxType, Severity: "action_required", IssueID: issue.ID, Title: issue.Title,
				ActorType: pgtype.Text{String: "system", Valid: true}, Details: details,
			},
			IssueStatus: &issue.Status,
		})
		if err != nil || inserted {
			return err
		}
	}
	return nil
}
