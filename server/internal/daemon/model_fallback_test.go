package daemon

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/multica-ai/multica/server/pkg/agent"
	"github.com/multica-ai/multica/server/pkg/taskfailure"
)

const (
	reasonQuota   = "agent_error.provider_quota_limit"
	reasonDown    = "agent_error.provider_server_error"
	reasonRefusal = "agent_error.provider_content_filter"
	reasonUnknown = "agent_error.unknown"
)

func fallbackTestDaemon(tools ...string) *Daemon {
	agents := map[string]AgentEntry{}
	for _, tool := range tools {
		agents[tool] = AgentEntry{Path: "/bin/" + tool}
	}
	return &Daemon{logger: slog.New(slog.NewTextHandler(io.Discard, nil)), cfg: Config{Agents: agents}}
}

func fallbackTestTask(config string) Task {
	return Task{ID: "task-1", PriorSessionID: "own-session", Agent: &AgentData{
		ID: "agent-1", Model: "claude-opus", ThinkingLevel: "high",
		CustomArgs: []string{"--own-flag"}, RuntimeConfig: json.RawMessage(config),
	}}
}

type fakeRun struct {
	task     Task
	provider string
	notice   string
	pin      bool
}

// scriptedRuns answers each attempt in turn and records what it was given.
func scriptedRuns(t *testing.T, results ...TaskResult) (taskRunnerFunc, *[]fakeRun) {
	t.Helper()
	runs := &[]fakeRun{}
	return func(ctx context.Context, task Task, provider string, _ int, _ *slog.Logger) (TaskResult, error) {
		if len(*runs) == len(results) {
			t.Fatalf("unexpected extra run on %s", provider)
		}
		run := fakeRun{task: task, provider: provider, pin: !sessionPinDisabled(ctx)}
		if task.attempt != nil {
			run.notice = task.attempt.notice
		}
		*runs = append(*runs, run)
		return results[len(*runs)-1], nil
	}, runs
}

func failedRun(reason string) TaskResult {
	return TaskResult{Status: "blocked", FailureReason: reason, Comment: "boom: " + reason, WorkDir: "/work", EnvRoot: "/env"}
}

func runFallbacks(t *testing.T, d *Daemon, task Task, run taskRunnerFunc) TaskResult {
	t.Helper()
	result, err := d.runModels(t.Context(), task, "claude", 0, d.logger, run)
	if err != nil {
		t.Fatal(err)
	}
	return result
}

func providers(runs []fakeRun) []string {
	out := make([]string, len(runs))
	for i, r := range runs {
		out[i] = r.provider + "/" + r.task.Agent.Model
	}
	return out
}

const twoRows = `{"fallbacks":[{"provider":"claude","model":"claude-sonnet"},{"provider":"codex","model":"gpt","thinking_level":"xhigh"}],"other":1}`

func TestFallbackAfterQuotaSkipsTheSameAccount(t *testing.T) {
	t.Parallel()
	d := fallbackTestDaemon("claude", "codex")
	first := failedRun(reasonQuota)
	first.SessionID = "own-session-2"
	first.Usage = []TaskUsageEntry{{Provider: "claude", Model: "claude-opus", InputTokens: 5}}
	run, runs := scriptedRuns(t, first, TaskResult{
		Status: "completed", Comment: "done", SessionID: "codex-session", WorkDir: "/work",
		Usage: []TaskUsageEntry{{Provider: "codex", Model: "gpt", InputTokens: 7}},
	})
	result := runFallbacks(t, d, fallbackTestTask(twoRows), run)

	if got, want := providers(*runs), []string{"claude/claude-opus", "codex/gpt"}; !slices.Equal(got, want) {
		t.Fatalf("runs = %v, want %v", got, want)
	}
	second := (*runs)[1]
	if second.task.Agent.ThinkingLevel != "xhigh" || second.task.PriorWorkDir != "/work" {
		t.Errorf("second run effort = %q, folder = %q", second.task.Agent.ThinkingLevel, second.task.PriorWorkDir)
	}
	if second.task.PriorSessionID != "" || !second.task.PriorSessionResumeUnavailable || second.pin {
		t.Errorf("the other tool was handed or may store the agent's session: %+v", second)
	}
	if len(second.task.Agent.CustomArgs) != 0 || second.task.Agent.RuntimeConfig != nil {
		t.Errorf("the other tool got the agent's own launch settings")
	}
	for _, want := range []string{"**Codex (gpt)** takes over", "Claude (claude-opus): no quota left"} {
		if !strings.Contains(second.notice, want) {
			t.Errorf("notice %q misses %q", second.notice, want)
		}
	}
	if !strings.Contains(second.task.attempt.handover, "git status") {
		t.Errorf("the next model is not told to check the work: %q", second.task.attempt.handover)
	}
	if result.Status != "completed" || result.SessionID != "" || !result.SessionRolloutMissing || result.ranProvider != "codex" {
		t.Errorf("result = %+v", result)
	}
	if len(result.Usage) != 2 || result.Usage[0].Model != "claude-opus" || result.Usage[1].Model != "gpt" {
		t.Errorf("usage = %+v", result.Usage)
	}
}

