package handler

import (
	"context"
	"net/http"
	"strings"
	"testing"

	"github.com/multica-ai/multica/server/internal/testutil"
)

// chatTurn runs one turn of a chat: the question, the claim and the answer.
func chatTurn(t *testing.T, chatSessionID, agentID, runtimeID, daemonID string, result map[string]any) *PriorSessionFork {
	t.Helper()
	dbfx.Insert(t, "chat_message", testutil.Cols{"chat_session_id": chatSessionID, "role": "user", "content": "question"})
	dbfx.Task(t, agentID, testutil.Cols{"runtime_id": runtimeID, "chat_session_id": chatSessionID, "priority": 1000})
	claim := testutil.WithURLParams(newDaemonTokenRequest(http.MethodPost, "/api/daemon/runtimes/"+runtimeID+"/claim", nil, testWorkspaceID, daemonID), "runtimeId", runtimeID)
	var claimed struct {
		Task *struct {
			ID               string            `json:"id"`
			PriorSessionID   string            `json:"prior_session_id"`
			PriorSessionFork *PriorSessionFork `json:"prior_session_fork"`
		} `json:"task"`
	}
	testutil.Call(t, testHandler.ClaimTaskByRuntime, claim).Want(http.StatusOK).JSON(&claimed)
	if claimed.Task == nil {
		t.Fatal("no task claimed")
	}
	dbfx.Exec(t, `UPDATE agent_task_queue SET status = 'running', started_at = now() WHERE id = $1`, claimed.Task.ID)
	done := testutil.WithURLParams(newDaemonTokenRequest(http.MethodPost, "/api/daemon/tasks/"+claimed.Task.ID+"/complete", result, testWorkspaceID, daemonID), "taskId", claimed.Task.ID)
	testutil.Call(t, testHandler.CompleteTask, done).Want(http.StatusOK)
	return claimed.Task.PriorSessionFork
}

func chatAnswers(t *testing.T, chatSessionID string) []ChatMessageResponse {
	t.Helper()
	var messages, answers []ChatMessageResponse
	req := testutil.WithURLParams(newRequest(http.MethodGet, "/api/chat/sessions/"+chatSessionID+"/messages", nil), "sessionId", chatSessionID)
	testutil.Call(t, testHandler.ListChatMessages, withChatTestWorkspaceCtx(t, req)).Want(http.StatusOK).JSON(&messages)
	for _, m := range messages {
		if m.Role == "assistant" {
			answers = append(answers, m)
		}
	}
	return answers
}

func branchChat(t *testing.T, chatSessionID, messageID string, want int) *testutil.Response {
	t.Helper()
	req := newRequest(http.MethodPost, "/api/chat/sessions/"+chatSessionID+"/branch", map[string]any{"message_id": messageID, "title": "Second try"})
	return testutil.Call(t, testHandler.BranchChatSession, withChatTestWorkspaceCtx(t, testutil.WithURLParams(req, "sessionId", chatSessionID))).Want(want)
}

func TestBranchChatSession(t *testing.T) {
	if testHandler == nil || testPool == nil {
		t.Skip("database not available")
	}
	// Not t.Context(): it is cancelled before cleanups run, and these delete the agent.
	agentID, runtimeID, daemonID := createRuntimeGuardAgent(t, context.Background())
	source := dbfx.ChatSession(t, agentID, testutil.Cols{"title": "Fix the menu", "explicitly_created_at": testutil.Raw("now()")})

	chatTurn(t, source, agentID, runtimeID, daemonID, map[string]any{"output": "old daemon", "session_id": "S", "work_dir": "/work/source"})
	chatTurn(t, source, agentID, runtimeID, daemonID, map[string]any{"output": "first answer", "session_id": "S", "work_dir": "/work/source", "turn_point": "turn-2"})
	chatTurn(t, source, agentID, runtimeID, daemonID, map[string]any{"output": "second answer", "session_id": "S", "work_dir": "/work/source", "turn_point": "turn-3"})
	answers := chatAnswers(t, source)
	if len(answers) != 3 || answers[0].CanBranch || !answers[1].CanBranch || !answers[2].CanBranch {
		t.Fatalf("answers = %+v, want only the last two to continue in a new chat", answers)
	}
	branchChat(t, source, answers[0].ID, http.StatusConflict)

	var branch ChatSessionResponse
	branchChat(t, source, answers[1].ID, http.StatusCreated).JSON(&branch)
	t.Cleanup(func() { testPool.Exec(t.Context(), testutil.DeleteChatSessionByID, branch.ID) })
	from := branch.BranchedFrom
	if branch.Title != "Second try" || from == nil || from.ChatSessionID != source || from.MessageID != answers[1].ID || from.Title != "Fix the menu" || !strings.Contains(from.Preview, "first answer") {
		t.Fatalf("branch = %+v from %+v", branch, from)
	}

	fork := chatTurn(t, branch.ID, agentID, runtimeID, daemonID, map[string]any{"output": "other answer", "session_id": "S-branch", "work_dir": "/work/branch", "turn_point": "turn-b1"})
	if fork == nil || *fork != (PriorSessionFork{SessionID: "S", TurnPoint: "turn-2", ChatSessionID: source}) {
		t.Fatalf("first run of the branch = %+v, want a fork of S at turn-2", fork)
	}
	if fork := chatTurn(t, branch.ID, agentID, runtimeID, daemonID, map[string]any{"output": "again", "session_id": "S-branch", "work_dir": "/work/branch"}); fork != nil {
		t.Fatalf("second run of the branch forks again: %+v", fork)
	}
	if fork := chatTurn(t, source, agentID, runtimeID, daemonID, map[string]any{"output": "third", "session_id": "S", "work_dir": "/work/source"}); fork != nil {
		t.Fatalf("the source chat was changed: %+v", fork)
	}
	if got := len(chatAnswers(t, source)); got != 4 {
		t.Fatalf("source chat has %d answers, want its own 4", got)
	}

	// The agent moved to another machine: its sessions stayed on the first one.
	other := dbfx.Runtime(t, "chat-branch-other-runtime", nil)
	dbfx.Exec(t, `UPDATE agent SET runtime_id = $2 WHERE id = $1`, agentID, other)
	branchChat(t, source, answers[1].ID, http.StatusConflict)
}
