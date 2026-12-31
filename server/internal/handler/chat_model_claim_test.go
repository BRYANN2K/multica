package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"testing"

	"github.com/jackc/pgx/v5/pgtype"

	"github.com/multica-ai/multica/server/internal/events"
	"github.com/multica-ai/multica/server/internal/testutil"
	"github.com/multica-ai/multica/server/internal/util"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
	"github.com/multica-ai/multica/server/pkg/protocol"
)

type chatRunRow struct {
	status, runtimeID, context, failure string
}

func readChatRun(t *testing.T, taskID string) (row chatRunRow) {
	t.Helper()
	dbfx.QueryRow(t, `SELECT status, COALESCE(runtime_id::text,''), COALESCE(context::text,''), COALESCE(failure_reason,'')
		FROM agent_task_queue WHERE id = $1`, taskID).Scan(&row.status, &row.runtimeID, &row.context, &row.failure)
	return row
}

func (f chatModelFixture) runRuntime(t *testing.T, taskID string) string {
	t.Helper()
	return readChatRun(t, taskID).runtimeID
}

func storedChatModel(t *testing.T, sessionID string) (override ChatModelOverride, set bool) {
	t.Helper()
	var raw []byte
	dbfx.QueryRow(t, `SELECT model_override FROM chat_session WHERE id = $1`, sessionID).Scan(&raw)
	if len(raw) == 0 {
		return override, false
	}
	if err := json.Unmarshal(raw, &override); err != nil {
		t.Fatalf("decode model_override: %v", err)
	}
	return override, true
}

func setChatRuntimeStatus(t *testing.T, runtimeID, status string) {
	t.Helper()
	dbfx.Exec(t, `UPDATE agent_runtime SET status = $2, last_seen_at = now() WHERE id = $1`, runtimeID, status)
}

func wantClaim(t *testing.T, runtimeID, taskID string) *claimedChatRun {
	t.Helper()
	run := claimChatRun(t, runtimeID)
	switch {
	case taskID == "" && run != nil:
		t.Fatalf("claimed %s on %s, want nothing", run.ID, runtimeID)
	case taskID != "" && (run == nil || run.ID != taskID):
		t.Fatalf("claimed %+v on %s, want %s", run, runtimeID, taskID)
	}
	return run
}