func TestFallbackOnTheSameToolKeepsItsSession(t *testing.T) {
	t.Parallel()
	first := failedRun(reasonDown)
	first.SessionID = "own-session-2"
	run, runs := scriptedRuns(t, first, TaskResult{Status: "completed", SessionID: "own-session-2"})
	result := runFallbacks(t, fallbackTestDaemon("claude", "codex"), fallbackTestTask(twoRows), run)
	second := (*runs)[1]
	if second.provider != "claude" || second.task.PriorSessionID != "own-session-2" || len(second.task.Agent.CustomArgs) != 1 {
		t.Errorf("second run = %+v", second)
	}
	if result.SessionID != "own-session-2" || result.SessionRolloutMissing {
		t.Errorf("result = %+v", result)
	}
}

func TestFallbackOnlyOnChosenCauses(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name, config, reason string
		wantRuns             int
	}{
		{"refusal is off by default", twoRows, reasonRefusal, 1},
		{"refusal when switched on", strings.Replace(twoRows, `"other":1`, `"fallback_on":{"refusal":true}`, 1), reasonRefusal, 2},
		{"quota when switched off", strings.Replace(twoRows, `"other":1`, `"fallback_on":{"quota":false}`, 1), reasonQuota, 1},
		{"unknown error", twoRows, reasonUnknown, 1},
		{"timeout", twoRows, "timeout", 1},
		{"no backup", `{"other":1}`, reasonQuota, 1},
		{"unreadable list", `{"fallbacks":"codex"}`, reasonQuota, 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			results := []TaskResult{failedRun(tc.reason)}
			if tc.wantRuns == 2 {
				results = append(results, TaskResult{Status: "completed"})
			}
			run, runs := scriptedRuns(t, results...)
			result := runFallbacks(t, fallbackTestDaemon("claude", "codex"), fallbackTestTask(tc.config), run)
			if len(*runs) != tc.wantRuns {
				t.Fatalf("runs = %v, want %d", providers(*runs), tc.wantRuns)
			}
			if tc.wantRuns == 1 && (result.FailureReason != tc.reason || result.Comment != "boom: "+tc.reason) {
				t.Errorf("the original failure changed: %+v", result)
			}
		})
	}
}

func TestFallbackReportsEveryModelOnce(t *testing.T) {
	t.Parallel()
	config := `{"fallbacks":[{"provider":"codex","model":"gpt"},{"provider":"gemini","model":"flash"}]}`
	first := failedRun(reasonQuota)
	first.SessionID = "own-session-2"
	run, runs := scriptedRuns(t, first, failedRun(reasonDown))
	result := runFallbacks(t, fallbackTestDaemon("claude", "codex"), fallbackTestTask(config), run)
	if len(*runs) != 2 {
		t.Fatalf("runs = %v", providers(*runs))
	}
	if result.Status != "blocked" || result.FailureReason != reasonQuota || result.SessionID != "own-session-2" || result.WorkDir != "/work" {
		t.Errorf("result = %+v", result)
	}
	for _, want := range []string{"Claude (claude-opus): no quota left", "Codex (gpt): the service is down", "Gemini (flash): the tool is not installed"} {
		if strings.Count(result.Comment, want) != 1 {
			t.Errorf("report misses %q:\n%s", want, result.Comment)
		}
	}
}

