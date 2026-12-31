package daemon

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/gorilla/websocket"

	"github.com/multica-ai/multica/server/pkg/protocol"
)

// wokenClaimServer is a fake server whose batch claim answers from a script,
// plus one wakeup socket that pushes a targeted task_available on demand.
type wokenClaimServer struct {
	*httptest.Server
	wake   chan protocol.TaskAvailablePayload
	mu     sync.Mutex
	claims []map[string]any
	answer func(n int) string // n counts claims from 1
}

func newWokenClaimServer(t *testing.T, answer func(n int) string) *wokenClaimServer {
	t.Helper()
	s := &wokenClaimServer{wake: make(chan protocol.TaskAvailablePayload, 1), answer: answer}
	s.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.URL.Path == "/wake":
			conn, err := (&websocket.Upgrader{}).Upgrade(w, r, nil)
			if err != nil {
				return
			}
			defer conn.Close()
			for {
				select {
				case <-r.Context().Done():
					return
				case payload, ok := <-s.wake:
					if !ok {
						return
					}
					raw, _ := json.Marshal(payload)
					if conn.WriteJSON(protocol.Message{Type: protocol.EventDaemonTaskAvailable, Payload: raw}) != nil {
						return
					}
				}
			}
		case strings.HasSuffix(r.URL.Path, "/api/daemon/tasks/claim"):
			body := map[string]any{}
			raw, _ := io.ReadAll(r.Body)
			_ = json.Unmarshal(raw, &body)
			s.mu.Lock()
			s.claims = append(s.claims, body)
			n := len(s.claims)
			s.mu.Unlock()
			w.Header().Set("Content-Type", "application/json")
			_, _ = io.WriteString(w, s.answer(n))
		default:
			_, _ = io.WriteString(w, `{}`)
		}
	}))
	t.Cleanup(s.Close)
	return s
}

func (s *wokenClaimServer) claimCount() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return len(s.claims)
}

