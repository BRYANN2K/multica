package handler

import (
	"net/http"
	"strings"
	"testing"

	"github.com/google/uuid"

	"github.com/multica-ai/multica/server/internal/testutil"
)

// issueHistories asks as userID, behind the workspace middleware as the router does.
func issueHistories(t *testing.T, userID string, ids ...string) issueHistoriesResponse {
	t.Helper()
	var out issueHistoriesResponse
	guestRequest(t, testHandler.ListIssueHistories, userID, http.MethodPost, "/api/issues/histories",
		map[string]any{"issue_ids": ids}).Want(http.StatusOK).JSON(&out)
	return out
}

func historyOf(resp issueHistoriesResponse, issueID string) *issueHistory {
	for _, history := range resp.Issues {
		if history.IssueID == issueID {
			return history
		}
	}
	return nil
}

// seedHistory gives an issue one activity and one finished run that used two models.
func seedHistory(t *testing.T, issueID, agentID string) string {
	t.Helper()
	dbfx.Insert(t, "activity_log", testutil.Cols{
		"workspace_id": testWorkspaceID, "issue_id": issueID, "actor_type": "member", "actor_id": testUserID,
		"action": "status_changed", "details": `{"from": "todo", "to": "in_progress"}`,
	})
	run := dbfx.Task(t, agentID, testutil.Cols{
		"runtime_id": handlerTestRuntimeID(t), "issue_id": issueID, "status": "completed",
		"started_at": testutil.Raw("now() - interval '1 hour'"), "completed_at": testutil.Raw("now()"),
	})
	for model, output := range map[string]int{"small-model": 10, "large-model": 900} {
		dbfx.Insert(t, "task_usage", testutil.Cols{"task_id": run, "provider": "anthropic", "model": model, "output_tokens": output})
	}
	return run
}

// The batch read says of each task what the two endpoints it stands for say.
func TestIssueHistoriesMatchTimelineAndTaskRuns(t *testing.T) {
	agentID := createHandlerTestAgent(t, "IssueHistories "+uuid.NewString()[:8], []byte("[]"))
	f := newPrivateProjectFixture(t)
	issueID := f.publicIssue
	dbfx.Comment(t, issueID, "| AC | Verdict |\n|---|---|\n| AC-1 | Held |")
	run := seedHistory(t, issueID, agentID)

	var timeline []TimelineEntry
	req := withURLParam(asUser(newRequest(http.MethodGet, "/api/issues/"+issueID+"/timeline", nil), testUserID), "id", issueID)
	testutil.Call(t, testHandler.ListTimeline, req).Want(http.StatusOK).JSON(&timeline)
	var runs []AgentTaskResponse
	req = withURLParam(asUser(newRequest(http.MethodGet, "/api/issues/"+issueID+"/task-runs", nil), testUserID), "id", issueID)
	testutil.Call(t, testHandler.ListTasksByIssue, req).Want(http.StatusOK).JSON(&runs)

	resp := issueHistories(t, testUserID, issueID)
	history := historyOf(resp, issueID)
	if history == nil {
		t.Fatalf("no history for the task: %+v", resp)
	}
	text := func(s *string) string {
		if s == nil {
			return ""
		}
		return *s
	}
	line := func(e TimelineEntry) string {
		return strings.Join([]string{e.Type, e.ID, e.ActorType, e.ActorID, e.CreatedAt, text(e.Action), text(e.Content), string(e.Details)}, "|")
	}
	if len(timeline) != 2 || len(history.Timeline) != len(timeline) {
		t.Fatalf("timeline = %d entries, history = %d, want 2", len(timeline), len(history.Timeline))
	}
	for i := range timeline {
		if got, want := line(history.Timeline[i]), line(timeline[i]); got != want {
			t.Errorf("entry %d = %s, want %s", i, got, want)
		}
	}
	if len(runs) != 1 || len(history.Runs) != 1 {
		t.Fatalf("runs = %d, history runs = %d, want 1", len(runs), len(history.Runs))
	}
	got, want := history.Runs[0], runs[0]
	if got.ID != want.ID || got.AgentID != want.AgentID || got.IssueID != want.IssueID || got.Status != want.Status ||
		got.CreatedAt != want.CreatedAt || text(got.StartedAt) != text(want.StartedAt) || text(got.CompletedAt) != text(want.CompletedAt) {
		t.Errorf("run = %+v, want %+v", got, want)
	}
	if resp.Models[run] != "large-model" {
		t.Errorf("model of the run = %q, want the one that wrote the most", resp.Models[run])
	}
}

