package agent

import (
	"log/slog"
	"slices"
	"testing"
)

func TestClaudeForkArgs(t *testing.T) {
	plain := buildClaudeArgs(ExecOptions{ResumeSessionID: "s"}, slog.Default())
	if slices.Contains(plain, "--fork-session") {
		t.Fatalf("a plain resume forks: %v", plain)
	}
	forked := buildClaudeArgs(ExecOptions{ResumeSessionID: "s", ResumeForkAt: "u"}, slog.Default())
	at := slices.Index(forked, "--resume")
	if at < 0 || !slices.Equal(forked[at:at+5], []string{"--resume", "s", "--resume-session-at", "u", "--fork-session"}) {
		t.Fatalf("fork args = %v", forked)
	}
}

func TestForkNeverTakesAParkedProcess(t *testing.T) {
	if got := (ExecOptions{ResumeSessionID: "s"}).warmSessionID(); got != "s" {
		t.Fatalf("plain resume looks for %q", got)
	}
	if got := (ExecOptions{ResumeSessionID: "s", ResumeForkAt: "u"}).warmSessionID(); got != "" {
		t.Fatalf("fork looks for the parked process of %q", got)
	}
}

func TestCodexResumeMethod(t *testing.T) {
	params := map[string]any{"threadId": "s"}
	if got := codexResumeMethod(params, ExecOptions{ResumeSessionID: "s"}); got != "thread/resume" || params["lastTurnId"] != nil {
		t.Fatalf("plain resume = %s %v", got, params)
	}
	if got := codexResumeMethod(params, ExecOptions{ResumeSessionID: "s", ResumeForkAt: "t"}); got != "thread/fork" || params["lastTurnId"] != "t" {
		t.Fatalf("fork = %s %v", got, params)
	}
}
