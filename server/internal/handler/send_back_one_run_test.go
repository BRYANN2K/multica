package handler

import (
	"context"
	"net/http"
	"testing"

	"github.com/multica-ai/multica/server/internal/testutil"
	"github.com/multica-ai/multica/server/internal/util"
)

// Sending a task back posts the reason as a comment and moves the task. The
// move alone decides whether a run starts, so the comment is told to wake
// nobody: at most one run, and one comment when it is all sent a second time.
func TestSendBackGivesOneRun(t *testing.T) {
	seedTestCatalog(t)
	builder := seededReadyAgentID(t)
	reviewer := dbfx.Agent(t, "Send back reviewer "+workflowTestSuffix(), handlerTestRuntimeID(t))
	projectID := createWorkflowTestProject(t, "Send back project "+workflowTestSuffix())
	setColumnHandoff(t, projectID, "in_progress", handToAgent(builder, "Build it.")).Want(http.StatusOK)
	setColumnHandoff(t, projectID, "in_review", handToAgent(reviewer, "Read it.")).Want(http.StatusOK)

	held := func(t *testing.T, title, agentID string) string {
		return dbfx.Issue(t, title, testutil.Cols{
			"project_id": projectID, "status": "in_review",
			"assignee_type": "agent", "assignee_id": agentID,
		})
	}
	comment := func(t *testing.T, status int, issueID, key, content string, quiet ...string) {
		t.Helper()
		req := withURLParam(newRequest("POST", "/api/issues/"+issueID+"/comments", map[string]any{
			"content": content, "suppress_agent_ids": quiet,
		}), "id", issueID)
		req.Header.Set("Idempotency-Key", key)
		testutil.Call(t, testHandler.CreateComment, req).Want(status)
	}
	runs := func(t *testing.T, issueID string) []string {
		t.Helper()
		tasks, err := testHandler.Queries.ListTasksByIssue(context.Background(), util.MustParseUUID(issueID))
		if err != nil {
			t.Fatal(err)
		}
		agents := []string{}
		for _, task := range tasks {
			agents = append(agents, uuidToString(task.AgentID))
		}
		return agents
	}

	// "todo" hands off to nobody: going back to it starts nothing.
	cases := map[string]struct {
		holder, back string
		want         []string
	}{
		"held by the reviewer, back to the builder":    {reviewer, "in_progress", []string{builder}},
		"already held by the step's agent":             {builder, "in_progress", []string{builder}},
		"back to a step that does not start by itself": {reviewer, "todo", []string{}},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			issueID := held(t, "send me back, "+name, c.holder)
			// What the dialog reads to say whether a run will start.
			preview := previewIssueTrigger(t, map[string]any{"issue_ids": []string{issueID}, "status": c.back})
			if preview.TotalCount != len(c.want) {
				t.Fatalf("announced runs = %d, want %d", preview.TotalCount, len(c.want))
			}
			key := "send-back-" + issueID
			sendBack := func(status int) {
				comment(t, status, issueID, key, "[@Agent](mention://agent/"+builder+") The button stays grey.", builder, c.holder)
				updateIssueForTest(t, issueID, map[string]any{"status": c.back}).Want(http.StatusOK)
			}
			check := func(when string) {
				t.Helper()
				got := runs(t, issueID)
				if len(got) != len(c.want) || (len(got) == 1 && got[0] != c.want[0]) {
					t.Fatalf("runs %s = %v, want %v", when, got, c.want)
				}
				var comments int
				dbfx.QueryRow(t, `SELECT count(*) FROM comment WHERE issue_id = $1 AND author_type = 'member'`, issueID).Scan(&comments)
				if comments != 1 {
					t.Fatalf("comments %s = %d, want 1", when, comments)
				}
			}
			sendBack(http.StatusCreated)
			check("after one send back")
			// The same key again answers with the comment already posted.
			sendBack(http.StatusOK)
			check("after sending it again")
		})
	}

	// Why the comment is silenced: left to itself it wakes whoever holds the
	// task, and the move then starts a second run for the step.
	t.Run("a comment that is not silenced gives two", func(t *testing.T) {
		issueID := held(t, "send me back, loudly", reviewer)
		comment(t, http.StatusCreated, issueID, "send-back-"+issueID, "The button stays grey.")
		updateIssueForTest(t, issueID, map[string]any{"status": "in_progress"}).Want(http.StatusOK)
		if got := runs(t, issueID); len(got) != 2 {
			t.Fatalf("runs = %v, want one for the reviewer and one for the builder", got)
		}
	})
}
