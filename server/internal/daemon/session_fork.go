package daemon

import (
	"log/slog"

	"github.com/multica-ai/multica/server/internal/daemon/execenv"
	"github.com/multica-ai/multica/server/pkg/agent"
)

// PriorSessionFork says that PriorSessionID belongs to another chat, which
// goes on by itself: this chat continues from one turn of that session, in a
// session of its own.
type PriorSessionFork struct {
	SessionID     string `json:"session_id"`
	TurnPoint     string `json:"turn_point"`
	ChatSessionID string `json:"chat_session_id"`
}

// forkPoint is the turn this run continues from, or "" for a plain resume. It
// follows PriorSessionID, so a run that dropped or replaced the prior session
// is never told to fork it.
func forkPoint(task Task) string {
	fork := task.PriorSessionFork
	if fork == nil || fork.SessionID == "" || fork.SessionID != task.PriorSessionID {
		return ""
	}
	return fork.TurnPoint
}

// carryForkedSession puts the other chat's session where this run's CLI looks
// for it. Both chats keep their own directory and their own store, so without
// this the CLI would not find the conversation. The other chat's files are
// only read.
func carryForkedSession(task Task, provider, profile string, taskCtx execenv.TaskContextForEnv, workDir string, childEnv map[string]string, customArgs []string, taskLog *slog.Logger) bool {
	if forkPoint(task) == "" || !agent.CanForkSession(provider) {
		return false
	}
	if provider == "codex" {
		from := taskCtx
		from.ChatSessionID = task.PriorSessionFork.ChatSessionID
		return execenv.CarryCodexSession(profile, from, taskCtx, task.PriorSessionID, taskLog)
	}
	store, ok := worktreeTranscriptStore(provider, true, childEnv, customArgs)
	return ok && carryTranscript(store, task.PriorSessionID, workDir, task.PriorWorkDir, taskLog)
}

// forkedChatNotice tells the agent what a branched conversation does not say
// by itself: its history is right, but the files may have moved on.
func forkedChatNotice(task Task) string {
	if forkPoint(task) == "" {
		return ""
	}
	return "## Conversation continued from another chat\n\n" +
		"The user went back to an earlier answer of another chat and continues from there. What was said after that answer is not part of this conversation. " +
		"The files were not taken back to that moment, and your working directory may be a new one: look at the current state before you rely on a file you read or changed earlier.\n\n"
}