// claimChatRunAs is claimChatRun for a runtime another member owns.
func claimChatRunAs(t *testing.T, userID, runtimeID string) *claimedChatRun {
	t.Helper()
	refreshClaimFixtureHeartbeat(t, runtimeID)
	req := withURLParam(newOwnerDaemonRequest("POST", "/api/daemon/runtimes/"+runtimeID+"/claim", nil), "runtimeId", runtimeID)
	req.Header.Set("X-User-ID", userID)
	w := httptest.NewRecorder()
	testHandler.ClaimTaskByRuntime(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("ClaimTaskByRuntime: %d %s", w.Code, w.Body.String())
	}
	var resp struct {
		Task *claimedChatRun `json:"task"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &resp); err != nil {
		t.Fatalf("decode claim: %v", err)
	}
	return resp.Task
}

// lendRuntime gives the fixture's other runtime to another member, shared with
// the workspace.
func (f chatModelFixture) lendRuntime(t *testing.T, name string) (userID, memberID string) {
	t.Helper()
	userID = dbfx.User(t, name, name+"@multica.test")
	memberID = dbfx.Member(t, testWorkspaceID, userID, "member")
	dbfx.Exec(t, `UPDATE agent_runtime SET owner_id = $1, visibility = 'public' WHERE id = $2`, userID, f.otherRuntime)
	return userID, memberID
}

func removeMember(t *testing.T, memberID string) {
	t.Helper()
	req := withURLParams(newRequest("DELETE", "/api/workspaces/"+testWorkspaceID+"/members/"+memberID, nil),
		"id", testWorkspaceID, "memberId", memberID)
	w := httptest.NewRecorder()
	testHandler.DeleteMember(w, req)
	if w.Code != http.StatusNoContent {
		t.Fatalf("DeleteMember: %d %s", w.Code, w.Body.String())
	}
}

func TestPinnedChatRunStaysOnItsRuntimeThroughProcessCleanupHold(t *testing.T) {
	f := newChatModelFixture(t, "ChatModelCleanup")
	f.choose(t, map[string]any{"runtime_id": f.otherRuntime, "model": "gpt-chosen"})
	taskID, _ := f.send(t, "hello")
	wantClaim(t, f.otherRuntime, taskID)

	// An earlier run whose leftover processes the daemon is still checking.
	dbfx.Exec(t, `INSERT INTO agent_task_queue (agent_id, runtime_id, status, failure_reason, completed_at, priority, result)
		VALUES ($1, $2, 'failed', 'cleanup_unconfirmed', now(), 0,
		        jsonb_build_object('process_cleanup_check_until', now() + interval '10 minutes'))`, f.agentID, f.otherRuntime)
	req := withURLParam(newOwnerDaemonRequest("POST", "/api/daemon/tasks/"+taskID+"/start", nil), "taskId", taskID)
	testHandler.StartTask(httptest.NewRecorder(), req)

	if got := readChatRun(t, taskID); got.status != "queued" || got.runtimeID != f.otherRuntime {
		t.Fatalf("held run = %s on %s, want queued on the chosen runtime %s", got.status, got.runtimeID, f.otherRuntime)
	}
	wantClaim(t, f.ownRuntime, "")
}

func TestChatSessionModelIsIgnoredAfterTheRuntimeChangesProvider(t *testing.T) {
	f := newChatModelFixture(t, "ChatModelProvider")
	f.choose(t, map[string]any{"model": "claude-chosen", "thinking_level": "high"})
	taskID, _ := f.send(t, "hello")

	req := withURLParam(newRequest("PUT", "/api/agents/"+f.agentID, map[string]any{"runtime_id": f.otherRuntime}), "id", f.agentID)
	w := httptest.NewRecorder()
	testHandler.UpdateAgent(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("UpdateAgent: %d %s", w.Code, w.Body.String())
	}

	run := wantClaim(t, f.otherRuntime, taskID)
	if run.Agent.Model != "" || run.Agent.ThinkingLevel != "" {
		t.Fatalf("a choice made for another tool reached the run: %+v", run.Agent)
	}
}

// The ignored choice does not count for the resume rule either.
func TestIgnoredChatModelDoesNotDropTheSession(t *testing.T) {
	f := newChatModelFixture(t, "ChatModelProviderResume")
	f.choose(t, map[string]any{"model": "claude-chosen"})
	first, _ := f.send(t, "one")
	// The runtime reports another tool from here on.
	dbfx.Exec(t, `UPDATE agent_runtime SET provider = 'codex' WHERE id = $1`, f.ownRuntime)
	wantClaim(t, f.ownRuntime, first)
	f.finish(t, first, "provider-session-1")

	if w := f.call(t, testHandler.ClearChatSessionModel, "DELETE", nil); w.Code != http.StatusOK {
		t.Fatalf("ClearChatSessionModel: %d %s", w.Code, w.Body.String())
	}
	second, _ := f.send(t, "two")
	run := wantClaim(t, f.ownRuntime, second)
	if run.PriorSessionID != "provider-session-1" || run.PriorSessionResumeUnavailable {
		t.Fatalf("the session was dropped for a model it never ran: %+v", run)
	}
}

func TestReassignedChatRunDropsTheDiscussionModel(t *testing.T) {
	f := newChatModelFixture(t, "ChatModelSwap")
	f.choose(t, map[string]any{"model": "claude-chosen"})
	taskID, _ := f.send(t, "hello")

	runtimeID := dbfx.Runtime(t, "ChatModelSwap third", testutil.Cols{"provider": "claude"})
	newLead := createHandlerTestAgent(t, "ChatModelSwap new lead", []byte("null"))
	dbfx.Exec(t, `UPDATE agent SET runtime_id = $1 WHERE id = $2`, runtimeID, newLead)
	t.Cleanup(func() {
		testPool.Exec(context.Background(), `DELETE FROM agent_task_queue WHERE agent_id = $1`, newLead)
	})

	if _, err := testHandler.Queries.ReassignQueuedChatTaskToAgent(context.Background(), db.ReassignQueuedChatTaskToAgentParams{
		ID: util.MustParseUUID(taskID), AgentID: util.MustParseUUID(newLead), RuntimeID: util.MustParseUUID(runtimeID),
		AccountableUserID: util.MustParseUUID(testUserID), OriginatorSource: pgtype.Text{String: "direct_human", Valid: true},
	}); err != nil {
		t.Fatalf("ReassignQueuedChatTaskToAgent: %v", err)
	}
	dbfx.Exec(t, `UPDATE chat_session SET agent_id = $1 WHERE id = $2`, newLead, f.sessionID)

	if run := wantClaim(t, runtimeID, taskID); run.Agent.Model != "" {
		t.Fatalf("the new agent was given the old discussion model %q", run.Agent.Model)
	}
}

func TestWaitingChatRunsFollowANewChoiceWhenTheirRuntimeIsOffline(t *testing.T) {
	f := newChatModelFixture(t, "ChatModelReroute")
	f.choose(t, map[string]any{"runtime_id": f.otherRuntime, "model": "gpt-chosen"})
	setChatRuntimeStatus(t, f.otherRuntime, "offline")
	first, _ := f.send(t, "one")
	second, _ := f.send(t, "two")

	f.choose(t, map[string]any{"model": "claude-after"})
	for _, id := range []string{first, second} {
		if got := f.runRuntime(t, id); got != f.ownRuntime {
			t.Fatalf("waiting run %s stayed on %s, want the agent's runtime", id, got)
		}
	}
	if run := wantClaim(t, f.ownRuntime, first); run.Agent.Model != "claude-after" || len(run.Agent.CustomArgs) != 1 {
		t.Fatalf("moved run = %+v", run.Agent)
	}
	// A run already handed to a daemon is not moved by a later choice.
	setChatRuntimeStatus(t, f.ownRuntime, "offline")
	setChatRuntimeStatus(t, f.otherRuntime, "online")
	f.choose(t, map[string]any{"runtime_id": f.otherRuntime, "model": "gpt-chosen"})
	if got := f.runRuntime(t, first); got != f.ownRuntime {
		t.Fatalf("a dispatched run was moved to %s", got)
	}
	if got := f.runRuntime(t, second); got != f.otherRuntime {
		t.Fatalf("the waiting run stayed on %s, want the new choice", got)
	}
	f.finish(t, first, "sess-a")
	setChatRuntimeStatus(t, f.ownRuntime, "online")
	if run := wantClaim(t, f.otherRuntime, second); run.Agent.Model != "gpt-chosen" || run.PriorSessionID != "" {
		t.Fatalf("second moved run = %+v", run)
	}
}

func TestOfflinePinnedChatRunDoesNotHoldTheDiscussion(t *testing.T) {
	f := newChatModelFixture(t, "ChatModelOfflineAhead")
	f.choose(t, map[string]any{"runtime_id": f.otherRuntime, "model": "gpt-chosen"})
	first, _ := f.send(t, "one")
	// Its runtime answers, so the message already sent keeps its model.
	if w := f.call(t, testHandler.ClearChatSessionModel, "DELETE", nil); w.Code != http.StatusOK {
		t.Fatalf("ClearChatSessionModel: %d %s", w.Code, w.Body.String())
	}
	if got := f.runRuntime(t, first); got != f.otherRuntime {
		t.Fatalf("a run on an online runtime was moved to %s", got)
	}
	second, _ := f.send(t, "two")
	wantClaim(t, f.ownRuntime, "")

	setChatRuntimeStatus(t, f.otherRuntime, "offline")
	wantClaim(t, f.ownRuntime, second)
}

func TestRemovedMembersRuntimeNoLongerTakesTheDiscussion(t *testing.T) {
	f := newChatModelFixture(t, "ChatModelRemoved")
	_, memberID := f.lendRuntime(t, "chat-model-removed")
	f.choose(t, map[string]any{"runtime_id": f.otherRuntime, "model": "gpt-chosen"})
	removeMember(t, memberID)

	taskID, runtimeID := f.send(t, "hello")
	if runtimeID != f.ownRuntime || strings.Contains(readChatRun(t, taskID).context, "chat_model") {
		t.Fatalf("run = %+v, want the agent's runtime and model", readChatRun(t, taskID))
	}
	w := f.call(t, testHandler.SetChatSessionModel, "PUT", map[string]any{"runtime_id": f.otherRuntime, "model": "gpt-chosen"})
	if w.Code == http.StatusOK {
		t.Fatalf("a removed member's runtime can still be chosen: %s", w.Body.String())
	}
}

func TestRemovingAMemberMovesTheRunsWaitingOnTheirRuntime(t *testing.T) {
	f := newChatModelFixture(t, "ChatModelRemovedWaiting")
	_, memberID := f.lendRuntime(t, "chat-model-removed-waiting")
	f.choose(t, map[string]any{"runtime_id": f.otherRuntime, "model": "gpt-chosen"})
	first, _ := f.send(t, "one")
	second, _ := f.send(t, "two")
	removeMember(t, memberID)

	for _, id := range []string{first, second} {
		if got := readChatRun(t, id); got.status != "queued" || got.runtimeID != f.ownRuntime || strings.Contains(got.context, "chat_model") {
			t.Fatalf("waiting run = %+v, want queued on the agent's runtime", got)
		}
	}
	wantClaim(t, f.ownRuntime, first)
}

func TestDeletedRuntimeClearsTheDiscussionChoice(t *testing.T) {
	f := newChatModelFixture(t, "ChatModelDeleted")
	f.choose(t, map[string]any{"runtime_id": f.otherRuntime, "model": "gpt-chosen"})

	var mu sync.Mutex
	var cleared []protocol.ChatSessionUpdatedPayload
	testHandler.Bus.Subscribe(protocol.EventChatSessionUpdated, func(e events.Event) {
		if payload, ok := e.Payload.(protocol.ChatSessionUpdatedPayload); ok && e.ChatSessionID == f.sessionID && e.ChatSessionOwnerID == testUserID {
			mu.Lock()
			defer mu.Unlock()
			cleared = append(cleared, payload)
		}
	})

	req := withURLParam(newRequest("DELETE", "/api/runtimes/"+f.otherRuntime, nil), "runtimeId", f.otherRuntime)
	w := httptest.NewRecorder()
	testHandler.DeleteAgentRuntime(w, req)
	if w.Code != http.StatusOK && w.Code != http.StatusNoContent {
		t.Fatalf("DeleteAgentRuntime: %d %s", w.Code, w.Body.String())
	}

	if choice, set := storedChatModel(t, f.sessionID); set {
		t.Fatalf("the discussion still shows %+v", choice)
	}
	mu.Lock()
	defer mu.Unlock()
	if len(cleared) != 1 || string(cleared[0].ModelOverride) != "null" {
		t.Fatalf("session broadcasts = %+v, want one clearing the model", cleared)
	}
}

func TestRuntimeMergeRepointsTheDiscussionChoice(t *testing.T) {
	f := newChatModelFixture(t, "ChatModelMerge")
	f.choose(t, map[string]any{"runtime_id": f.otherRuntime, "model": "gpt-chosen"})
	taskID, _ := f.send(t, "hello")

	merged := dbfx.Runtime(t, "ChatModelMerge new", testutil.Cols{"provider": "codex"})
	dbfx.Exec(t, `UPDATE agent_runtime SET owner_id = $1 WHERE id = ANY($2::uuid[])`, testUserID, []string{merged, f.otherRuntime})
	if err := testHandler.mergeLegacyRuntime(context.Background(), util.MustParseUUID(merged), util.MustParseUUID(f.otherRuntime),
		"chat-model-merge-legacy", "codex", util.MustParseUUID(testUserID)); err != nil {
		t.Fatalf("mergeLegacyRuntime: %v", err)
	}

	if choice, set := storedChatModel(t, f.sessionID); !set || choice.RuntimeID != merged {
		t.Fatalf("choice = %+v, want it on the merged runtime %s", choice, merged)
	}
	if run := wantClaim(t, merged, taskID); run.Agent.Model != "gpt-chosen" {
		t.Fatalf("merged run = %+v", run.Agent)
	}
}

func TestSessionLeftOnAnotherRuntimeIsFlaggedWithoutAnEarlierRun(t *testing.T) {
	f := newChatModelFixture(t, "ChatModelNoRun")
	// What a branch holds: a session and no run of its own.
	dbfx.Exec(t, `UPDATE chat_session SET session_id = 'branched-session', runtime_id = $2 WHERE id = $1`, f.sessionID, f.ownRuntime)
	f.choose(t, map[string]any{"runtime_id": f.otherRuntime, "model": "gpt-chosen"})
	taskID, _ := f.send(t, "hello")
	if run := wantClaim(t, f.otherRuntime, taskID); run.PriorSessionID != "" || !run.PriorSessionResumeUnavailable {
		t.Fatalf("the history was dropped with no word: %+v", run)
	}
}

// answerOnOtherRuntime runs one turn of the discussion on the chosen runtime,
// ending it the way a daemon does, and returns the answer.
func (f chatModelFixture) answerOnOtherRuntime(t *testing.T, ownerID string) ChatMessageResponse {
	t.Helper()
	f.choose(t, map[string]any{"runtime_id": f.otherRuntime, "model": "gpt-chosen"})
	taskID, _ := f.send(t, "hello")
	if run := claimChatRunAs(t, ownerID, f.otherRuntime); run == nil || run.ID != taskID {
		t.Fatalf("claimed %+v, want %s", run, taskID)
	}
	dbfx.Exec(t, `UPDATE agent_task_queue SET status = 'running', started_at = now() WHERE id = $1`, taskID)
	req := withURLParam(newOwnerDaemonRequest("POST", "/api/daemon/tasks/"+taskID+"/complete",
		map[string]any{"output": "an answer", "session_id": "S", "work_dir": "/work/b", "turn_point": "turn-1"}), "taskId", taskID)
	req.Header.Set("X-User-ID", ownerID)
	w := httptest.NewRecorder()
	testHandler.CompleteTask(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("CompleteTask: %d %s", w.Code, w.Body.String())
	}
	answers := chatAnswers(t, f.sessionID)
	if len(answers) != 1 {
		t.Fatalf("answers = %+v", answers)
	}
	return answers[0]
}

func TestAnswerFromAChosenRuntimeCanBeBranched(t *testing.T) {
	f := newChatModelFixture(t, "ChatModelBranch")
	answer := f.answerOnOtherRuntime(t, testUserID)
	if !answer.CanBranch {
		t.Fatal("the answer cannot be continued in a new chat")
	}
	var branch ChatSessionResponse
	branchChat(t, f.sessionID, answer.ID, http.StatusCreated).JSON(&branch)
	t.Cleanup(func() {
		testPool.Exec(context.Background(), `DELETE FROM agent_task_queue WHERE chat_session_id = $1`, branch.ID)
		testPool.Exec(context.Background(), testutil.DeleteChatSessionByID, branch.ID)
	})
	if branch.ModelOverride == nil || branch.ModelOverride.RuntimeID != f.otherRuntime || branch.ModelOverride.Model != "gpt-chosen" {
		t.Fatalf("branch choice = %+v", branch.ModelOverride)
	}
	next := f
	next.sessionID = branch.ID
	taskID, runtimeID := next.send(t, "go on")
	if runtimeID != f.otherRuntime {
		t.Fatalf("the branch runs on %s, not where its session is", runtimeID)
	}
	if run := wantClaim(t, f.otherRuntime, taskID); run.PriorSessionID != "S" || run.Agent.Model != "gpt-chosen" {
		t.Fatalf("branch run = %+v", run)
	}
}

func TestAnswerFromARuntimeNoLongerSharedCannotBeBranched(t *testing.T) {
	f := newChatModelFixture(t, "ChatModelBranchUnshared")
	lender, _ := f.lendRuntime(t, "chat-model-branch-lender")
	answer := f.answerOnOtherRuntime(t, lender)
	dbfx.Exec(t, `UPDATE agent_runtime SET visibility = 'private', shared_with = '{}' WHERE id = $1`, f.otherRuntime)
	if got := chatAnswers(t, f.sessionID); got[0].CanBranch {
		t.Fatal("offered to continue on a runtime the member may not use")
	}
	branchChat(t, f.sessionID, answer.ID, http.StatusConflict)
}

func TestPinnedChatRunWaitsItsTurnByClaimRank(t *testing.T) {
	f := newChatModelFixture(t, "ChatModelRank")
	local := createHandlerTestAgent(t, "ChatModelRank local", []byte("null"))
	dbfx.Exec(t, `UPDATE agent SET runtime_id = $1 WHERE id = $2`, f.otherRuntime, local)
	t.Cleanup(func() { testPool.Exec(context.Background(), `DELETE FROM agent_task_queue WHERE agent_id = $1`, local) })
	dbfx.Exec(t, `UPDATE agent_runtime SET max_concurrent_tasks = 1 WHERE id = $1`, f.otherRuntime)
	var older string
	dbfx.QueryRow(t, `INSERT INTO agent_task_queue (agent_id, runtime_id, status, priority, created_at, context)
		VALUES ($1, $2, 'queued', 4, now() - interval '6 hours', jsonb_build_object('type','quick_create','prompt','x','workspace_id',$3::text)) RETURNING id`,
		local, f.otherRuntime, testWorkspaceID).Scan(&older)
	f.choose(t, map[string]any{"runtime_id": f.otherRuntime, "model": "gpt-chosen"})
	pinned, _ := f.send(t, "hello")

	claim := func() string {
		refreshClaimFixtureHeartbeat(t, f.otherRuntime)
		got, err := testHandler.TaskService.ClaimTaskForRuntime(context.Background(), util.MustParseUUID(f.otherRuntime))
		if err != nil || got == nil {
			t.Fatalf("claim: %v %v", got, err)
		}
		dbfx.Exec(t, `UPDATE agent_task_queue SET status = 'completed', completed_at = now() WHERE id = $1`, uuidToString(got.ID))
		return uuidToString(got.ID)
	}
	if got := claim(); got != older {
		t.Fatalf("the only slot went to %s, want the run that waited six hours (%s)", got, older)
	}
	if got := claim(); got != pinned {
		t.Fatalf("then claimed %s, want the chat run %s", got, pinned)
	}
}

func TestPinnedChatRunsHaveTheirOwnIndex(t *testing.T) {
	var definition string
	dbfx.QueryRow(t, `SELECT COALESCE((SELECT indexdef FROM pg_indexes WHERE schemaname = current_schema()
		AND indexname = 'idx_agent_task_queue_pinned_chat'), '')`).Scan(&definition)
	if definition == "" {
		t.Fatal("no partial index for runs sent to a runtime of their own")
	}
}

func explainUnclaimed(t *testing.T, f chatModelFixture, taskIDs ...string) map[string]string {
	t.Helper()
	ids := make([]pgtype.UUID, len(taskIDs))
	for i, id := range taskIDs {
		ids[i] = util.MustParseUUID(id)
	}
	rows, err := testHandler.Queries.ExplainUnclaimedTasks(context.Background(), db.ExplainUnclaimedTasksParams{
		TaskIds:    ids,
		RuntimeIds: []pgtype.UUID{util.MustParseUUID(f.ownRuntime), util.MustParseUUID(f.otherRuntime)},
	})
	if err != nil {
		t.Fatalf("ExplainUnclaimedTasks: %v", err)
	}
	reasons := map[string]string{}
	for _, row := range rows {
		reasons[uuidToString(row.ID)] = row.Reason
	}
	return reasons
}

func TestWhyNotClaimedFollowsTheDiscussionsRuntime(t *testing.T) {
	f := newChatModelFixture(t, "ChatModelExplain")
	f.choose(t, map[string]any{"runtime_id": f.otherRuntime, "model": "gpt-chosen"})
	first, _ := f.send(t, "one")
	if w := f.call(t, testHandler.ClearChatSessionModel, "DELETE", nil); w.Code != http.StatusOK {
		t.Fatalf("ClearChatSessionModel: %d %s", w.Code, w.Body.String())
	}
	second, _ := f.send(t, "two")

	reasons := explainUnclaimed(t, f, first, second)
	if reasons[first] == "agent_moved" {
		t.Errorf("a run sent to a runtime of its own reads %q", reasons[first])
	}
	if reasons[second] != "behind_in_chat" {
		t.Errorf("the run waiting behind it reads %q, want behind_in_chat", reasons[second])
	}
	// Behind nothing once the run ahead waits on a runtime that is offline.
	setChatRuntimeStatus(t, f.otherRuntime, "offline")
	if got := explainUnclaimed(t, f, second)[second]; got == "behind_in_chat" {
		t.Errorf("still reads %q behind an offline run", got)
	}
}

func TestUnsharedRuntimeFailsTheWaitingPinnedRun(t *testing.T) {
	f := newChatModelFixture(t, "ChatModelUnshare")
	lender, _ := f.lendRuntime(t, "chat-model-unshare-lender")
	f.choose(t, map[string]any{"runtime_id": f.otherRuntime, "model": "gpt-chosen"})
	taskID, _ := f.send(t, "hello")
	dbfx.Exec(t, `UPDATE agent_runtime SET visibility = 'private', shared_with = '{}' WHERE id = $1`, f.otherRuntime)
	if run := claimChatRunAs(t, lender, f.otherRuntime); run != nil {
		t.Fatalf("claimed %+v on a runtime no longer shared", run)
	}
	if got := readChatRun(t, taskID); got.status != "failed" || got.failure != "runtime_access_denied" {
		t.Fatalf("run = %+v", got)
	}
}

func TestPinnedChatRunsKeepTheAgentLimitAndTheOrder(t *testing.T) {
	f := newChatModelFixture(t, "ChatModelCap")
	dbfx.Exec(t, `UPDATE agent SET max_concurrent_tasks = 1 WHERE id = $1`, f.agentID)
	first, _ := f.send(t, "one")
	f.choose(t, map[string]any{"runtime_id": f.otherRuntime, "model": "gpt-chosen"})
	second, _ := f.send(t, "two")
	wantClaim(t, f.otherRuntime, "")
	wantClaim(t, f.ownRuntime, first)
	wantClaim(t, f.otherRuntime, "")
	f.finish(t, first, "sess-a")
	wantClaim(t, f.otherRuntime, second)
}

// claimAtOnce claims from several pollers per runtime at the same moment.
func claimAtOnce(t *testing.T, runtimeIDs ...string) []string {
	t.Helper()
	for _, id := range runtimeIDs {
		refreshClaimFixtureHeartbeat(t, id)
	}
	var mu sync.Mutex
	var claimed []string
	var wg sync.WaitGroup
	start := make(chan struct{})
	for _, runtimeID := range runtimeIDs {
		for range 3 {
			wg.Add(1)
			go func() {
				defer wg.Done()
				<-start
				task, err := testHandler.TaskService.ClaimTaskForRuntime(context.Background(), util.MustParseUUID(runtimeID))
				if err != nil {
					t.Errorf("ClaimTaskForRuntime: %v", err)
					return
				}
				if task != nil {
					mu.Lock()
					defer mu.Unlock()
					claimed = append(claimed, uuidToString(task.ID))
				}
			}()
		}
	}
	close(start)
	wg.Wait()
	return claimed
}

func requeueChatRuns(t *testing.T, agentID string) {
	t.Helper()
	dbfx.Exec(t, `UPDATE agent_task_queue SET status = 'queued', dispatched_at = NULL, prepare_lease_expires_at = NULL
		WHERE agent_id = $1 AND status = 'dispatched'`, agentID)
}

func TestClaimsFromTwoRuntimesAtOnceKeepTheLimitAndTheOrder(t *testing.T) {
	f := newChatModelFixture(t, "ChatModelRace")
	other := f
	other.sessionID = createHandlerTestChatSession(t, f.agentID)

	// One discussion on each runtime, plus a later message of the first one on
	// the other runtime.
	first, _ := f.send(t, "one")
	f.choose(t, map[string]any{"runtime_id": f.otherRuntime, "model": "gpt-chosen"})
	second, _ := f.send(t, "two")
	other.choose(t, map[string]any{"runtime_id": f.otherRuntime, "model": "gpt-chosen"})
	elsewhere, _ := other.send(t, "hello")

	for round := range 15 {
		dbfx.Exec(t, `UPDATE agent SET max_concurrent_tasks = 1 WHERE id = $1`, f.agentID)
		if got := claimAtOnce(t, f.ownRuntime, f.otherRuntime); len(got) != 1 || got[0] == second {
			t.Fatalf("round %d, limit 1: claimed %v (later message %s)", round, got, second)
		}
		requeueChatRuns(t, f.agentID)

		dbfx.Exec(t, `UPDATE agent SET max_concurrent_tasks = 6 WHERE id = $1`, f.agentID)
		got := claimAtOnce(t, f.ownRuntime, f.otherRuntime)
		got = append(got, claimAtOnce(t, f.ownRuntime, f.otherRuntime)...)
		slices.Sort(got)
		want := []string{first, elsewhere}
		slices.Sort(want)
		if !slices.Equal(got, want) {
			t.Fatalf("round %d: claimed %v, want one head per discussion %v", round, got, want)
		}
		requeueChatRuns(t, f.agentID)
	}
}

func TestAChoiceChangedDuringClaimsKeepsTheOrder(t *testing.T) {
	f := newChatModelFixture(t, "ChatModelRaceChoice")
	for round := range 10 {
		setChatRuntimeStatus(t, f.otherRuntime, "online")
		f.choose(t, map[string]any{"runtime_id": f.otherRuntime, "model": "gpt-chosen"})
		first, _ := f.send(t, "one")
		second, _ := f.send(t, "two")
		setChatRuntimeStatus(t, f.otherRuntime, "offline")

		done := make(chan []string)
		go func() { done <- claimAtOnce(t, f.ownRuntime) }()
		f.call(t, testHandler.ClearChatSessionModel, "DELETE", nil)
		got := <-done
		got = append(got, claimAtOnce(t, f.ownRuntime)...)
		if len(got) != 1 || got[0] != first {
			t.Fatalf("round %d: claimed %v, want only the older message %s (newer %s)", round, got, first, second)
		}
		dbfx.Exec(t, `UPDATE agent_task_queue SET status = 'completed', completed_at = now() WHERE agent_id = $1 AND status <> 'completed'`, f.agentID)
	}
}

func TestFinishingARunWakesTheRuntimeOfTheNextMessage(t *testing.T) {
	f := newChatModelFixture(t, "ChatModelWake")
	first, _ := f.send(t, "one")
	f.choose(t, map[string]any{"runtime_id": f.otherRuntime, "model": "gpt-chosen"})
	second, _ := f.send(t, "two")
	wantClaim(t, f.ownRuntime, first)
	dbfx.Exec(t, `UPDATE agent_task_queue SET status = 'running', started_at = now() WHERE id = $1`, first)

	// While it waits, its runtime is not remembered as having nothing to do.
	candidates, err := testHandler.Queries.ListClaimCandidateAgents(context.Background(), []pgtype.UUID{util.MustParseUUID(f.otherRuntime)})
	if err != nil {
		t.Fatalf("ListClaimCandidateAgents: %v", err)
	}

	recorder := &terminalWakeupRecorder{}
	previous := testHandler.TaskService.Wakeup
	testHandler.TaskService.Wakeup = recorder
	t.Cleanup(func() { testHandler.TaskService.Wakeup = previous })
	req := withURLParam(newOwnerDaemonRequest("POST", "/api/daemon/tasks/"+first+"/complete",
		map[string]any{"output": "done", "session_id": "S"}), "taskId", first)
	w := httptest.NewRecorder()
	testHandler.CompleteTask(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("CompleteTask: %d %s", w.Code, w.Body.String())
	}
	woken := slices.ContainsFunc(recorder.calls, func(call struct{ runtimeID, taskID string }) bool {
		return call.runtimeID == f.otherRuntime
	})
	testHandler.TaskService.Wakeup = previous
	wantClaim(t, f.otherRuntime, second)
	if !woken {
		t.Fatalf("the next message's runtime was not woken: %+v", recorder.calls)
	}
	if len(candidates) != 1 {
		t.Fatalf("candidates of the waiting runtime = %v, want the held run's agent", candidates)
	}
}

func TestEnqueueingAndMovingAPinnedRunWakesItsRuntime(t *testing.T) {
	f := newChatModelFixture(t, "ChatModelPinnedWake")
	recorder := &terminalWakeupRecorder{}
	previous := testHandler.TaskService.Wakeup
	testHandler.TaskService.Wakeup = recorder
	t.Cleanup(func() { testHandler.TaskService.Wakeup = previous })
	woke := func(runtimeID string) bool {
		found := slices.ContainsFunc(recorder.calls, func(call struct{ runtimeID, taskID string }) bool {
			return call.runtimeID == runtimeID
		})
		recorder.calls = nil
		return found
	}

	f.choose(t, map[string]any{"runtime_id": f.otherRuntime, "model": "gpt-chosen"})
	setChatRuntimeStatus(t, f.otherRuntime, "offline")
	recorder.calls = nil
	f.send(t, "hello")
	if !woke(f.otherRuntime) {
		t.Fatal("sending did not wake the chosen runtime")
	}
	f.call(t, testHandler.ClearChatSessionModel, "DELETE", nil)
	if !woke(f.ownRuntime) {
		t.Fatal("moving the run did not wake the runtime it moved to")
	}
}

func TestChatWorkDirIsNotSentToAnotherMachine(t *testing.T) {
	f := newChatModelFixture(t, "ChatModelWorkDir")
	dbfx.Exec(t, `UPDATE agent_runtime SET daemon_id = 'chat-workdir-a' WHERE id = $1`, f.ownRuntime)
	dbfx.Exec(t, `UPDATE agent_runtime SET daemon_id = 'chat-workdir-b' WHERE id = $1`, f.otherRuntime)
	first, _ := f.send(t, "one")
	wantClaim(t, f.ownRuntime, first)
	f.finish(t, first, "sess-a")
	dbfx.Exec(t, `UPDATE agent_task_queue SET work_dir = '/tmp/w' WHERE id = $1`, first)

	f.choose(t, map[string]any{"runtime_id": f.otherRuntime, "model": "gpt-chosen"})
	second, _ := f.send(t, "two")
	if run := wantClaim(t, f.otherRuntime, second); run.PriorWorkDir != "" {
		t.Fatalf("machine B was given machine A's directory %q", run.PriorWorkDir)
	}
	f.finish(t, second, "sess-b")

	// Back to the agent's runtime, the chat's directory is machine B's.
	if w := f.call(t, testHandler.ClearChatSessionModel, "DELETE", nil); w.Code != http.StatusOK {
		t.Fatalf("ClearChatSessionModel: %d %s", w.Code, w.Body.String())
	}
	back, _ := f.send(t, "back")
	if run := wantClaim(t, f.ownRuntime, back); run.PriorWorkDir != "" {
		t.Fatalf("machine A was given machine B's directory %q", run.PriorWorkDir)
	}
	f.finish(t, back, "sess-a2")
	f.choose(t, map[string]any{"runtime_id": f.otherRuntime, "model": "gpt-chosen"})

	// Another runtime of the same machine still works in the same directory.
	dbfx.Exec(t, `UPDATE agent_runtime SET daemon_id = 'chat-workdir-a' WHERE id = $1`, f.otherRuntime)
	third, _ := f.send(t, "three")
	if run := wantClaim(t, f.otherRuntime, third); run.PriorWorkDir != "/tmp/w" {
		t.Fatalf("the same machine lost its directory: %q", run.PriorWorkDir)
	}
}

// A Slack or Lark discussion resumes per context generation, not from the
// chat's session pointer, which may belong to an older generation.
func TestChannelGenerationDecidesWhatAMovedRunLoses(t *testing.T) {
	f := newChatModelFixture(t, "ChatModelChannel")
	inGeneration := func(taskID string, revision int) {
		dbfx.Exec(t, `UPDATE agent_task_queue SET channel_context_revision = $2 WHERE id = $1`, taskID, revision)
	}
	first, _ := f.send(t, "one")
	inGeneration(first, 1)
	wantClaim(t, f.ownRuntime, first)
	f.finish(t, first, "sess-a")
	f.choose(t, map[string]any{"runtime_id": f.otherRuntime, "model": "gpt-chosen"})

	// A new generation has no history to lose.
	second, _ := f.send(t, "two")
	inGeneration(second, 2)
	if run := wantClaim(t, f.otherRuntime, second); run.PriorSessionID != "" || run.PriorSessionResumeUnavailable {
		t.Fatalf("a new conversation was told it lost its history: %+v", run)
	}
	dbfx.Exec(t, `UPDATE agent_task_queue SET status = 'cancelled', completed_at = now() WHERE id = $1`, second)

	// The first generation's session is on the runtime the discussion left.
	third, _ := f.send(t, "three")
	inGeneration(third, 1)
	if run := wantClaim(t, f.otherRuntime, third); run.PriorSessionID != "" || !run.PriorSessionResumeUnavailable {
		t.Fatalf("the history was dropped with no word: %+v", run)
	}
}