func TestFallbackStopsWithTheRun(t *testing.T) {
	t.Parallel()
	d := fallbackTestDaemon("claude", "codex")
	ctx, cancel := context.WithCancel(t.Context())
	calls := 0
	_, _ = d.runModels(ctx, fallbackTestTask(twoRows), "claude", 0, d.logger, func(context.Context, Task, string, int, *slog.Logger) (TaskResult, error) {
		calls++
		cancel()
		return failedRun(reasonQuota), nil
	})
	if calls != 1 {
		t.Fatalf("a stopped run started %d models", calls)
	}

	// A stop the poller has not seen yet.
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = io.WriteString(w, `{"status":"cancelled"}`)
	}))
	defer srv.Close()
	d.client = NewClient(srv.URL)
	run, runs := scriptedRuns(t, failedRun(reasonQuota))
	runFallbacks(t, d, fallbackTestTask(twoRows), run)
	if len(*runs) != 1 {
		t.Fatalf("runs = %v", providers(*runs))
	}
}

func fullWindow(kind string, resets time.Time) agent.RateLimitSnapshot {
	return agent.RateLimitSnapshot{Status: agent.RateLimitStatusRejected, Windows: []agent.RateLimitWindow{
		{Kind: kind, Status: agent.RateLimitStatusRejected, ResetsAt: &resets},
	}}
}

func TestFallbackStartsOnTheBackupWhileTheQuotaIsKnownEmpty(t *testing.T) {
	t.Parallel()
	d := fallbackTestDaemon("claude", "codex")
	d.limits.observe("claude", fullWindow(agent.RateLimitWindowSession, time.Now().Add(time.Hour)))
	run, runs := scriptedRuns(t, TaskResult{Status: "completed"})
	runFallbacks(t, d, fallbackTestTask(twoRows), run)
	if got := providers(*runs); !slices.Equal(got, []string{"codex/gpt"}) {
		t.Fatalf("runs = %v", got)
	}
	if first := (*runs)[0]; !strings.Contains(first.notice, "no quota left until") || first.task.attempt.handover != "" || first.task.attempt.continues {
		t.Errorf("first run = %+v", first)
	}

	// The reset has passed.
	d.limits.observe("claude", fullWindow(agent.RateLimitWindowSession, time.Now().Add(-time.Minute)))
	run, runs = scriptedRuns(t, TaskResult{Status: "completed"})
	runFallbacks(t, d, fallbackTestTask(twoRows), run)
	if got := providers(*runs); !slices.Equal(got, []string{"claude/claude-opus"}) {
		t.Fatalf("runs after the reset = %v", got)
	}
}

func TestFallbackWithEveryQuotaEmptyNamesTheNearestReset(t *testing.T) {
	t.Parallel()
	d := fallbackTestDaemon("claude", "codex")
	soon := time.Now().Add(time.Hour)
	d.limits.observe("claude", fullWindow(agent.RateLimitWindowWeekly, soon.Add(48*time.Hour)))
	d.limits.observe("codex", fullWindow(agent.RateLimitWindowSession, soon))
	run, _ := scriptedRuns(t)
	result := runFallbacks(t, d, fallbackTestTask(twoRows), run)
	if want := "The first quota comes back on " + soon.Local().Format("Jan 2, 15:04"); result.FailureReason != reasonQuota || !strings.Contains(result.Comment, want) {
		t.Errorf("result = %+v, want %q", result, want)
	}
}

