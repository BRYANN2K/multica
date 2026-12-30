package daemon

import (
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/multica-ai/multica/server/internal/daemon/execenv"
)

func forkedTask() Task {
	return Task{
		ID: "task", AgentID: "agent", ChatSessionID: "new-chat",
		PriorSessionID: "source-session", PriorWorkDir: "/work/source",
		PriorSessionFork: &PriorSessionFork{SessionID: "source-session", TurnPoint: "turn-2", ChatSessionID: "source-chat"},
	}
}

func TestForkPointFollowsThePriorSession(t *testing.T) {
	task := forkedTask()
	if got := forkPoint(task); got != "turn-2" {
		t.Fatalf("fork point = %q", got)
	}
	if notice := perTurnContextBlocks(task, promptOpts{}); !strings.Contains(notice, "continued from another chat") {
		t.Fatalf("the agent is not told that the files may have moved on: %q", notice)
	}
	for name, session := range map[string]string{"dropped": "", "replaced": "own-session"} {
		task.PriorSessionID = session
		if got := forkPoint(task); got != "" {
			t.Errorf("%s session is still forked at %q", name, got)
		}
		if notice := perTurnContextBlocks(task, promptOpts{}); strings.Contains(notice, "continued from another chat") {
			t.Errorf("%s session still announces a fork", name)
		}
	}
}

func TestCarryForkedSessionCopiesTheClaudeTranscript(t *testing.T) {
	config := t.TempDir()
	env := map[string]string{"CLAUDE_CONFIG_DIR": config}
	source := filepath.Join(config, "projects", encodeTranscriptCwd("/work/source"), "source-session.jsonl")
	if err := os.MkdirAll(filepath.Dir(source), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(source, []byte("history\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	task := forkedTask()
	if !carryForkedSession(task, "claude", "", execenv.TaskContextForEnv{}, "/work/new", env, nil, slog.Default()) {
		t.Fatal("the transcript was not carried")
	}
	got, err := os.ReadFile(filepath.Join(config, "projects", encodeTranscriptCwd("/work/new"), "source-session.jsonl"))
	if err != nil || string(got) != "history\n" {
		t.Fatalf("carried transcript = %q, %v", got, err)
	}
	if kept, _ := os.ReadFile(source); string(kept) != "history\n" {
		t.Fatalf("source transcript changed: %q", kept)
	}
	task.PriorSessionFork = nil
	if carryForkedSession(task, "claude", "", execenv.TaskContextForEnv{}, "/work/other", env, nil, slog.Default()) {
		t.Fatal("a plain resume must keep the strict rule")
	}
}

func TestCarryForkedSessionLinksTheCodexRollout(t *testing.T) {
	home := t.TempDir()
	t.Setenv("CODEX_HOME", home)
	newChat := execenv.TaskContextForEnv{AgentID: "agent", ChatSessionID: "new-chat"}
	sourceChat := execenv.TaskContextForEnv{AgentID: "agent", ChatSessionID: "source-chat"}
	id := "01a2c469-05e4-7a81-8124-50277b76fe1b"
	rel := filepath.Join("2026", "12", "30", "rollout-2026-12-30T01-45-47-"+id+".jsonl")
	source := filepath.Join(execenv.CodexSessionStorePath("", sourceChat), rel)
	if err := os.MkdirAll(filepath.Dir(source), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(source, []byte("rollout\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	task := forkedTask()
	task.PriorSessionID, task.PriorSessionFork.SessionID = id, id
	if !carryForkedSession(task, "codex", "", newChat, "/work/new", nil, nil, slog.Default()) {
		t.Fatal("the rollout was not carried")
	}
	if got, err := os.ReadFile(filepath.Join(execenv.CodexSessionStorePath("", newChat), rel)); err != nil || string(got) != "rollout\n" {
		t.Fatalf("carried rollout = %q, %v", got, err)
	}
}
