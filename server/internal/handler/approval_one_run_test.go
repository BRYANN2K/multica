package handler

import (
	"context"
	"net/http"
	"testing"

	"github.com/multica-ai/multica/server/internal/testutil"
	"github.com/multica-ai/multica/server/internal/util"
)

// An approval posts a comment that names the next step's agent and moves the
// task there. The move hands the task over, so the comment is told to start
// nothing: one approval, one run, also when it is sent a second time.
func TestApprovalGivesOneRun(t *testing.T) {
	seedTestCatalog(t)
	agentID := seededReadyAgentID(t)
	projectID := createWorkflowTestProject(t, "Approval project "+workflowTestSuffix())
	setColumnHandoff(t, projectID, "todo", map[string]any{
		"handler": map[string]any{"type": "member", "id": testUserID}, "instructions": "Read it.",
	}).Want(http.StatusOK)
	setColumnHandoff(t, projectID, "in_progress", handToAgent(agentID, "Build it.")).Want(http.StatusOK)

	cases := map[string]testutil.Cols{
		"held by the person":             {"assignee_type": "member", "assignee_id": testUserID},
		"already held by the next agent": {"assignee_type": "agent", "assignee_id": agentID},
	}
	for name, owner := range cases {
		t.Run(name, func(t *testing.T) {
			cols := testutil.Cols{"project_id": projectID, "status": "todo"}
			for k, v := range owner {
				cols[k] = v
			}
			issueID := dbfx.Issue(t, "approve me, "+name, cols)
			approve := func() {
				req := withURLParam(newRequest("POST", "/api/issues/"+issueID+"/comments", map[string]any{
					"content":            "[@Agent](mention://agent/" + agentID + ") I approve this step.",
					"suppress_agent_ids": []string{agentID},
				}), "id", issueID)
				testutil.Call(t, testHandler.CreateComment, req).Want(http.StatusCreated)
				updateIssueForTest(t, issueID, map[string]any{"status": "in_progress"}).Want(http.StatusOK)
			}
			count := func() int {
				tasks, err := testHandler.Queries.ListTasksByIssue(context.Background(), util.MustParseUUID(issueID))
				if err != nil {
					t.Fatal(err)
				}
				return len(tasks)
			}

			approve()
			if got := count(); got != 1 {
				t.Fatalf("runs after one approval = %d, want 1", got)
			}
			approve()
			if got := count(); got != 1 {
				t.Fatalf("runs after sending it again = %d, want 1", got)
			}
		})
	}
}