func TestModelLimits(t *testing.T) {
	t.Parallel()
	now := time.Now()
	reset := now.Add(time.Hour)
	percent := func(v float64) *float64 { return &v }
	opus, sonnet := modelRow{Provider: "claude", Model: "claude-opus"}, modelRow{Provider: "claude", Model: "claude-sonnet"}
	for _, tc := range []struct {
		name                    string
		snap                    agent.RateLimitSnapshot
		opusBlocked, sonBlocked bool
	}{
		{"account window", fullWindow(agent.RateLimitWindowSession, reset), true, true},
		{"one family", fullWindow(agent.RateLimitWindowWeeklyOpus, reset), true, false},
		{"counter only", agent.RateLimitSnapshot{Windows: []agent.RateLimitWindow{{Kind: "weekly", UsedPercent: percent(100), ResetsAt: &reset}}}, true, true},
		{"full but still allowed", agent.RateLimitSnapshot{Status: agent.RateLimitStatusAllowed, Windows: []agent.RateLimitWindow{{Kind: "weekly", UsedPercent: percent(101), ResetsAt: &reset}}}, false, false},
		{"paid credits", agent.RateLimitSnapshot{Credits: &agent.RateLimitCredits{HasCredits: true}, Windows: []agent.RateLimitWindow{{Kind: "weekly", UsedPercent: percent(100), ResetsAt: &reset}}}, false, false},
		{"unknown reset", agent.RateLimitSnapshot{Windows: []agent.RateLimitWindow{{Kind: "weekly", Status: agent.RateLimitStatusRejected}}}, false, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var l modelLimits
			l.observe("claude", tc.snap)
			if got := !l.blockedUntil(opus, now).IsZero(); got != tc.opusBlocked {
				t.Errorf("opus blocked = %v", got)
			}
			if got := !l.blockedUntil(sonnet, now).IsZero(); got != tc.sonBlocked {
				t.Errorf("sonnet blocked = %v", got)
			}
			l.succeeded(sonnet)
			l.succeeded(opus)
			if !l.blockedUntil(opus, now).IsZero() {
				t.Error("a finished run did not clear the limit")
			}
		})
	}
}

// The whole path with two fake CLIs: the second one must find the file the
// first one wrote, inside one task for the server.
func TestHandleTaskContinuesOnTheBackupModel(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("shell-script agent fixture is POSIX-only")
	}
	for _, mode := range []string{"managed folder", "local worktree"} {
		t.Run(mode, func(t *testing.T) { testHandleTaskContinuesOnTheBackupModel(t, mode == "local worktree") })
	}
}