// startWokenPoller runs the real wakeup reader and poll loop against s, with a
// poll interval no test can wait out: only a wakeup or a retry can claim again.
// It returns the channel that receives the id of each task that started.
func startWokenPoller(t *testing.T, s *wokenClaimServer) <-chan string {
	t.Helper()
	d := New(Config{
		ServerBaseURL:      s.URL,
		HeartbeatInterval:  time.Hour,
		PollInterval:       time.Hour,
		MaxConcurrentTasks: 4,
		WorkspacesRoot:     t.TempDir(),
	}, slog.New(slog.NewTextHandler(noopWriter{}, nil)))
	d.workspaces["ws-1"] = &workspaceState{workspaceID: "ws-1", runtimeIDs: []string{"rt-1"}}
	d.runtimeIndex["rt-1"] = Runtime{ID: "rt-1", Provider: "claude"}
	d.cancelPollInterval = time.Hour
	started := make(chan string, 4)
	d.runner = taskRunnerFunc(func(_ context.Context, task Task, _ string, _ int, _ *slog.Logger) (TaskResult, error) {
		started <- task.ID
		return TaskResult{Status: "completed"}, nil
	})

	conn, _, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(s.URL, "http")+"/wake", nil)
	if err != nil {
		t.Fatalf("dial wakeup socket: %v", err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	wakeups := make(chan taskWakeup, 8)
	var wg sync.WaitGroup
	wg.Add(2)
	go func() { defer wg.Done(); _ = d.readTaskWakeupMessages(conn, wakeups) }()
	go func() { defer wg.Done(); _ = d.pollLoop(ctx, wakeups) }()
	t.Cleanup(func() {
		cancel()
		conn.Close()
		wg.Wait()
	})
	waitForClaims(t, s, 1) // the start-up claim, after which the poller sleeps
	return started
}

func waitForClaims(t *testing.T, s *wokenClaimServer, n int) {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for s.claimCount() < n {
		if time.Now().After(deadline) {
			t.Fatalf("claims = %d, want %d", s.claimCount(), n)
		}
		time.Sleep(5 * time.Millisecond)
	}
}

// A targeted wakeup whose first claim comes back empty must still start the
// task at once, not after the poll interval.
func TestWokenTaskLeftBehindIsClaimedAgain(t *testing.T) {
	t.Parallel()
	s := newWokenClaimServer(t, func(n int) string {
		if n == 3 {
			return `{"tasks":[{"id":"task-1","runtime_id":"rt-1","chat_session_id":"c1","agent":{"name":"a"}}]}`
		}
		return `{"tasks":[]}`
	})
	started := startWokenPoller(t, s)

	s.wake <- protocol.TaskAvailablePayload{RuntimeID: "rt-1", TaskID: "task-1"}
	waitForClaims(t, s, 2) // the wakeup interrupts the sleep
	select {
	case id := <-started:
		if id != "task-1" {
			t.Fatalf("started %q, want task-1", id)
		}
	case <-time.After(3 * time.Second):
		t.Fatalf("woken task still not started; claims = %d", s.claimCount())
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if got := fmt.Sprint(s.claims[1][protocol.ClaimWokenTaskIDsField]); got != "[task-1]" {
		t.Fatalf("woken_task_ids of the wakeup claim = %s, want [task-1]", got)
	}
}

// An agent at its limit, or a chat already running, gets the one claim of the
// wakeup and no retry: the run that ends sends its own wakeup.
func TestWokenTaskBlockedIsNotAskedAgain(t *testing.T) {
	t.Parallel()
	for _, reason := range []string{"agent_at_capacity", "conversation_busy"} {
		s := newWokenClaimServer(t, func(int) string {
			return `{"tasks":[],"woken_tasks_not_claimed":[{"task_id":"task-1","reason":"` + reason + `"}]}`
		})
		startWokenPoller(t, s)
		s.wake <- protocol.TaskAvailablePayload{RuntimeID: "rt-1", TaskID: "task-1"}
		waitForClaims(t, s, 2)
		time.Sleep(wokenClaimFirstDelay + 300*time.Millisecond)
		if got := s.claimCount(); got != 2 {
			t.Fatalf("%s: claims = %d, want 2", reason, got)
		}
	}
}

func TestWokenTaskRetrySchedule(t *testing.T) {
	t.Parallel()
	d := New(Config{}, slog.New(slog.NewTextHandler(noopWriter{}, nil)))
	d.noteWokenTask("rt-1", "task-1")

	// settle runs one claim that left the task behind, sent when it was due.
	settle := func() time.Duration {
		sent := d.snapshotWokenTasks()
		var sentAt time.Time
		if task := sent["task-1"]; task != nil {
			sentAt = task.retryAt
		}
		d.drainWokenRuntimes()
		d.settleWokenTasks(sent, claimTasksResult{}, sentAt)
		return d.wokenClaimWait(time.Hour)
	}
	for i, want := range []time.Duration{500 * time.Millisecond, time.Second, 2 * time.Second, 4 * time.Second, 8 * time.Second, 16 * time.Second} {
		if got := settle(); got > want || got < want-100*time.Millisecond {
			t.Fatalf("delay of retry %d = %v, want %v", i+1, got, want)
		}
		if got := d.drainWokenRuntimes(); len(got) != 1 || got[0] != "rt-1" {
			t.Fatalf("retry %d forces runtimes %v, want [rt-1]", i+1, got)
		}
	}
	if got := settle(); got != time.Hour || len(d.wokenTaskIDs()) != 0 {
		t.Fatalf("after the last retry: wait = %v, tasks = %v; want the normal interval and none", got, d.wokenTaskIDs())
	}
}

func TestWokenTaskSettleIgnoresOtherClaims(t *testing.T) {
	t.Parallel()
	d := New(Config{}, slog.New(slog.NewTextHandler(noopWriter{}, nil)))
	d.noteWokenTask("rt-1", "task-1")
	d.settleWokenTasks(d.snapshotWokenTasks(), claimTasksResult{}, time.Now())

	// A claim from another nudge, before the retry is due, uses nothing up.
	early := d.snapshotWokenTasks()
	d.settleWokenTasks(early, claimTasksResult{}, time.Now())
	if got := early["task-1"].retries; got != 1 {
		t.Fatalf("retries after an early claim = %d, want 1", got)
	}

	// A claim sent before a newer wakeup cannot settle it.
	stale := d.snapshotWokenTasks()
	d.noteWokenTask("rt-1", "task-1")
	d.settleWokenTasks(stale, claimTasksResult{Tasks: []*Task{{ID: "task-1"}}}, time.Now())
	if got := d.wokenTaskIDs(); len(got) != 1 {
		t.Fatalf("tasks = %v, want the newer wakeup kept", got)
	}

	d.settleWokenTasks(d.snapshotWokenTasks(), claimTasksResult{Tasks: []*Task{{ID: "task-1"}}}, time.Now())
	if got := d.wokenTaskIDs(); len(got) != 0 {
		t.Fatalf("tasks = %v after the claim returned it, want none", got)
	}
}
