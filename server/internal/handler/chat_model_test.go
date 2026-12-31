package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/multica-ai/multica/server/internal/middleware"
	"github.com/multica-ai/multica/server/internal/testutil"
	"github.com/multica-ai/multica/server/internal/util"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
)

type chatModelFixture struct {
	agentID, sessionID, ownRuntime, otherRuntime string
}

// newChatModelFixture is an agent with no model of its own on a claude runtime,
// a discussion with it, and a codex runtime the discussion can move to.
func newChatModelFixture(t *testing.T, name string) chatModelFixture {
	t.Helper()
	f := chatModelFixture{
		ownRuntime:   dbfx.Runtime(t, name+" own", testutil.Cols{"provider": "claude"}),
		otherRuntime: dbfx.Runtime(t, name+" other", testutil.Cols{"provider": "codex"}),
	}
	f.agentID = createHandlerTestAgent(t, name, []byte("null"))
	dbfx.Exec(t, `UPDATE agent SET runtime_id = $1, custom_args = '["--verbose"]'::jsonb WHERE id = $2`, f.ownRuntime, f.agentID)
	f.sessionID = createHandlerTestChatSession(t, f.agentID)
	t.Cleanup(func() {
		testPool.Exec(context.Background(), `DELETE FROM agent_task_queue WHERE agent_id = $1`, f.agentID)
	})
	return f
}

func (f chatModelFixture) call(t *testing.T, handler http.HandlerFunc, method string, body any) *httptest.ResponseRecorder {
	t.Helper()
	req := newRequest(method, "/api/chat/sessions/"+f.sessionID+"/model", body)
	req = withChatTestWorkspaceCtx(t, withURLParam(req, "sessionId", f.sessionID))
	w := httptest.NewRecorder()
	handler(w, req)
	return w
}

func (f chatModelFixture) choose(t *testing.T, body map[string]any) ChatSessionResponse {
	t.Helper()
	w := f.call(t, testHandler.SetChatSessionModel, "PUT", body)
	if w.Code != http.StatusOK {
		t.Fatalf("SetChatSessionModel: %d %s", w.Code, w.Body.String())
	}
	var session ChatSessionResponse
	if err := json.Unmarshal(w.Body.Bytes(), &session); err != nil {
		t.Fatalf("decode session: %v", err)
	}
	return session
}

// send posts a message and returns the run it queued.
func (f chatModelFixture) send(t *testing.T, content string) (taskID, runtimeID string) {
	t.Helper()
	req := newRequest("POST", "/api/chat/sessions/"+f.sessionID+"/messages", map[string]any{"content": content})
	req = withChatTestWorkspaceCtx(t, withURLParam(req, "sessionId", f.sessionID))
	w := httptest.NewRecorder()
	testHandler.SendChatMessage(w, req)
	if w.Code != http.StatusCreated {
		t.Fatalf("SendChatMessage: %d %s", w.Code, w.Body.String())
	}
	dbfx.QueryRow(t, `SELECT id, runtime_id FROM agent_task_queue WHERE chat_session_id = $1 ORDER BY created_at DESC LIMIT 1`,
		f.sessionID).Scan(&taskID, &runtimeID)
	return taskID, runtimeID
}

type claimedChatRun struct {
	ID                            string `json:"id"`
	PriorSessionID                string `json:"prior_session_id"`
	PriorSessionResumeUnavailable bool   `json:"prior_session_resume_unavailable"`
	PriorWorkDir                  string `json:"prior_work_dir"`
	Agent                         struct {
		Model         string   `json:"model"`
		ThinkingLevel string   `json:"thinking_level"`
		CustomArgs    []string `json:"custom_args"`
	} `json:"agent"`
}