func testHandleTaskContinuesOnTheBackupModel(t *testing.T, worktree bool) {
	bin := t.TempDir()
	first, second := filepath.Join(bin, "claude"), filepath.Join(bin, "codebuddy")
	writeTestExecutable(t, first, []byte(`#!/bin/sh
IFS= read -r _
echo "half done" > work.txt
printf '%s\n' '{"type":"system","session_id":"sess-first"}'
printf '%s\n' '{"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":"working on it"}]}}'
printf '%s\n' '{"type":"result","subtype":"success","is_error":true,"session_id":"sess-first","result":"You have hit your weekly limit"}'
`))
	writeTestExecutable(t, second, []byte(`#!/bin/sh
IFS= read -r _
printf '%s\n' '{"type":"system","session_id":"sess-second"}'
printf '{"type":"result","subtype":"success","is_error":false,"session_id":"sess-second","result":"found: %s"}\n' "$(cat work.txt)"
`))

	var (
		mu       sync.Mutex
		starts   int
		seqs     []int
		texts    []string
		pinned   []string
		complete map[string]any
		failed   string
	)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		mu.Lock()
		defer mu.Unlock()
		switch {
		case strings.HasSuffix(r.URL.Path, "/start"):
			starts++
			_, _ = io.WriteString(w, `{"id":"task-1","status":"running","start_progress_published":true}`)
			return
		case strings.HasSuffix(r.URL.Path, "/messages"):
			var batch struct {
				Messages []TaskMessageData `json:"messages"`
			}
			_ = json.Unmarshal(body, &batch)
			for _, m := range batch.Messages {
				seqs = append(seqs, m.Seq)
				texts = append(texts, m.Content)
			}
		case strings.HasSuffix(r.URL.Path, "/session"):
			pinned = append(pinned, string(body))
		case strings.HasSuffix(r.URL.Path, "/complete"):
			_ = json.Unmarshal(body, &complete)
		case strings.HasSuffix(r.URL.Path, "/fail"):
			failed = string(body)
		}
		_, _ = io.WriteString(w, `{}`)
	}))
	defer srv.Close()

	d := &Daemon{
		client: NewClient(srv.URL), logger: slog.New(slog.NewTextHandler(io.Discard, nil)),
		workspaces:     make(map[string]*workspaceState),
		runtimeIndex:   map[string]Runtime{"rt-1": {ID: "rt-1", Provider: "claude"}},
		activeEnvRoots: make(map[string]int), cancelPollInterval: time.Hour,
		localPathLocks: NewLocalPathLocker(),
		cfg: Config{
			WorkspacesRoot: t.TempDir(), AgentTimeout: 30 * time.Second, ServerBaseURL: srv.URL, DaemonID: "daemon-1",
			Agents: map[string]AgentEntry{"claude": {Path: first}, "codebuddy": {Path: second}},
		},
	}
	d.runner = taskRunnerFunc(d.runTaskWithFallbacks)
	task := Task{
		ID: "task-1", WorkspaceID: "workspace-1", RuntimeID: "rt-1", IssueID: "issue-1", AgentID: "agent-1",
		AuthToken: "mat_fallback", Agent: &AgentData{ID: "agent-1", Name: "test-agent",
			RuntimeConfig: json.RawMessage(`{"fallbacks":[{"provider":"codebuddy"}]}`)},
	}
	if worktree {
		repo := t.TempDir()
		for _, args := range [][]string{{"init", "-q"}, {"-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "--allow-empty", "-m", "start"}} {
			runGitQuiet(t, repo, args...)
		}
		ref, _ := json.Marshal(map[string]string{"local_path": repo, "daemon_id": "daemon-1", "mode": "worktree"})
		task.ProjectID = "project-1"
		task.ProjectResources = []ProjectResourceData{{ID: "res-1", ResourceType: "local_directory", ResourceRef: ref}}
	}
	d.handleTask(t.Context(), task, newTestTaskSlot(0))

	mu.Lock()
	defer mu.Unlock()
	if failed != "" || complete == nil {
		t.Fatalf("the task did not complete: %s\n%v", failed, texts)
	}
	if got := complete["output"]; got != "found: half done" {
		t.Errorf("the second model did not find the first one's work: %v", got)
	}
	if starts != 1 {
		t.Errorf("the task started %d times", starts)
	}
	if complete["session_id"] != nil || complete["session_rollout_missing"] != true {
		t.Errorf("another tool's session was kept: %v", complete)
	}
	for _, pin := range pinned {
		if strings.Contains(pin, "sess-second") {
			t.Errorf("another tool's session was pinned: %s", pin)
		}
	}
	if sorted := slices.Clone(seqs); len(sorted) > 0 {
		slices.Sort(sorted)
		if len(slices.Compact(sorted)) != len(seqs) {
			t.Errorf("transcript rows collide: %v", seqs)
		}
	}
	if all := strings.Join(texts, "\n"); !strings.Contains(all, "working on it") || strings.Count(all, "takes over") != 1 || !strings.Contains(all, "no quota left") {
		t.Errorf("the switch is not shown once in the run: %q", all)
	}
}

func TestFallbackPromptTellsTheNextModelToCheckFirst(t *testing.T) {
	t.Parallel()
	task := Task{ID: "t", IssueID: "i", Agent: &AgentData{ID: "a"}}
	task.attempt = &runAttempt{leftoverRef: "refs/multica/x"}
	task.attempt.handover = fallbackHandover(task.attempt, []triedModel{{row: modelRow{Provider: "claude"}, reason: string(taskfailure.ReasonAgentProviderQuotaLimit)}}, true)
	prompt := BuildPrompt(task, "codex")
	for _, want := range []string{"## Taking over from another model", "Do not redo finished work", "git show refs/multica/x"} {
		if !strings.Contains(prompt, want) {
			t.Errorf("prompt misses %q", want)
		}
	}
}
