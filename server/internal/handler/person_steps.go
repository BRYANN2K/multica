package handler

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"strings"

	"github.com/jackc/pgx/v5/pgtype"
	"github.com/multica-ai/multica/server/internal/issuestatus"
	"github.com/multica-ai/multica/server/internal/issueworkflow"
	"github.com/multica-ai/multica/server/internal/service"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
)

// A person's step holds for agents; internal/issueworkflow/personstep.go has
// the rule. Here it meets the ways a task moves: a request an agent makes is
// refused, and a merge, which is a fact, leaves the task on the step.

type agentMergeKey struct{}

// withAgentMerge marks what follows from a merge an agent's run made, whoever
// it is written for.
func withAgentMerge(ctx context.Context) context.Context {
	return context.WithValue(ctx, agentMergeKey{}, true)
}

// movedByAgent reports whether an agent is behind the write: its run, its
// token, or a command run for it.
func movedByAgent(ctx context.Context) bool {
	if merged, _ := ctx.Value(agentMergeKey{}).(bool); merged {
		return true
	}
	actor, _ := ctx.Value(wakeupActorKey{}).(wakeupActor)
	return actor.kind == "agent"
}

// checkPersonSteps refuses what an agent's write would do to a person's step.
// status is the one written, empty when it is not. Status writes run it again
// on the locked row, as another write may have moved the task since.
func (h *Handler) checkPersonSteps(ctx context.Context, q *db.Queries, prev db.Issue, projectID pgtype.UUID, status string) error {
	moves := status != "" && status != prev.Status
	leaves := projectID != prev.ProjectID
	if !movedByAgent(ctx) || (!moves && !leaves) {
		return nil
	}
	def, project, err := issueworkflow.ForIssue(ctx, q, prev.WorkspaceID, prev.ProjectID, prev.WorkflowID)
	if err != nil {
		return err
	}
	if !leaves {
		return issueworkflow.CheckPersonSteps(ctx, q, def, project, prev, status)
	}
	if err := issueworkflow.CheckLeaving(ctx, q, def, project, prev); err != nil {
		return err
	}
	if def, project, err = issueworkflow.ForIssue(ctx, q, prev.WorkspaceID, projectID, pgtype.UUID{}); err != nil {
		return err
	}
	return issueworkflow.CheckEntering(ctx, q, def, project, prev, cmp.Or(status, prev.Status))
}

// setLane puts the issue on a lane, or on none. What an agent asks is judged
// on the locked row, where the task stands when the write has it. It returns
// pgx.ErrNoRows when the issue already is there.
func (h *Handler) setLane(ctx context.Context, issue db.Issue, lane pgtype.Text) (db.Issue, error) {
	tx, err := h.beginWakeupWrite(ctx)
	if err != nil {
		return db.Issue{}, err
	}
	defer tx.Rollback(ctx)
	qtx := h.Queries.WithTx(tx)
	if movedByAgent(ctx) {
		current, err := qtx.LockIssueForDescriptionUpdate(ctx, db.LockIssueForDescriptionUpdateParams{ID: issue.ID, WorkspaceID: issue.WorkspaceID})
		if err != nil {
			return db.Issue{}, err
		}
		if err := checkLane(ctx, qtx, current, lane.String); err != nil {
			return db.Issue{}, err
		}
	}
	updated, err := qtx.SetIssueLane(ctx, db.SetIssueLaneParams{ID: issue.ID, WorkspaceID: issue.WorkspaceID, LaneKey: lane})
	if err != nil {
		return db.Issue{}, err
	}
	return updated, tx.Commit(ctx)
}

// checkLane refuses the lane an agent asks for when it drops a person's step
// the locked issue still has ahead; an empty one takes it off its lane.
func checkLane(ctx context.Context, q *db.Queries, locked db.Issue, lane string) error {
	if !movedByAgent(ctx) {
		return nil
	}
	def, project, err := issueworkflow.ForIssue(ctx, q, locked.WorkspaceID, locked.ProjectID, locked.WorkflowID)
	if err != nil {
		return err
	}
	return issueworkflow.CheckLane(ctx, q, def, project, locked, lane)
}