func claimChatRun(t *testing.T, runtimeID string) *claimedChatRun {
	t.Helper()
	refreshClaimFixtureHeartbeat(t, runtimeID)
	req := withURLParam(newOwnerDaemonRequest("POST", "/api/daemon/runtimes/"+runtimeID+"/claim", nil), "runtimeId", runtimeID)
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

// finish ends a run the way a daemon would, leaving its provider session.
func (f chatModelFixture) finish(t *testing.T, taskID, providerSession string) {
	t.Helper()
	dbfx.Exec(t, `UPDATE agent_task_queue SET status = 'completed', session_id = $2, completed_at = now() WHERE id = $1`,
		taskID, providerSession)
	dbfx.Exec(t, `UPDATE chat_session SET session_id = $2, work_dir = '/tmp/w',
		runtime_id = (SELECT runtime_id FROM agent_task_queue WHERE id = $3) WHERE id = $1`,
		f.sessionID, providerSession, taskID)
}

func TestChatSessionModelAppliesToThatDiscussionOnly(t *testing.T) {
	f := newChatModelFixture(t, "ChatModelOnly")

	session := f.choose(t, map[string]any{"model": "claude-chosen", "thinking_level": "high"})
	if session.ModelOverride == nil || session.ModelOverride.Model != "claude-chosen" || session.ModelOverride.RuntimeID != "" {
		t.Fatalf("stored choice = %+v", session.ModelOverride)
	}

	taskID, runtimeID := f.send(t, "hello")
	if runtimeID != f.ownRuntime {
		t.Fatalf("run queued on %s, want the agent's runtime", runtimeID)
	}
	run := claimChatRun(t, f.ownRuntime)
	if run == nil || run.ID != taskID || run.Agent.Model != "claude-chosen" || run.Agent.ThinkingLevel != "high" {
		t.Fatalf("claimed run = %+v", run)
	}
	if len(run.Agent.CustomArgs) != 1 {
		t.Fatalf("same kind of runtime keeps the launch arguments, got %v", run.Agent.CustomArgs)
	}

	var agentModel *string
	dbfx.QueryRow(t, `SELECT model FROM agent WHERE id = $1`, f.agentID).Scan(&agentModel)
	if agentModel != nil && *agentModel != "" {
		t.Fatalf("the agent was changed: %q", *agentModel)
	}
}

func TestChatSessionModelMovesTheDiscussionToAnotherRuntime(t *testing.T) {
	f := newChatModelFixture(t, "ChatModelMove")
	f.choose(t, map[string]any{"runtime_id": f.otherRuntime, "model": "gpt-chosen"})

	taskID, runtimeID := f.send(t, "hello")
	if runtimeID != f.otherRuntime {
		t.Fatalf("run queued on %s, want the chosen runtime", runtimeID)
	}
	if run := claimChatRun(t, f.ownRuntime); run != nil {
		t.Fatalf("the agent's runtime claimed a run sent elsewhere: %+v", run)
	}
	run := claimChatRun(t, f.otherRuntime)
	if run == nil || run.ID != taskID || run.Agent.Model != "gpt-chosen" {
		t.Fatalf("claimed run = %+v", run)
	}
	if len(run.Agent.CustomArgs) != 0 {
		t.Fatalf("launch arguments written for another runtime were sent: %v", run.Agent.CustomArgs)
	}

	// An automatic retry stays where the discussion sent it.
	dbfx.Exec(t, `UPDATE agent_task_queue SET status = 'failed', completed_at = now() WHERE id = $1`, taskID)
	retry, err := testHandler.Queries.CreateRetryTask(context.Background(), db.CreateRetryTaskParams{ID: util.MustParseUUID(taskID)})
	if err != nil {
		t.Fatalf("CreateRetryTask: %v", err)
	}
	if got := uuidToString(retry.RuntimeID); got != f.otherRuntime {
		t.Fatalf("retry queued on %s, want the chosen runtime", got)
	}
}

func TestChatSessionModelStartsOverWhenTheSessionWouldKeepTheOldModel(t *testing.T) {
	f := newChatModelFixture(t, "ChatModelResume")

	f.choose(t, map[string]any{"model": "claude-first"})
	first, _ := f.send(t, "one")
	claimChatRun(t, f.ownRuntime)
	f.finish(t, first, "provider-session-1")

	// Another model is told to the provider, so the session carries on.
	f.choose(t, map[string]any{"model": "claude-second"})
	second, _ := f.send(t, "two")
	run := claimChatRun(t, f.ownRuntime)
	if run == nil || run.PriorSessionID != "provider-session-1" {
		t.Fatalf("claimed run = %+v", run)
	}
	f.finish(t, second, "provider-session-1")

	// The agent names no model: resuming would silently keep claude-second.
	if w := f.call(t, testHandler.ClearChatSessionModel, "DELETE", nil); w.Code != http.StatusOK {
		t.Fatalf("ClearChatSessionModel: %d %s", w.Code, w.Body.String())
	}
	f.send(t, "three")
	run = claimChatRun(t, f.ownRuntime)
	if run == nil || run.PriorSessionID != "" || !run.PriorSessionResumeUnavailable || run.Agent.Model != "" {
		t.Fatalf("claimed run = %+v", run)
	}
}

func TestChatSessionModelNeedsTheRightToEditTheAgent(t *testing.T) {
	f := newChatModelFixture(t, "ChatModelRights")
	userID := dbfx.User(t, "Chat Model Member", "chat-model-member@multica.test")
	dbfx.Member(t, testWorkspaceID, userID, "member")
	dbfx.Exec(t, `UPDATE chat_session SET creator_id = $1 WHERE id = $2`, userID, f.sessionID)
	member, err := testHandler.Queries.GetMemberByUserAndWorkspace(context.Background(), db.GetMemberByUserAndWorkspaceParams{
		UserID:      util.MustParseUUID(userID),
		WorkspaceID: util.MustParseUUID(testWorkspaceID),
	})
	if err != nil {
		t.Fatalf("load member: %v", err)
	}

	req := newRequest("PUT", "/api/chat/sessions/"+f.sessionID+"/model", map[string]any{"model": "claude-chosen"})
	req.Header.Set("X-User-ID", userID)
	req = withURLParam(req, "sessionId", f.sessionID)
	req = req.WithContext(middleware.SetMemberContext(req.Context(), testWorkspaceID, member))
	w := httptest.NewRecorder()
	testHandler.SetChatSessionModel(w, req)
	if w.Code != http.StatusForbidden {
		t.Fatalf("SetChatSessionModel by a member who cannot edit the agent: %d %s", w.Code, w.Body.String())
	}
}
