package daemon

// A run whose claim names its models (run_model), in place of the agent's own
// list.

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/multica-ai/multica/server/pkg/protocol"
)

// runModelServer records what the daemon reports and answers held.
func runModelServer(t *testing.T, d *Daemon, held bool) func() []protocol.RunModelReport {
	t.Helper()
	var mu sync.Mutex
	var reports []protocol.RunModelReport
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasSuffix(r.URL.Path, "/run-model") {
			_, _ = io.WriteString(w, `{"status":"running"}`)
			return
		}
		var report protocol.RunModelReport
		if err := json.NewDecoder(r.Body).Decode(&report); err != nil {
			t.Errorf("report: %v", err)
		}
		mu.Lock()
		reports = append(reports, report)
		mu.Unlock()
		_ = json.NewEncoder(w).Encode(protocol.RunModelReply{Held: held && report.Exhausted != nil && report.Exhausted.NothingRan})
	}))
	t.Cleanup(srv.Close)
	d.client = NewClient(srv.URL)
	return func() []protocol.RunModelReport {
		mu.Lock()
		defer mu.Unlock()
		return slices.Clone(reports)
	}
}

func chosenTask(config string, rows ...protocol.ModelRow) Task {
	task := fallbackTestTask(config)
	task.Agent.RunModel = &protocol.RunModel{Rows: rows}
	return task
}

var (
	chosenElsewhere = protocol.ModelRow{Provider: "codex", Model: "gpt-chosen", ThinkingLevel: "low"}
	chosenBackup    = protocol.ModelRow{Provider: "claude", Model: "claude-spare"}
)

func TestRunModelReplacesTheAgentsList(t *testing.T) {
	t.Parallel()
	d := fallbackTestDaemon("claude", "codex", "gemini")
	reports := runModelServer(t, d, false)
	run, runs := scriptedRuns(t, failedRun(reasonQuota), TaskResult{Status: "completed"})
	// The agent's own backups are not tried: the claim's rows are the list.
	task := chosenTask(`{"fallbacks":[{"provider":"gemini","model":"agent-backup"}]}`, chosenElsewhere, chosenBackup)
	task.Agent.RunModel.Notice = "Multica: checked elsewhere."
	result := runFallbacks(t, d, task, run)
	if result.Status != "completed" || len(*runs) != 2 {
		t.Fatalf("result %+v after %d runs", result, len(*runs))
	}
	first, second := (*runs)[0], (*runs)[1]
	if first.provider != "codex" || first.task.Agent.Model != "gpt-chosen" || first.task.Agent.ThinkingLevel != "low" {
		t.Errorf("first = %s %+v", first.provider, first.task.Agent)
	}
	// Another tool than the agent's: none of its settings or conversation.
	if first.task.Agent.CustomArgs != nil || first.task.PriorSessionID != "" || first.pin {
		t.Errorf("the agent's own tool settings went to another tool: %+v", first.task.Agent)
	}
	if first.notice != "Multica: checked elsewhere." {
		t.Errorf("first notice = %q", first.notice)
	}
	if second.provider != "claude" || second.task.Agent.Model != "claude-spare" || !strings.Contains(second.notice, "takes over") {
		t.Errorf("second = %s %q", second.provider, second.notice)
	}
	got := reports()
	if len(got) != 2 || got[0].Ran.Model != "gpt-chosen" || got[1].Ran.Model != "claude-spare" ||
		len(got[1].Switches) != 1 || got[1].Switches[0].Reason != reasonQuota {
		t.Errorf("reports = %+v", got)
	}
}

func TestRunModelWithoutOneChangesNothing(t *testing.T) {
	t.Parallel()
	d := fallbackTestDaemon("claude")
	reports := runModelServer(t, d, true)
	run, runs := scriptedRuns(t, TaskResult{Status: "completed"})
	runFallbacks(t, d, fallbackTestTask(`{}`), run)
	if r := (*runs)[0]; r.task.Agent.Model != "claude-opus" || r.task.PriorSessionID != "own-session" || r.task.attempt != nil {
		t.Errorf("run = %+v", r.task)
	}
	if got := reports(); len(got) != 0 {
		t.Errorf("reports = %+v", got)
	}
}

