package handler

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/multica-ai/multica/server/internal/events"
	"github.com/multica-ai/multica/server/internal/issuestatus"
	"github.com/multica-ai/multica/server/internal/issueworkflow"
	"github.com/multica-ai/multica/server/internal/service"
	"github.com/multica-ai/multica/server/internal/util"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
	"github.com/multica-ai/multica/server/pkg/protocol"
)

// A step gated on checks moves its task on when the checks of the task's pull
// requests pass, and sends it back when they fail. Nothing is ever merged.
//
// The gate is looked at when a pull request changes, when a task changes
// status and when a run on it ends, after a short delay so checks that are
// about to be reported are.

const (
	defaultWorkflowGateDelay = 20 * time.Second
	workflowGateTimeout      = 30 * time.Second
	maxNamedFailedChecks     = 10
)

// workflowGateDelay is how long after an event the gate looks.
// MULTICA_WORKFLOW_GATE_DELAY overrides it with a Go duration.
func workflowGateDelay() time.Duration {
	if v, err := time.ParseDuration(os.Getenv("MULTICA_WORKFLOW_GATE_DELAY")); err == nil && v >= 0 {
		return v
	}
	return defaultWorkflowGateDelay
}

func (h *Handler) subscribeWorkflowGate() {
	if h.Bus == nil || h.Queries == nil {
		return
	}
	delay := workflowGateDelay()
	later := func(e events.Event, issueIDs ...string) {
		wsID, err := util.ParseUUID(e.WorkspaceID)
		if err != nil {
			return
		}
		for _, raw := range issueIDs {
			issueID, err := util.ParseUUID(raw)
			if err != nil {
				continue
			}
			time.AfterFunc(delay, func() {
				ctx, cancel := context.WithTimeout(context.Background(), workflowGateTimeout)
				defer cancel()
				h.evaluateWorkflowGate(ctx, wsID, issueID)
			})
		}
	}
	h.Bus.Subscribe(protocol.EventPullRequestUpdated, func(e events.Event) {
		payload, _ := e.Payload.(map[string]any)
		if ids, ok := payload["linked_issue_ids"].([]string); ok {
			later(e, ids...)
		}
		if id, ok := payload["issue_id"].(string); ok {
			later(e, id)
		}
	})
	h.Bus.Subscribe(protocol.EventIssueUpdated, func(e events.Event) {
		payload, _ := e.Payload.(map[string]any)
		if changed, _ := payload["status_changed"].(bool); !changed {
			return
		}
		switch issue := payload["issue"].(type) {
		case IssueResponse:
			later(e, issue.ID)
		case map[string]any:
			if id, ok := issue["id"].(string); ok {
				later(e, id)
			}
		}
	})
	// A run holds the gate back, so look again when it ends.
	ended := func(e events.Event) {
		payload, _ := e.Payload.(map[string]any)
		if id, ok := payload["issue_id"].(string); ok && id != "" {
			later(e, id)
		}
	}
	h.Bus.Subscribe(protocol.EventTaskCompleted, ended)
	h.Bus.Subscribe(protocol.EventTaskFailed, ended)
	h.Bus.Subscribe(protocol.EventTaskCancelled, ended)
}

// evaluateWorkflowGate acts once on each result the checks of a gated task
// reach. It does nothing while a run works on the task or a person holds it.
func (h *Handler) evaluateWorkflowGate(ctx context.Context, workspaceID, issueID pgtype.UUID) {
	if err := h.runWorkflowGate(ctx, workspaceID, issueID); err != nil {
		slog.Warn("workflow gate failed", "issue_id", uuidToString(issueID), "error", err)
	}
}

