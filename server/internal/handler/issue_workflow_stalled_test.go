package handler

import (
	"context"
	"net/http"
	"strings"
	"testing"

	"github.com/multica-ai/multica/server/internal/service"
	"github.com/multica-ai/multica/server/internal/testutil"
	"github.com/multica-ai/multica/server/internal/util"
)

// stalledStepFixture is an issue at a step its agent handles, with no run yet.
func stalledStepFixture(t *testing.T) (issueID, agentID, projectID string) {
	t.Helper()
	seedTestCatalog(t)
	agentID = seededReadyAgentID(t)
	projectID = deliveryProject(t, "Workflow stalled project "+workflowTestSuffix(), agentID)
	issueID = dbfx.Issue(t, "stalled step", testutil.Cols{
		"project_id": projectID, "status": "in_progress", "assignee_type": "agent", "assignee_id": agentID,
	})
	dbfx.Cleanup(t, "DELETE FROM inbox_item WHERE issue_id = $1", issueID)
	dbfx.Cleanup(t, testutil.DeleteTasksWhere("issue_id = $1"), issueID)
	return issueID, agentID, projectID
}

// runningOn starts a run the way a daemon would have it, accountable to the
// test member.
func runningOn(t *testing.T, issueID, agentID string, extra testutil.Cols) string {
	t.Helper()
	cols := testutil.Cols{
		"issue_id": issueID, "status": "running", "started_at": testutil.Raw("now()"), "accountable_user_id": testUserID,
		"runtime_id":    testutil.Raw("(SELECT runtime_id FROM agent WHERE id = '" + agentID + "')"),
		"workflow_step": testutil.Raw("(SELECT status FROM issue WHERE id = '" + issueID + "')"),
	}
	for k, v := range extra {
		cols[k] = v
	}
	return dbfx.Task(t, agentID, cols)
}

func endRun(t *testing.T, taskID string) {
	t.Helper()
	if w := completeTaskViaHandler(t, taskID, "Nothing else to do."); w.Code != http.StatusOK {
		t.Fatalf("complete run: %d %s", w.Code, w.Body.String())
	}
}

func queuedRuns(t *testing.T, issueID string) (ids []string) {
	t.Helper()
	dbfx.QueryRow(t, `SELECT COALESCE(array_agg(id::text), '{}') FROM agent_task_queue WHERE issue_id = $1 AND status = 'queued'`, issueID).Scan(&ids)
	return ids
}

func stalledNotices(t *testing.T, issueID string) (n int) {
	t.Helper()
	dbfx.QueryRow(t, `SELECT count(*) FROM inbox_item WHERE issue_id = $1 AND type = $2 AND recipient_id = $3 AND severity = 'action_required'`,
		issueID, service.StepStalledInboxType, testUserID).Scan(&n)
	return n
}

// startQueued turns the only queued run into a running one.
func startQueued(t *testing.T, issueID string) string {
	t.Helper()
	ids := queuedRuns(t, issueID)
	if len(ids) != 1 {
		t.Fatalf("queued runs = %d, want one", len(ids))
	}
	dbfx.Exec(t, `UPDATE agent_task_queue SET status = 'running', started_at = now() WHERE id = $1`, ids[0])
	return ids[0]
}

// An agent that ends its run without moving the issue gets one follow-up. If
// that one leaves the issue idle too, a member is told, once; nothing keeps
// starting runs. Entering the step again starts over.
func TestStalledStepGetsOneFollowUpThenAMember(t *testing.T) {
	issueID, agentID, _ := stalledStepFixture(t)

	endRun(t, runningOn(t, issueID, agentID, nil))
	var note, step string
	dbfx.QueryRow(t, `SELECT handoff_note, workflow_step FROM agent_task_queue WHERE issue_id = $1 AND status = 'queued'`, issueID).Scan(&note, &step)
	if step != "in_progress" || !strings.Contains(note, "--blocked-by") || !strings.Contains(note, issueID) {
		t.Fatalf("follow-up at step %q must say how to hold the issue:\n%s", step, note)
	}
	if n := stalledNotices(t, issueID); n != 0 {
		t.Fatalf("notices before the follow-up ran = %d, want none", n)
	}

	endRun(t, startQueued(t, issueID))
	if runs, n := queuedRuns(t, issueID), stalledNotices(t, issueID); len(runs) != 0 || n != 1 {
		t.Fatalf("after an idle follow-up: %d queued runs and %d notices, want 0 and 1", len(runs), n)
	}
	endRun(t, runningOn(t, issueID, agentID, nil))
	if runs, n := queuedRuns(t, issueID), stalledNotices(t, issueID); len(runs) != 0 || n != 1 {
		t.Fatalf("a later idle run: %d queued runs and %d notices, want 0 and 1", len(runs), n)
	}

	dbfx.Exec(t, `UPDATE issue SET status = 'in_review' WHERE id = $1`, issueID)
	dbfx.Exec(t, `UPDATE issue SET status = 'in_progress' WHERE id = $1`, issueID)
	endRun(t, runningOn(t, issueID, agentID, nil))
	if runs := queuedRuns(t, issueID); len(runs) != 1 {
		t.Fatalf("queued runs after re-entering the step = %d, want a new follow-up", len(runs))
	}
}