func TestRunModelSkipsAToolTheMachineLacks(t *testing.T) {
	t.Parallel()
	d := fallbackTestDaemon("claude")
	reports := runModelServer(t, d, false)
	run, runs := scriptedRuns(t, TaskResult{Status: "completed"})
	runFallbacks(t, d, chosenTask(`{}`, chosenElsewhere, chosenBackup), run)
	if len(*runs) != 1 || (*runs)[0].task.Agent.Model != "claude-spare" || !strings.Contains((*runs)[0].notice, "not installed") {
		t.Fatalf("runs = %+v", *runs)
	}
	got := reports()
	if len(got) != 1 || len(got[0].Switches) != 1 || got[0].Switches[0].Provider != "codex" {
		t.Errorf("reports = %+v", got)
	}
}

// Quota known to be spent before the run: nothing starts, the server takes the
// run back and no result is reported.
func TestRunModelSpentBeforeTheRunIsGivenBack(t *testing.T) {
	t.Parallel()
	d := fallbackTestDaemon("claude")
	reports := runModelServer(t, d, true)
	back := time.Now().Add(time.Hour)
	d.limits.observe("claude", fullWindow("session", back))
	run, runs := scriptedRuns(t)
	_, err := d.runModels(t.Context(), chosenTask(`{}`, chosenBackup), "claude", 0, d.logger, run)
	if !errors.Is(err, errStartClaimRejected) || len(*runs) != 0 {
		t.Fatalf("err = %v after %d runs", err, len(*runs))
	}
	got := reports()
	if len(got) != 1 || got[0].Exhausted == nil || !got[0].Exhausted.NothingRan || got[0].Exhausted.Until == nil ||
		!got[0].Exhausted.Until.Equal(back) {
		t.Fatalf("reports = %+v", got)
	}
}

// A server that does not hold the run gets the usual blocked result.
func TestRunModelSpentDuringTheRun(t *testing.T) {
	t.Parallel()
	d := fallbackTestDaemon("claude", "codex")
	reports := runModelServer(t, d, true)
	run, _ := scriptedRuns(t, failedRun(reasonQuota), failedRun(reasonQuota))
	result := runFallbacks(t, d, chosenTask(`{}`, chosenBackup, chosenElsewhere), run)
	if result.Status != "blocked" || !strings.Contains(result.Comment, "No model could finish") {
		t.Fatalf("result = %+v", result)
	}
	got := reports()
	last := got[len(got)-1]
	if last.Exhausted == nil || last.Exhausted.NothingRan || len(last.Switches) != 2 {
		t.Fatalf("reports = %+v", got)
	}
}

// The agent's conditions still say what moves a run to the next model.
func TestRunModelKeepsTheAgentsConditions(t *testing.T) {
	t.Parallel()
	d := fallbackTestDaemon("claude", "codex")
	reports := runModelServer(t, d, true)
	run, runs := scriptedRuns(t, failedRun(reasonRefusal))
	result := runFallbacks(t, d, chosenTask(`{}`, chosenBackup, chosenElsewhere), run)
	if result.FailureReason != reasonRefusal || len(*runs) != 1 {
		t.Fatalf("a refusal moved the run: %+v", result)
	}
	for _, r := range reports() {
		if r.Exhausted != nil {
			t.Fatalf("reports = %+v", reports())
		}
	}
}

// An older server has no route for the reports: the run ends as usual.
func TestRunModelReportFailureDoesNotStopTheRun(t *testing.T) {
	t.Parallel()
	d := fallbackTestDaemon("claude")
	srv := httptest.NewServer(http.NotFoundHandler())
	t.Cleanup(srv.Close)
	d.client = NewClient(srv.URL)
	run, _ := scriptedRuns(t, failedRun(reasonQuota))
	result := runFallbacks(t, d, chosenTask(`{}`, chosenBackup), run)
	if result.Status != "blocked" {
		t.Fatalf("result = %+v", result)
	}
}