func (h *Handler) runWorkflowGate(ctx context.Context, workspaceID, issueID pgtype.UUID) error {
	issue, err := h.Queries.GetIssueInWorkspace(ctx, db.GetIssueInWorkspaceParams{ID: issueID, WorkspaceID: workspaceID})
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	if err != nil || issue.TriageState.Valid {
		return err
	}
	def, _, err := h.workflowDefinition(ctx, issue)
	if err != nil || def == nil {
		return err
	}
	step, ok := def.Step(issue.Status)
	if !ok || step.Gate != issueworkflow.GateChecks {
		return nil
	}
	state, err := h.Queries.GetIssueWorkflowState(ctx, db.GetIssueWorkflowStateParams{IssueID: issue.ID, WorkspaceID: issue.WorkspaceID})
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return err
	}
	if state.HoldReason != "" {
		return nil
	}
	next, err := h.Queries.GetIssueContinuation(ctx, issue.ID)
	if err != nil || next.HasOpenRun {
		return err
	}
	prs, err := service.ListGatePullRequests(ctx, h.Queries, issue)
	if err != nil {
		return err
	}
	result := service.GateResult(prs)
	if result == service.GatePending {
		return nil
	}

	var fingerprint strings.Builder
	fmt.Fprintf(&fingerprint, "%s|%d|%s", issue.Status, issue.StatusChangedAt.Time.UnixNano(), result)
	for _, pr := range prs {
		fmt.Fprintf(&fingerprint, "|%s@%s", pr.URL, pr.HeadSHA)
	}
	claimed, err := h.Queries.ClaimIssueGate(ctx, db.ClaimIssueGateParams{
		IssueID: issue.ID, WorkspaceID: issue.WorkspaceID, Fingerprint: fingerprint.String(),
	})
	if err != nil || claimed == 0 {
		return err
	}

	view := def.ForLane(issue.LaneKey.String, issue.Status)
	resolver := issuestatus.NewResolver(issue.WorkspaceID)
	target := ""
	if result == service.GatePassed {
		target = view.BoardNext(issue.Status, func(key string) string { return resolver.Effective(ctx, h.Queries, key) })
	} else {
		if current, ok := view.Step(issue.Status); ok {
			target = current.BackStatusKey
		}
		h.noteTriggerFailure(ctx, issue, failedChecksComment(prs,
			resolver.Words(ctx, h.Queries, issue.Status), target, resolver.Words(ctx, h.Queries, target)), pgtype.UUID{})
		// The comment moved the task's revision on, which would refuse the move
		// below. Read it again, and let a move made meanwhile win.
		current, err := h.Queries.GetIssueInWorkspace(ctx, db.GetIssueInWorkspaceParams{ID: issueID, WorkspaceID: workspaceID})
		if errors.Is(err, pgx.ErrNoRows) {
			return nil
		}
		if err != nil {
			return err
		}
		if current.Status != issue.Status || !current.StatusChangedAt.Time.Equal(issue.StatusChangedAt.Time) {
			return nil
		}
		issue = current
	}
	if target == "" || target == issue.Status {
		return nil
	}
	_, _, err = h.moveByWorkflow(ctx, issue, target, "workflow_checks")
	return err
}

// failedChecksComment names what failed, for the people and the agent that
// read the task next.
func failedChecksComment(prs []service.GatePullRequest, step, target, targetName string) string {
	var b strings.Builder
	b.WriteString("Checks failed.\n")
	for _, pr := range prs {
		if pr.Result != service.GateFailed {
			continue
		}
		names := pr.FailedNames
		more := 0
		if len(names) > maxNamedFailedChecks {
			more = len(names) - maxNamedFailedChecks
			names = names[:maxNamedFailedChecks]
		}
		list := strings.Join(names, ", ")
		if list == "" {
			list = "a check without a name"
		}
		if more > 0 {
			list = fmt.Sprintf("%s and %d more", list, more)
		}
		fmt.Fprintf(&b, "- [%s](%s): %s\n", pr.Label, pr.URL, list)
	}
	if target == "" {
		fmt.Fprintf(&b, "The task stays on %q: the step has no send-back status.", step)
	} else {
		fmt.Fprintf(&b, "Sent back to %q.", targetName)
	}
	return b.String()
}
