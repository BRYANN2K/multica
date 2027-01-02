package handler

import (
	"net/http"
	"testing"

	"github.com/multica-ai/multica/server/internal/testutil"
)

// A starting point that says so has its first step done by writing the task.
func TestWritingTheTaskCanBeItsFirstStep(t *testing.T) {
	fx := newPersonFixture(t)
	set := func(done bool) {
		t.Helper()
		testutil.Call(t, testHandler.UpdateIssueWorkflow, withURLParam(workflowRequest("PATCH", "/api/issue-workflows/"+fx.flow.ID, map[string]any{
			"starting_points": []map[string]any{
				{"key": "idee", "name": "Idée", "first_step_done": done, "fields": []map[string]any{{"key": "pitch", "label": "En une phrase"}}},
			}}), "id", fx.flow.ID)).Want(http.StatusOK)
	}
	start := func(answers map[string]any) IssueResponse {
		t.Helper()
		return createStarted(t, map[string]any{"auto_title": true, "allow_duplicate": true, "project_id": fx.projectID, "workflow_id": fx.flow.ID,
			"description": "Relancer un client", "start": map[string]any{"key": "idee", "answers": answers}}, http.StatusCreated)
	}
	moves := func(issueID string) (n int) {
		t.Helper()
		dbfx.QueryRow(t, `SELECT count(*) FROM activity_log WHERE issue_id = $1 AND action = 'status_changed'
			AND details->>'from' = 'todo' AND details->>'to' = $2`, issueID, fx.work).Scan(&n)
		return n
	}

	set(false)
	if issue := start(map[string]any{"pitch": "Une phrase"}); issue.Status != "todo" || moves(issue.ID) != 0 {
		t.Errorf("without the data the task waits on its first step, got %q", issue.Status)
	}
	set(true)
	if issue := start(map[string]any{}); issue.Status != "todo" {
		t.Errorf("nothing was answered, got %q", issue.Status)
	}
	issue := start(map[string]any{"pitch": "Une phrase"})
	if issue.Status != fx.work || issue.AssigneeID == nil || *issue.AssigneeID != fx.agentID {
		t.Errorf("status %q assignee %v, want the next step with its agent", issue.Status, issue.AssigneeID)
	}
	if moves(issue.ID) != 1 {
		t.Error("the history does not say the first step was gone through")
	}
	var queued int
	dbfx.QueryRow(t, `SELECT count(*) FROM agent_task_queue WHERE issue_id = $1`, issue.ID).Scan(&queued)
	if queued != 1 {
		t.Errorf("%d runs, want the next step's started", queued)
	}
}

func TestStepRepliesAreKeptByOlderClients(t *testing.T) {
	fx := newPersonFixture(t)
	fx.edit(t, map[string]any{}, fx.work, map[string]any{"replies": []string{" Où en es-tu ? ", "", "Montre l’aperçu", "Montre l’aperçu"}})
	var saved IssueWorkflowResponse
	save := func(steps any, want int) {
		t.Helper()
		res := testutil.Call(t, testHandler.UpdateIssueWorkflow, withURLParam(workflowRequest("PATCH", "/api/issue-workflows/"+fx.flow.ID, map[string]any{"steps": steps}), "id", fx.flow.ID)).Want(want)
		if want == http.StatusOK {
			// Decoded afresh: a field left out must not keep the last answer's value.
			saved = IssueWorkflowResponse{}
			res.JSON(&saved)
		}
	}
	bare := statusSteps("backlog", "todo", fx.work, fx.look, fx.ship, "blocked")
	save(bare, http.StatusOK)
	if got := factoryStepByKey(t, saved, fx.work).Replies; len(got) != 2 || got[0] != "Où en es-tu ?" {
		t.Fatalf("replies = %q", got)
	}
	bare[2]["replies"] = []string{"two\nlines"}
	save(bare, http.StatusBadRequest)
	bare[2]["replies"] = []string{"1", "2", "3", "4", "5", "6", "7"}
	save(bare, http.StatusBadRequest)
	bare[2]["replies"] = []string{}
	save(bare, http.StatusOK)
	if got := factoryStepByKey(t, saved, fx.work).Replies; len(got) != 0 {
		t.Errorf("replies = %q", got)
	}
}
