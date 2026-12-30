package handler

import (
	"context"
	"net/http"
	"testing"
	"time"

	"github.com/multica-ai/multica/server/internal/testutil"
)

func TestChatPullRequests_NamedReadAndWatched(t *testing.T) {
	if testHandler == nil {
		t.Skip("database not available")
	}
	notifier := &recordingLocalPRsNotifier{}
	previous := testHandler.DaemonLocalPRs
	testHandler.DaemonLocalPRs = notifier
	t.Cleanup(func() { testHandler.DaemonLocalPRs = previous })

	agentID := createHandlerTestAgent(t, "ChatPullRequestAgent", []byte("[]"))
	sessionID := createHandlerTestChatSession(t, agentID)
	t.Cleanup(func() {
		ctx := context.Background()
		testPool.Exec(ctx, "DELETE FROM chat_wakeup WHERE chat_session_id = $1", sessionID)
		testPool.Exec(ctx, "DELETE FROM chat_pull_request WHERE chat_session_id = $1", sessionID)
		testPool.Exec(ctx, "DELETE FROM github_pull_request_check_run WHERE pr_id IN (SELECT id FROM github_pull_request WHERE repo_owner = 'chat-pr-org')")
		testPool.Exec(ctx, "DELETE FROM github_pull_request WHERE repo_owner = 'chat-pr-org'")
	})

	look := func(userID string, refs ...map[string]any) *testutil.Response {
		t.Helper()
		req := newRequestAs(userID, http.MethodPost, "/api/chat/sessions/"+sessionID+"/pull-requests", map[string]any{"refs": refs})
		return testutil.Call(t, testHandler.ChatSessionPullRequests, withChatTestWorkspaceCtx(t, withURLParam(req, "sessionId", sessionID)))
	}
	list := func(live string) (out struct {
		PullRequests []daemonLocalGitHubPRItem `json:"pull_requests"`
	}) {
		t.Helper()
		req := withURLParam(newLocalPRDaemonRequest("GET", "/api/daemon/workspaces/"+testWorkspaceID+"/github/local-prs?limit=50"+live, nil, testWorkspaceID, "daemon-chat-pr", testUserID), "workspaceId", testWorkspaceID)
		testutil.Call(t, testHandler.ListDaemonLocalGitHubPRs, req).Want(http.StatusOK).JSON(&out)
		return out
	}
	listed := func(live string) (found, isLive bool) {
		for _, pr := range list(live).PullRequests {
			if pr.RepoOwner == "chat-pr-org" {
				return true, pr.Live
			}
		}
		return false, false
	}
	sync := func(state, rollup, run, taskID string, opened bool) {
		t.Helper()
		req := withURLParam(newLocalPRDaemonRequest("POST", "/api/daemon/workspaces/"+testWorkspaceID+"/github/sync-prs", map[string]any{
			"task_id": taskID,
			"pull_requests": []map[string]any{{
				"repo_owner": "chat-pr-org", "repo_name": "shop", "number": 194, "title": "Staging update", "state": state,
				"created_at": "2026-12-20T10:00:00Z", "updated_at": time.Now().UTC().Format(time.RFC3339), "head_sha": "abc123",
				"mergeable": "MERGEABLE", "checks_rollup_state": rollup, "opened": opened,
				"check_runs": []map[string]any{{"name": "test (2)", "status": run, "conclusion": map[string]string{"completed": "success"}[run]}},
			}},
		}, testWorkspaceID, "daemon-chat-pr", testUserID), "workspaceId", testWorkspaceID)
		testutil.Call(t, testHandler.SyncDaemonGitHubPRs, req).Want(http.StatusOK)
	}

	ref := map[string]any{"repo_owner": "Chat-PR-Org", "repo_name": "Shop", "number": 194}
	var seen []ChatPullRequestResponse
	look(testUserID, ref).Want(http.StatusOK).JSON(&seen)
	if len(seen) != 1 || seen[0].RepoOwner != "chat-pr-org" || seen[0].PullRequest != nil || len(notifier.hints) != 1 {
		t.Fatalf("a pull request nobody has read yet = %+v, hints %v", seen, notifier.hints)
	}
	look(testUserID, ref).Want(http.StatusOK)
	if len(notifier.hints) != 1 {
		t.Fatalf("naming it again woke the daemon again: %v", notifier.hints)
	}
	if found, live := listed("&live=1"); !found || !live {
		t.Fatal("the daemon is not asked to read a new pull request quickly")
	}
	look(testUserID, map[string]any{"repo_owner": "a/b", "repo_name": "x", "number": 1}).Want(http.StatusBadRequest)
	stranger := createWorkspaceMemberUser(t, "Chat PR stranger", "chat-pr-stranger@multica.test")
	if w := look(stranger, ref); w.Code == http.StatusOK {
		t.Fatal("another member read this conversation's pull requests")
	}

	sync("open", "SUCCESS", "completed", "", false)
	look(testUserID).Want(http.StatusOK).JSON(&seen)
	if len(seen) != 1 || seen[0].PullRequest == nil || seen[0].HeadSHA != "abc123" || seen[0].PullRequest.ChecksPassed != 1 || *seen[0].PullRequest.ChecksRollup != "success" {
		t.Fatalf("after the daemon read it = %+v", seen)
	}
	if found, _ := listed("&live=1"); found {
		t.Fatal("a quiet pull request keeps the quick poll busy")
	}
	if found, _ := listed(""); !found {
		t.Fatal("the normal poll forgot a pull request of an open chat")
	}

	watch := func(userID string, body map[string]any) *testutil.Response {
		t.Helper()
		req := newRequestAs(userID, http.MethodPut, "/api/chat/sessions/"+sessionID+"/pull-requests/watch", body)
		return testutil.Call(t, testHandler.WatchChatSessionPullRequest, withChatTestWorkspaceCtx(t, withURLParam(req, "sessionId", sessionID)))
	}
	var first, second ChatWakeupResponse
	watch(testUserID, map[string]any{"repo": "chat-pr-org/shop", "number": 194}).Want(http.StatusOK).JSON(&first)
	watch(testUserID, map[string]any{"repo": "chat-pr-org/shop", "number": 194, "merge_head": "other"}).Want(http.StatusBadRequest)
	watch(testUserID, map[string]any{"repo": "chat-pr-org/shop", "number": 194, "merge_head": "abc123"}).Want(http.StatusOK).JSON(&second)
	if first.ID != second.ID || second.Status != "active" {
		t.Fatalf("watches = %+v then %+v", first, second)
	}
	if found, live := listed("&live=1"); !found || !live {
		t.Fatal("a watched pull request is not read quickly")
	}
	sync("merged", "SUCCESS", "completed", "", false)
	if found, _ := listed(""); found {
		t.Fatal("a merged pull request is still polled")
	}
	watch(testUserID, map[string]any{"repo": "chat-pr-org/shop", "number": 195}).Want(http.StatusBadRequest)
}