// Another agent may be the last to run on the issue: the step's own agent
// still gets the follow-up.
func TestStalledStepIsNoticedAfterAnotherAgentsRun(t *testing.T) {
	issueID, agentID, _ := stalledStepFixture(t)
	other := dbfx.Agent(t, "Stalled step helper "+workflowTestSuffix(), handlerTestRuntimeID(t))
	endRun(t, runningOn(t, issueID, other, nil))
	var got string
	dbfx.QueryRow(t, `SELECT agent_id::text FROM agent_task_queue WHERE issue_id = $1 AND status = 'queued'`, issueID).Scan(&got)
	if got != agentID {
		t.Fatalf("follow-up went to %s, want the step's agent %s", got, agentID)
	}
}

// An agent that can no longer run gets no follow-up; the member is told now.
func TestStalledStepWithoutARunnableAgentTellsAMember(t *testing.T) {
	seedTestCatalog(t)
	agentID := dbfx.Agent(t, "Stalled step retired "+workflowTestSuffix(), handlerTestRuntimeID(t))
	projectID := deliveryProject(t, "Workflow stalled retired project", agentID)
	issueID := dbfx.Issue(t, "stalled retired", testutil.Cols{
		"project_id": projectID, "status": "in_progress", "assignee_type": "agent", "assignee_id": agentID,
	})
	dbfx.Cleanup(t, "DELETE FROM inbox_item WHERE issue_id = $1", issueID)
	taskID := runningOn(t, issueID, agentID, nil)
	dbfx.Exec(t, `UPDATE agent SET archived_at = now() WHERE id = $1`, agentID)
	endRun(t, taskID)
	if runs, n := queuedRuns(t, issueID), stalledNotices(t, issueID); len(runs) != 0 || n != 1 {
		t.Fatalf("%d queued runs and %d notices, want 0 and 1", len(runs), n)
	}
}

// An issue that waits on purpose, or that nobody expects an agent to move, is
// left alone.
func TestWaitingStepGetsNoFollowUp(t *testing.T) {
	cases := map[string]func(t *testing.T, issueID, agentID, projectID, taskID string){
		"moved on": func(t *testing.T, issueID, _, _, _ string) {
			dbfx.Exec(t, `UPDATE issue SET status = 'in_review' WHERE id = $1`, issueID)
		},
		"closed": func(t *testing.T, issueID, _, _, _ string) {
			dbfx.Exec(t, `UPDATE issue SET status = 'done' WHERE id = $1`, issueID)
		},
		"handed to a member": func(t *testing.T, issueID, _, _, _ string) {
			dbfx.Exec(t, `UPDATE issue SET assignee_type = 'member', assignee_id = $2 WHERE id = $1`, issueID, testUserID)
		},
		"wakeup": func(t *testing.T, issueID, agentID, _, _ string) {
			dbfx.Exec(t, `INSERT INTO issue_wakeup (id, workspace_id, issue_id, agent_id, created_by, instruction, kind, mode, event_types, timezone, next_fire_at, enabled)
				VALUES (gen_random_uuid(), $1, $2, $3, $4, 'look again', 'at', 'once', '{}', 'UTC', now() + interval '1 hour', true)`, testWorkspaceID, issueID, agentID, testUserID)
			dbfx.Cleanup(t, "DELETE FROM issue_wakeup WHERE issue_id = $1", issueID)
		},
		"open blocker": func(t *testing.T, issueID, _, projectID, _ string) {
			blocker := dbfx.Issue(t, "blocks it", testutil.Cols{"project_id": projectID, "status": "todo"})
			dbfx.Exec(t, `INSERT INTO issue_blocker (workspace_id, issue_id, blocker_issue_id, created_by_type, created_by_id)
				VALUES ($1, $2, $3, 'member', $4)`, testWorkspaceID, issueID, blocker, testUserID)
			dbfx.Cleanup(t, "DELETE FROM issue_wakeup WHERE issue_id = $1", issueID)
			dbfx.Cleanup(t, "DELETE FROM issue_blocker WHERE issue_id = $1", issueID)
		},
		"open sub-issue": func(t *testing.T, issueID, _, projectID, _ string) {
			dbfx.Issue(t, "part of it", testutil.Cols{"project_id": projectID, "status": "todo", "parent_issue_id": issueID})
		},
		"open question": func(t *testing.T, issueID, agentID, _, taskID string) {
			dbfx.Exec(t, `INSERT INTO comment (workspace_id, issue_id, author_type, author_id, content, type, source_task_id, question)
				VALUES ($1, $2, 'agent', $3, 'Which one?', 'comment', $4, '{}')`, testWorkspaceID, issueID, agentID, taskID)
		},
		"called a member by name": func(t *testing.T, issueID, agentID, _, taskID string) {
			dbfx.Exec(t, `INSERT INTO comment (workspace_id, issue_id, author_type, author_id, content, type, source_task_id)
				VALUES ($1, $2, 'agent', $3, $5, 'comment', $4)`, testWorkspaceID, issueID, agentID, taskID,
				"[@Owner](mention://member/"+testUserID+") can you merge it?")
		},
		"another run is waiting": func(t *testing.T, issueID, agentID, _, _ string) {
			runningOn(t, issueID, agentID, testutil.Cols{"status": "deferred", "started_at": nil, "fire_at": testutil.Raw("now() + interval '1 hour'")})
		},
	}
	for name, hold := range cases {
		t.Run(name, func(t *testing.T) {
			issueID, agentID, projectID := stalledStepFixture(t)
			taskID := runningOn(t, issueID, agentID, nil)
			hold(t, issueID, agentID, projectID, taskID)
			endRun(t, taskID)
			if runs, n := queuedRuns(t, issueID), stalledNotices(t, issueID); len(runs) != 0 || n != 0 {
				t.Fatalf("%d queued runs and %d notices, want none", len(runs), n)
			}
		})
	}
}