// checkPassingOn is checkPersonSteps for an agent that passes the issue to
// another studio and leaves it on its step.
func (h *Handler) checkPassingOn(ctx context.Context, q *db.Queries, issue db.Issue) error {
	if !movedByAgent(ctx) || issuestatus.IsTerminal(ctx, q, issue.WorkspaceID, issue.Status) {
		return nil
	}
	def, project, err := issueworkflow.ForIssue(ctx, q, issue.WorkspaceID, issue.ProjectID, issue.WorkflowID)
	if err != nil || def == nil {
		return err
	}
	if issue.Status == def.HandedStatusKey {
		// It stays on its step, which only a person's one forbids.
		return issueworkflow.CheckPersonSteps(ctx, q, def, project, issue, "")
	}
	return issueworkflow.CheckPassingOn(ctx, q, def, project, issue)
}

// skippedPerson is the person's step a merge made by an agent's run would take
// the issue past, or nil.
func (h *Handler) skippedPerson(ctx context.Context, issue db.Issue, target string) (*issueworkflow.WaitsForPersonError, error) {
	err := h.checkPersonSteps(ctx, h.Queries, issue, issue.ProjectID, target)
	var waits *issueworkflow.WaitsForPersonError
	if errors.As(err, &waits) {
		return waits, nil
	}
	return nil, err
}

// skippedPersonOfNew is skippedPerson for a task a merge is about to create on
// step: it has been through none.
func (h *Handler) skippedPersonOfNew(ctx context.Context, def issueworkflow.Definition, project db.Project, creator pgtype.UUID, lane, step string) (*issueworkflow.WaitsForPersonError, error) {
	if !movedByAgent(ctx) {
		return nil, nil
	}
	err := issueworkflow.CheckPersonSteps(ctx, h.Queries, &def, project, db.Issue{
		WorkspaceID: project.WorkspaceID, ProjectID: project.ID, CreatorType: "member", CreatorID: creator,
		LaneKey: pgtype.Text{String: lane, Valid: lane != ""},
	}, step)
	var waits *issueworkflow.WaitsForPersonError
	if errors.As(err, &waits) {
		return waits, nil
	}
	return nil, err
}

// noteKeptForPerson says on the task why a merge did not take it further.
func (h *Handler) noteKeptForPerson(ctx context.Context, issue db.Issue, waits *issueworkflow.WaitsForPersonError, prs string) {
	resolver := issuestatus.NewResolver(issue.WorkspaceID)
	step := resolver.Words(ctx, h.Queries, waits.Step)
	person := waits.Person
	if person == "" {
		person = "a person"
	}
	h.noteTriggerFailure(ctx, issue,
		fmt.Sprintf("The merge of %s came from an agent's run, before %q was done. The merge stands, but the task stays on %q and waits for %s.", prs, step, step, person),
		service.CommentNotice{
			Code: service.NoticeMergedBeforePerson,
			Values: map[string]any{
				"step": waits.Step, "step_name": step, "target": waits.Target,
				"target_name": resolver.Words(ctx, h.Queries, waits.Target),
				"person_id":   uuidToString(waits.PersonID), "person_name": waits.Person, "pull_requests": prs,
			},
		}, pgtype.UUID{})
}

// keepForPerson puts a task whose pull requests an agent's run merged on the
// person's step the merge skipped.
func (h *Handler) keepForPerson(ctx context.Context, issue db.Issue, d prAutoCompleteDecision, waits *issueworkflow.WaitsForPersonError) {
	if d.ByWorkflow {
		h.noteMergedSteps(ctx, issue, d)
	}
	if issue.Status != waits.Step && !h.moveForMerge(ctx, issue, waits.Step, d) {
		return
	}
	h.noteKeptForPerson(ctx, issue, waits, prNumberList(d.PRs))
}

// mergedByOwnBot reports whether the forge names the GitHub App's own account as
// who merged. Only runs merge with its token. Any other login, a person's or
// another app's, says nothing of a run.
func mergedByOwnBot(login string) bool {
	if login == "" {
		return false
	}
	own, _ := githubBotIdentityCached()
	return strings.EqualFold(login, own)
}

// mergedByRun reports whether the daemon's report says that a run of this
// workspace made the merge.
func (h *Handler) mergedByRun(ctx context.Context, workspaceID pgtype.UUID, taskID string, item daemonSyncGitHubPRItem) bool {
	if !item.MergedByRun || taskID == "" {
		return false
	}
	id, err := parseStrictUUID(taskID)
	if err != nil {
		return false
	}
	task, err := h.Queries.GetAgentTask(ctx, id)
	if err != nil {
		return false
	}
	if _, err := h.Queries.GetAgentInWorkspace(ctx, db.GetAgentInWorkspaceParams{ID: task.AgentID, WorkspaceID: workspaceID}); err != nil {
		slog.InfoContext(ctx, "merge report: the run is not one of this workspace", "task_id", taskID)
		return false
	}
	return true
}