func TestSyncDaemonGitHubPRs_WatchesWhatTheChatOpened(t *testing.T) {
	if testHandler == nil {
		t.Skip("database not available")
	}
	agentID := createHandlerTestAgent(t, "ChatOpenedPullRequestAgent", []byte("[]"))
	sessionID := createHandlerTestChatSession(t, agentID)
	ctx := context.Background()
	var taskID string
	if err := testPool.QueryRow(ctx, `INSERT INTO agent_task_queue (agent_id, runtime_id, chat_session_id, status, priority)
		SELECT id, runtime_id, $2, 'running', 0 FROM agent WHERE id = $1 RETURNING id`, agentID, sessionID).Scan(&taskID); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		testPool.Exec(ctx, "DELETE FROM chat_wakeup WHERE chat_session_id = $1", sessionID)
		testPool.Exec(ctx, "DELETE FROM chat_pull_request WHERE chat_session_id = $1", sessionID)
		testPool.Exec(ctx, "DELETE FROM agent_task_queue WHERE id = $1", taskID)
		testPool.Exec(ctx, "DELETE FROM github_pull_request WHERE repo_owner = 'chat-opened-org'")
	})
	count := func(sql string) (n int) {
		t.Helper()
		if err := testPool.QueryRow(ctx, sql, sessionID).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	sync := func(ownerID string, number int, opened bool) {
		t.Helper()
		req := withURLParam(newLocalPRDaemonRequest("POST", "/api/daemon/workspaces/"+testWorkspaceID+"/github/sync-prs", map[string]any{
			"task_id": taskID,
			"pull_requests": []map[string]any{{
				"repo_owner": "chat-opened-org", "repo_name": "shop", "number": number, "title": "New", "state": "open", "opened": opened,
				"created_at": "2026-12-20T10:00:00Z", "updated_at": "2026-12-20T10:00:00Z", "head_sha": "abc",
			}},
		}, testWorkspaceID, "daemon-chat-opened", ownerID), "workspaceId", testWorkspaceID)
		testutil.Call(t, testHandler.SyncDaemonGitHubPRs, req).Want(http.StatusOK)
	}
	other := createWorkspaceMemberUser(t, "Other daemon owner", "chat-pr-other-owner@multica.test")
	sync(other, 1, true)
	if n := count("SELECT count(*) FROM chat_pull_request WHERE chat_session_id = $1"); n != 0 {
		t.Fatalf("another person's daemon named %d pull request(s) in this chat", n)
	}
	sync(testUserID, 2, false)
	if n := count("SELECT count(*) FROM chat_wakeup WHERE chat_session_id = $1"); n != 0 {
		t.Fatalf("touching a pull request started %d watch(es)", n)
	}
	sync(testUserID, 3, true)
	sync(testUserID, 3, false)
	if n := count("SELECT count(*) FROM chat_wakeup WHERE chat_session_id = $1 AND status = 'active'"); n != 1 {
		t.Fatalf("opening a pull request left %d active watches, want 1", n)
	}
	if n := count("SELECT count(*) FROM chat_pull_request WHERE chat_session_id = $1"); n != 2 {
		t.Fatalf("the chat knows %d pull requests, want 2", n)
	}
}