// Outside a project whose workflow hands steps off, nothing changes.
func TestIdleIssueWithoutHandoffsGetsNoFollowUp(t *testing.T) {
	seedTestCatalog(t)
	resetDefaultWorkflow(t)
	agentID := seededReadyAgentID(t)
	for name, project := range map[string]any{"no project": nil, "no handoffs": createWorkflowTestProject(t, "Workflow quiet stalled project")} {
		issueID := dbfx.Issue(t, "quiet", testutil.Cols{
			"project_id": project, "status": "in_progress", "assignee_type": "agent", "assignee_id": agentID,
		})
		endRun(t, runningOn(t, issueID, agentID, nil))
		if runs, n := queuedRuns(t, issueID), stalledNotices(t, issueID); len(runs) != 0 || n != 0 {
			t.Fatalf("%s: %d queued runs and %d notices, want none", name, len(runs), n)
		}
	}
}

// A wakeup registered at one step fires after the issue was handed to the same
// agent at another: its run may move the issue on. Once the issue is somebody
// else's, the run stays bound to the step it was registered at.
func TestWakeupRunTakesTheStepItsAgentNowHolds(t *testing.T) {
	seedTestCatalog(t)
	agentID := seededReadyAgentID(t)
	projectID := deliveryProject(t, "Workflow wakeup step project", agentID)
	setColumnHandoff(t, projectID, "in_review", handToAgent(agentID, "Triage the review.")).Want(http.StatusOK)

	fire := func(status, assigneeType, assigneeID string) (issueID, taskID string) {
		t.Helper()
		issueID = dbfx.Issue(t, "wakeup step", testutil.Cols{
			"project_id": projectID, "status": "in_progress", "assignee_type": "agent", "assignee_id": agentID,
		})
		dbfx.Cleanup(t, "DELETE FROM issue_wakeup WHERE issue_id = $1", issueID)
		dbfx.Cleanup(t, testutil.DeleteTasksWhere("issue_id = $1"), issueID)
		source := runningOn(t, issueID, agentID, testutil.Cols{"status": "completed", "completed_at": testutil.Raw("now()")})
		wakeups := &service.IssueWakeupService{Tasks: testHandler.TaskService}
		if _, err := wakeups.Create(context.Background(), util.MustParseUUID(issueID), util.MustParseUUID(testUserID), util.MustParseUUID(source),
			service.WakeupInput{AgentID: agentID, Kind: "at", AfterSeconds: 1, Instruction: "start the next stage"}); err != nil {
			t.Fatal(err)
		}
		dbfx.Exec(t, `UPDATE issue SET status = $2, assignee_type = $3, assignee_id = $4 WHERE id = $1`, issueID, status, assigneeType, assigneeID)
		dbfx.Exec(t, `UPDATE issue_wakeup SET next_fire_at = now() - interval '1 second' WHERE issue_id = $1 AND system_rule IS NULL`, issueID)
		if err := wakeups.TickWorkspaces(context.Background(), util.MustParseUUID(testWorkspaceID)); err != nil {
			t.Fatal(err)
		}
		return issueID, startQueued(t, issueID)
	}

	issueID, taskID := fire("in_review", "agent", agentID)
	if got := taskWorkflowStep(t, taskID); got != "in_review" {
		t.Fatalf("step = %q, want the in_review the agent now holds", got)
	}
	agentUpdateIssue(t, issueID, agentID, taskID, map[string]any{"status": "in_progress"}).Want(http.StatusOK)

	other := dbfx.Agent(t, "Wakeup step other "+workflowTestSuffix(), handlerTestRuntimeID(t))
	issueID, taskID = fire("in_review", "agent", other)
	if got := taskWorkflowStep(t, taskID); got != "in_progress" {
		t.Fatalf("step = %q, want the registering run's in_progress", got)
	}
	agentUpdateIssue(t, issueID, agentID, taskID, map[string]any{"status": "done"}).Want(http.StatusConflict)
}
