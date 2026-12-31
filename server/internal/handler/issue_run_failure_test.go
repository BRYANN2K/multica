package handler

import (
	"net/http"
	"strconv"
	"testing"

	"github.com/multica-ai/multica/server/internal/testutil"
)

func listRunFailures(t *testing.T, req *http.Request) map[string]AgentTaskResponse {
	t.Helper()
	var body struct {
		Tasks []AgentTaskResponse `json:"tasks"`
	}
	testutil.Call(t, testHandler.ListWorkspaceIssueRunFailures, req).Want(http.StatusOK).JSON(&body)
	rows := body.Tasks
	byIssue := make(map[string]AgentTaskResponse, len(rows))
	for _, row := range rows {
		if _, dup := byIssue[row.IssueID]; dup {
			t.Fatalf("issue %s is listed twice", row.IssueID)
		}
		byIssue[row.IssueID] = row
	}
	return byIssue
}

// runAt inserts a run of an issue, `age` minutes old.
func runAt(t *testing.T, agentID, issueID, status string, age int) string {
	t.Helper()
	cols := testutil.Cols{
		"runtime_id": testRuntimeID,
		"issue_id":   issueID,
		"status":     status,
		"created_at": testutil.Raw("now() - make_interval(mins => " + strconv.Itoa(age) + ")"),
	}
	if status == "completed" || status == "failed" || status == "cancelled" {
		cols["completed_at"] = testutil.Raw("now() - make_interval(mins => " + strconv.Itoa(age) + ")")
	}
	if status == "failed" {
		cols["error"] = "it broke"
	}
	return dbfx.Task(t, agentID, cols)
}

func TestListWorkspaceIssueRunFailures(t *testing.T) {
	if testHandler == nil {
		t.Skip("database not available")
	}
	agentID := createHandlerTestAgent(t, "run-failure-agent", []byte(`{}`))
	otherID := createHandlerTestAgent(t, "run-failure-other", []byte(`{}`))
	issue := func(title, status string) string { return createTestIssue(t, title, status, "none") }

	// The same agent finishes something else afterwards: the snapshot forgets
	// this failure, this list does not.
	forgotten := issue("forgotten by the snapshot", "todo")
	failedRun := runAt(t, agentID, forgotten, "failed", 30)
	later := issue("finished later", "in_progress")
	runAt(t, agentID, later, "completed", 5)

	cancelledAfter := issue("cancelled retry", "todo")
	runAt(t, agentID, cancelledAfter, "failed", 20)
	runAt(t, agentID, cancelledAfter, "cancelled", 10)

	retried := issue("succeeded retry", "todo")
	runAt(t, agentID, retried, "failed", 20)
	runAt(t, otherID, retried, "completed", 10)

	busy := issue("retry at work", "todo")
	runAt(t, agentID, busy, "failed", 20)
	runAt(t, agentID, busy, "running", 1)

	planned := issue("retry planned", "todo")
	source := runAt(t, agentID, planned, "failed", 20)
	dbfx.Task(t, agentID, testutil.Cols{
		"runtime_id":       testRuntimeID,
		"issue_id":         planned,
		"status":           "deferred",
		"retry_of_task_id": source,
		"fire_at":          testutil.Raw("now() + interval '1 hour'"),
	})

	closed := issue("closed", "done")
	runAt(t, agentID, closed, "failed", 20)

	got := listRunFailures(t, newRequest(http.MethodGet, "/api/issue-run-failures", nil))
	for name, id := range map[string]string{"forgotten": forgotten, "cancelled after": cancelledAfter} {
		if _, ok := got[id]; !ok {
			t.Errorf("%s: the failure is missing", name)
		}
	}
	for name, id := range map[string]string{"completed": later, "retried": retried, "busy": busy, "planned": planned, "closed": closed} {
		if _, ok := got[id]; ok {
			t.Errorf("%s: listed although nothing is to be done", name)
		}
	}
	row := got[forgotten]
	if row.ID != failedRun || row.Status != "failed" || row.Error == nil || *row.Error != "it broke" || row.IssueIdentifier == "" {
		t.Errorf("row = %+v", row)
	}
}

func TestListWorkspaceIssueRunFailuresAccess(t *testing.T) {
	if testHandler == nil {
		t.Skip("database not available")
	}
	f := newPrivateProjectFixture(t)
	agentID := seededHandlerTestAgent(t)
	runAt(t, agentID, f.publicIssue, "failed", 20)
	runAt(t, agentID, f.secretIssue, "failed", 20)

	as := func(userID string) map[string]AgentTaskResponse {
		return listRunFailures(t, asUser(newRequest(http.MethodGet, "/api/issue-run-failures", nil), userID))
	}
	inside := as(f.insider)
	if _, ok := inside[f.secretIssue]; !ok {
		t.Errorf("a project member does not see its failure")
	}
	outside := as(f.outsider)
	if _, ok := outside[f.publicIssue]; !ok {
		t.Errorf("the public failure is missing")
	}
	if _, ok := outside[f.secretIssue]; ok {
		t.Errorf("an outsider saw the failure of a private project")
	}

	// A private agent's runs are its owner's.
	owner := createPlainMember(t, f.marker+"-owner@multica.test")
	private := createPrivateAgentOwnedBy(t, "run-failure-private", owner)
	hidden := createTestIssue(t, "private agent failed", "todo", "none")
	runAt(t, private, hidden, "failed", 5)
	if _, ok := as(f.outsider)[hidden]; ok {
		t.Errorf("another member saw a private agent's failure")
	}
	if _, ok := as(owner)[hidden]; !ok {
		t.Errorf("the owner does not see it")
	}
}