func TestIssueHistoriesKeepPrivateProjectsAndOtherWorkspaces(t *testing.T) {
	agentID := createHandlerTestAgent(t, "IssueHistoriesPrivate "+uuid.NewString()[:8], []byte("[]"))
	f := newPrivateProjectFixture(t)
	secretRun := seedHistory(t, f.secretIssue, agentID)
	// A public task whose activity names the private one.
	dbfx.Insert(t, "activity_log", testutil.Cols{
		"workspace_id": testWorkspaceID, "issue_id": f.publicIssue, "actor_type": "member", "actor_id": testUserID,
		"action": "blocker_added", "details": `{"blocker_id": "` + f.secretIssue + `"}`,
	})
	suffix := uuid.NewString()[:8]
	elsewhere := dbfx.Workspace(t, "Histories elsewhere "+suffix, "histories-"+suffix)
	foreign := dbfx.Issue(t, "foreign task", testutil.Cols{"workspace_id": elsewhere, "number": 1})

	for _, viewer := range []struct{ name, userID string }{{"member outside", f.outsider}, {"admin outside", f.outsideAdmin}} {
		resp := issueHistories(t, viewer.userID, f.secretIssue, f.publicIssue, foreign)
		if len(resp.Issues) != 1 || historyOf(resp, f.publicIssue) == nil {
			t.Fatalf("%s: got %d histories, want the public one only", viewer.name, len(resp.Issues))
		}
		if len(resp.Models) != 0 {
			t.Errorf("%s: models of hidden runs = %v", viewer.name, resp.Models)
		}
		for _, entry := range resp.Issues[0].Timeline {
			if strings.Contains(string(entry.Details), f.secretIssue) {
				t.Errorf("%s: an activity names the private task: %s", viewer.name, entry.Details)
			}
		}
	}
	resp := issueHistories(t, f.insider, f.secretIssue, f.publicIssue, foreign)
	secret := historyOf(resp, f.secretIssue)
	if len(resp.Issues) != 2 || secret == nil {
		t.Fatalf("project member: got %d histories, want both of this workspace", len(resp.Issues))
	}
	// The fixture's comment, the status change and the run.
	if len(secret.Timeline) != 2 || len(secret.Runs) != 1 || resp.Models[secretRun] != "large-model" {
		t.Errorf("project member: secret history = %d entries, %d runs, models %v", len(secret.Timeline), len(secret.Runs), resp.Models)
	}
}

func TestIssueHistoriesRefuseGuestsAndLongLists(t *testing.T) {
	f := newGuestFixture(t)
	body := map[string]any{"issue_ids": []string{f.sharedIssue}}
	guestRequest(t, testHandler.ListIssueHistories, f.guest, http.MethodPost, "/api/issues/histories", body).Want(http.StatusForbidden)

	tooMany := make([]string, maxHistoryIssues+1)
	for i := range tooMany {
		tooMany[i] = uuid.NewString()
	}
	guestRequest(t, testHandler.ListIssueHistories, testUserID, http.MethodPost, "/api/issues/histories",
		map[string]any{"issue_ids": tooMany}).Want(http.StatusBadRequest)
	guestRequest(t, testHandler.ListIssueHistories, testUserID, http.MethodPost, "/api/issues/histories",
		map[string]any{"issue_ids": []string{"nope"}}).Want(http.StatusBadRequest)
	// The question a client asks to know whether the server has the endpoint.
	if resp := issueHistories(t, testUserID); len(resp.Issues) != 0 {
		t.Errorf("empty request = %+v", resp)
	}
}
