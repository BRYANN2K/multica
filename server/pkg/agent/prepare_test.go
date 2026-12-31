package agent

import (
	"context"
	"io"
	"log/slog"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

// A fake CLI that records every line it is sent, so a test can show that
// preparing a session writes no prompt.
func preparedFake(t *testing.T, name, body string) (path, spawns, input string) {
	t.Helper()
	if runtime.GOOS == "windows" {
		t.Skip("shell-script fake binary requires a POSIX shell")
	}
	dir := t.TempDir()
	path, spawns, input = filepath.Join(dir, name), filepath.Join(dir, "spawns"), filepath.Join(dir, "input")
	writeTestExecutable(t, path, []byte(`#!/bin/sh
echo "$$" >> '`+spawns+`'
while IFS= read -r line; do
  printf '%s\n' "$line" >> '`+input+`'
  id=$(printf '%s' "$line" | sed -n 's/.*"id":\([0-9]*\).*/\1/p')
  case "$line" in
`+body+`
  esac
done
`))
	return path, spawns, input
}

func countLines(t *testing.T, path, containing string) int {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	n := 0
	for _, line := range splitNonEmptyLines(string(data)) {
		if strings.Contains(line, containing) {
			n++
		}
	}
	return n
}

func preparedRun(t *testing.T, provider, path, sessionID, spawns, input, prompt string) {
	t.Helper()
	pool := NewWarmSessionPool(WarmSessionPoolConfig{IdleTTL: 30 * time.Second, MaxIdle: 4, Logger: slog.New(slog.NewTextHandler(io.Discard, nil))})
	t.Cleanup(func() { pool.Close() })
	dir := filepath.Dir(path)
	backend, err := New(provider, Config{
		ExecutablePath: path,
		Logger:         slog.New(slog.NewTextHandler(io.Discard, nil)),
		TaskID:         "task-1",
		WarmPool:       pool,
		Env:            map[string]string{"CODEX_HOME": dir, "MULTICA_TOKEN": "mat_1", "MULTICA_TASK_ID": "task-1"},
	})
	if err != nil {
		t.Fatal(err)
	}
	opts := ExecOptions{Cwd: dir, ResumeSessionID: sessionID, Timeout: 20 * time.Second}

	if err := Prepare(t.Context(), backend, opts, time.Minute); err != nil {
		t.Fatalf("Prepare: %v", err)
	}
	if pool.Len() != 1 || countLines(t, spawns, "") != 1 {
		t.Fatalf("after Prepare: pool = %d, spawns = %d", pool.Len(), countLines(t, spawns, ""))
	}
	if n := countLines(t, input, prompt); n != 0 {
		t.Fatalf("Prepare wrote %d prompts", n)
	}
	// Asking again keeps the same process.
	if err := Prepare(t.Context(), backend, opts, time.Minute); err != nil {
		t.Fatalf("second Prepare: %v", err)
	}

	session, err := backend.Execute(context.Background(), "say hi", opts)
	if err != nil {
		t.Fatal(err)
	}
	for range session.Messages {
	}
	result := <-session.Result
	if result.Status != "completed" || result.Output != "hello" {
		t.Fatalf("turn = %+v", result)
	}
	if n := countLines(t, spawns, ""); n != 1 {
		t.Fatalf("the turn did not use the prepared process: %d spawns", n)
	}
}

func TestPrepareClaudeSessionSendsNoPrompt(t *testing.T) {
	path, spawns, input := preparedFake(t, "claude", `    *'"subtype":"initialize"'*)
      printf '{"type":"control_response","response":{"request_id":"`+claudeSupplementInitializeID+`","subtype":"success","response":{"commands":[]}}}\n'
      ;;
    *'"type":"user"'*)
      printf '{"type":"system","subtype":"init","session_id":"sess-1"}\n'
      printf '{"type":"result","subtype":"success","session_id":"sess-1","result":"hello","is_error":false}\n'
      ;;`)
	preparedRun(t, "claude", path, "sess-1", spawns, input, `"type":"user"`)
}

func TestPrepareCodexSessionStartsNoTurn(t *testing.T) {
	path, spawns, input := preparedFake(t, "codex", `    *'"method":"initialize"'*)
      printf '{"jsonrpc":"2.0","id":%s,"result":{}}\n' "$id" ;;
    *'"method":"thread/resume"'*)
      printf '{"jsonrpc":"2.0","id":%s,"result":{"thread":{"id":"thr-1"}}}\n' "$id" ;;
    *'"method":"turn/start"'*)
      printf '{"jsonrpc":"2.0","id":%s,"result":{"turn":{"id":"turn-1"}}}\n' "$id"
      printf '{"jsonrpc":"2.0","method":"turn/started","params":{"threadId":"thr-1","turn":{"id":"turn-1"}}}\n'
      printf '{"jsonrpc":"2.0","method":"item/completed","params":{"threadId":"thr-1","turnId":"turn-1","item":{"type":"agentMessage","id":"m","phase":"final_answer","text":"hello"}}}\n'
      printf '{"jsonrpc":"2.0","method":"turn/completed","params":{"threadId":"thr-1","turn":{"id":"turn-1","status":"completed"}}}\n' ;;`)
	preparedRun(t, "codex", path, "thr-1", spawns, input, "turn/start")
}

func TestPrepareNeedsAPooledResumableBackend(t *testing.T) {
	backend, err := New("claude", Config{Logger: slog.Default()})
	if err != nil {
		t.Fatal(err)
	}
	if err := Prepare(t.Context(), backend, ExecOptions{ResumeSessionID: "s"}, time.Minute); err != ErrPrepareUnsupported {
		t.Fatalf("without a pool: %v", err)
	}
}

func TestWarmPoolPreparedAndTouch(t *testing.T) {
	pool := NewWarmSessionPool(WarmSessionPoolConfig{IdleTTL: time.Minute, MaxIdle: 4, Logger: slog.New(slog.NewTextHandler(io.Discard, nil))})
	defer pool.Close()

	if pool.Touch("claude", "s", time.Minute) {
		t.Fatal("Touch found a process in an empty pool")
	}
	// A prepared process never replaces the one a turn parked.
	parked, prepared := newFakeWarmProc("fp"), newFakeWarmProc("fp")
	pool.Park("claude", "s", parked)
	if pool.parkPrepared("claude", "s", prepared, time.Minute) {
		t.Fatal("prepared process replaced a parked one")
	}
	if prepared.closed.Load() != 1 || parked.closed.Load() != 0 {
		t.Fatalf("closed: prepared=%d parked=%d", prepared.closed.Load(), parked.closed.Load())
	}

	// It is stopped after its own delay.
	short := newFakeWarmProc("fp")
	pool.parkPrepared("claude", "short", short, 20*time.Millisecond)
	deadline := time.Now().Add(10 * time.Second)
	for short.closed.Load() == 0 && time.Now().Before(deadline) {
		time.Sleep(5 * time.Millisecond)
	}
	if short.closed.Load() != 1 {
		t.Fatal("prepared process outlived its delay")
	}

	// Touch lengthens a life and never shortens it.
	if !pool.Touch("claude", "s", time.Millisecond) {
		t.Fatal("Touch lost the parked process")
	}
	time.Sleep(30 * time.Millisecond)
	if parked.closed.Load() != 0 {
		t.Fatal("Touch shortened the life of a parked process")
	}
}
