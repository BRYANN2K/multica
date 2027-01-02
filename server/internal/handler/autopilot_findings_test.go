package handler

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"testing"

	"github.com/multica-ai/multica/server/internal/events"
	"github.com/multica-ai/multica/server/internal/service"
	"github.com/multica-ai/multica/server/internal/testutil"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
	"github.com/multica-ai/multica/server/pkg/protocol"
)

// findingsAgent is an agent on a machine whose app can report findings.
func findingsAgent(t *testing.T, name string) (agentID, runtimeID string) {
	t.Helper()
	if testHandler == nil {
		t.Skip("handler test fixture not initialized (no DB?)")
	}
	runtimeID = dbfx.Runtime(t, name+" "+workflowTestSuffix(), testutil.Cols{
		"metadata": testutil.Raw(`'{"capabilities":["` + protocol.DaemonCapabilityAutomationFindingsV1 + `"]}'::jsonb`),
	})
	agentID = createHandlerTestAgent(t, name+" "+workflowTestSuffix(), nil)
	dbfx.Exec(t, `UPDATE agent SET runtime_id = $1 WHERE id = $2`, runtimeID, agentID)
	return agentID, runtimeID
}

// forgetAutomation removes an automation and everything it made.
func forgetAutomation(t *testing.T, autopilotID string) {
	t.Helper()
	t.Cleanup(func() {
		ctx := context.Background()
		issues := `(SELECT id FROM issue WHERE origin_id = $1 AND origin_type = 'autopilot')`
		for _, q := range []string{
			`DELETE FROM agent_task_queue WHERE issue_id IN ` + issues,
			`DELETE FROM agent_task_queue WHERE autopilot_run_id IN (SELECT id FROM autopilot_run WHERE autopilot_id = $1)`,
			`DELETE FROM comment WHERE issue_id IN ` + issues,
			`DELETE FROM issue_step_passage WHERE issue_id IN ` + issues,
			`DELETE FROM issue_subscriber WHERE issue_id IN ` + issues,
			`DELETE FROM issue_handoff WHERE target_issue_id IN ` + issues,
			`DELETE FROM issue WHERE origin_id = $1 AND origin_type = 'autopilot'`,
			`DELETE FROM inbox_item WHERE details->>'autopilot_id' = $1::text`,
			`DELETE FROM autopilot_finding WHERE autopilot_id = $1`,
			`DELETE FROM autopilot_job WHERE autopilot_id = $1`,
			`DELETE FROM autopilot_lineage WHERE autopilot_id = $1`,
			`DELETE FROM autopilot_run WHERE autopilot_id = $1`,
			`DELETE FROM autopilot_trigger WHERE autopilot_id = $1`,
			`DELETE FROM autopilot_rule_version WHERE autopilot_id = $1`,
			`DELETE FROM autopilot_subscriber WHERE autopilot_id = $1`,
			`DELETE FROM autopilot WHERE id = $1`,
		} {
			if _, err := testPool.Exec(ctx, q, autopilotID); err != nil {
				t.Errorf("cleanup %q: %v", q, err)
			}
		}
	})
}

// automation creates an automation that opens tasks from findings.
func automation(t *testing.T, agentID, projectID string, over map[string]any) string {
	t.Helper()
	body := map[string]any{
		"title": "Veille " + workflowTestSuffix(), "description": "Cherche ce qui cloche.",
		"assignee_id": agentID, "execution_mode": "findings",
	}
	if projectID != "" {
		body["project_id"] = projectID
	}
	for k, v := range over {
		body[k] = v
	}
	var created AutopilotResponse
	testutil.Call(t, testHandler.CreateAutopilot, newRequest("POST", "/api/autopilots?workspace_id="+testWorkspaceID, body)).
		Want(http.StatusCreated).JSON(&created)
	forgetAutomation(t, created.ID)
	return created.ID
}

type automationRun struct {
	runID, taskID, agentID string
}

// startRun presses "run now" and has the agent's machine take the run.
func startAutomationRun(t *testing.T, autopilotID string) automationRun {
	t.Helper()
	var run AutopilotRunResponse
	testutil.Call(t, testHandler.TriggerAutopilot, withURLParam(
		newRequest("POST", "/api/autopilots/"+autopilotID+"/trigger?workspace_id="+testWorkspaceID, nil), "id", autopilotID)).
		Want(http.StatusOK).JSON(&run)
	if run.Status != "running" || run.TaskID == nil {
		t.Fatalf("run = %+v, want a running run with a task", run)
	}
	return takeRun(t, run.ID)
}

func takeRun(t *testing.T, runID string) automationRun {
	t.Helper()
	out := automationRun{runID: runID}
	dbfx.QueryRow(t, `SELECT id, agent_id FROM agent_task_queue WHERE autopilot_run_id = $1`, runID).Scan(&out.taskID, &out.agentID)
	dbfx.Exec(t, `UPDATE agent_task_queue SET status = 'running', dispatched_at = now(), started_at = now() WHERE id = $1`, out.taskID)
	return out
}

func asRunAgent(req *http.Request, run automationRun) *http.Request {
	req.Header.Set("X-Agent-ID", run.agentID)
	req.Header.Set("X-Task-ID", run.taskID)
	return req
}

func reportFinding(t *testing.T, run automationRun, body map[string]any) *testutil.Response {
	t.Helper()
	req := asRunAgent(newRequest("POST", "/api/autopilots/findings?workspace_id="+testWorkspaceID, body), run)
	return testutil.Call(t, testHandler.ReportAutopilotFinding, req)
}

func finding(key, severity, title string) map[string]any {
	return map[string]any{"key": key, "severity": severity, "title": title, "body": "Détail de " + key, "source": "contrôle"}
}

func completeRun(t *testing.T, run automationRun, output string) {
	t.Helper()
	result, _ := json.Marshal(map[string]string{"output": output})
	if _, err := testHandler.TaskService.CompleteTask(context.Background(), parseUUID(run.taskID), result, "", "", "", false, "", ""); err != nil {
		t.Fatalf("complete task: %v", err)
	}
}

// workAutomations does what the sweeper does once the jobs are due.
func workAutomations(t *testing.T) {
	t.Helper()
	dbfx.Exec(t, `UPDATE autopilot_job SET due_at = now() WHERE workspace_id = $1 AND done_at IS NULL`, testWorkspaceID)
	if err := testHandler.ProcessAutomationJobs(context.Background(), parseUUID(testWorkspaceID)); err != nil {
		t.Fatalf("process automation jobs: %v", err)
	}
}

type bornTask struct {
	id, title, priority, status, description, assigneeType, assigneeID, workflowID, lane string
	runs                                                                                 int
}

func tasksOf(t *testing.T, autopilotID string) []bornTask {
	t.Helper()
	rows, err := testPool.Query(context.Background(), `
SELECT i.id::text, i.title, i.priority, i.status, COALESCE(i.description, ''), COALESCE(i.assignee_type, ''),
       COALESCE(i.assignee_id::text, ''), COALESCE(i.workflow_id::text, ''), COALESCE(i.lane_key, ''),
       (SELECT count(*) FROM agent_task_queue q WHERE q.issue_id = i.id)
FROM issue i WHERE i.origin_type = 'autopilot' AND i.origin_id = $1 ORDER BY i.number`, autopilotID)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	out := []bornTask{}
	for rows.Next() {
		var b bornTask
		if err := rows.Scan(&b.id, &b.title, &b.priority, &b.status, &b.description, &b.assigneeType, &b.assigneeID, &b.workflowID, &b.lane, &b.runs); err != nil {
			t.Fatal(err)
		}
		out = append(out, b)
	}
	return out
}

type watched struct {
	Policy findingPolicyResponse `json:"policy"`
	Runs   []watchRunResponse    `json:"runs"`
}

func watch(t *testing.T, autopilotID string) watched {
	t.Helper()
	var out watched
	testutil.Call(t, testHandler.GetAutopilotWatch, withURLParam(
		newRequest("GET", "/api/autopilots/"+autopilotID+"/watch?workspace_id="+testWorkspaceID, nil), "id", autopilotID)).
		Want(http.StatusOK).JSON(&out)
	return out
}

func watchedRun(t *testing.T, autopilotID, runID string) watchRunResponse {
	t.Helper()
	for _, r := range watch(t, autopilotID).Runs {
		if r.ID == runID {
			return r
		}
	}
	t.Fatalf("run %s is not listed", runID)
	return watchRunResponse{}
}

func setPolicy(t *testing.T, autopilotID string, body map[string]any, as ...func(*http.Request) *http.Request) *testutil.Response {
	t.Helper()
	req := newRequest("PUT", "/api/autopilots/"+autopilotID+"/findings-policy?workspace_id="+testWorkspaceID, body)
	for _, f := range as {
		req = f(req)
	}
	return testutil.Call(t, testHandler.SetAutopilotFindingPolicy, withURLParam(req, "id", autopilotID))
}

func setIssueStatus(t *testing.T, issueID, status string, as ...func(*http.Request) *http.Request) {
	t.Helper()
	req := newRequest("PUT", "/api/issues/"+issueID+"?workspace_id="+testWorkspaceID, map[string]any{"status": status})
	for _, f := range as {
		req = f(req)
	}
	testutil.Call(t, testHandler.UpdateIssue, withURLParam(req, "id", issueID)).Want(http.StatusOK)
}

func comments(t *testing.T, issueID string) []string {
	t.Helper()
	rows, err := testPool.Query(context.Background(), `SELECT content FROM comment WHERE issue_id = $1 ORDER BY created_at`, issueID)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	out := []string{}
	for rows.Next() {
		var content string
		if err := rows.Scan(&content); err != nil {
			t.Fatal(err)
		}
		out = append(out, content)
	}
	return out
}

func TestFindingsRunWithNothingLeavesOnlyAHistoryLine(t *testing.T) {
	agentID, _ := findingsAgent(t, "Guetteur")
	ap := automation(t, agentID, "", nil)
	run := startAutomationRun(t, ap)
	completeRun(t, run, "214 paquets regardés, rien à signaler.\nDétail.")
	// The server's task listener says so; the handler alone has none.
	testHandler.Bus.Publish(events.Event{Type: protocol.EventAutopilotRunDone, WorkspaceID: testWorkspaceID, ActorType: "system",
		Payload: map[string]any{"run_id": run.runID, "autopilot_id": ap, "status": "completed"}})
	workAutomations(t)

	if got := tasksOf(t, ap); len(got) != 0 {
		t.Fatalf("tasks = %+v, want none", got)
	}
	line := watchedRun(t, ap, run.runID)
	if line.Status != "completed" || line.Headline != "214 paquets regardés, rien à signaler." || len(line.Tasks) != 0 || line.Findings == nil || line.Findings.Reported != 0 {
		t.Fatalf("history line = %+v", line)
	}
	if n := dbfx.Count(t, `SELECT count(*) FROM inbox_item WHERE details->>'autopilot_id' = $1`, ap); n != 0 {
		t.Fatalf("inbox items = %d, want none", n)
	}
}

func TestFindingsCapKeepsTheWorstAndSumsUpTheRest(t *testing.T) {
	agentID, _ := findingsAgent(t, "見張り")
	ap := automation(t, agentID, "", nil)
	setPolicy(t, ap, map[string]any{"cap": 2}).Want(http.StatusOK)
	run := startAutomationRun(t, ap)
	for _, f := range []map[string]any{
		finding("k-low", "low", "Faible"), finding("k-crit", "critical", "Critique"),
		finding("k-med", "medium", "Moyenne"), finding("k-high", "high", "Haute"),
	} {
		reportFinding(t, run, f).Want(http.StatusOK)
	}
	// Reporting a key again in the same run replaces it, it is not a fifth.
	reportFinding(t, run, finding("k-med", "medium", "Moyenne, précisée")).Want(http.StatusOK)
	if got := tasksOf(t, ap); len(got) != 0 {
		t.Fatalf("tasks before the run ends = %+v", got)
	}
	completeRun(t, run, "Quatre choses.")
	workAutomations(t)

	got := tasksOf(t, ap)
	if len(got) != 2 || got[0].title != "Critique" || got[0].priority != "urgent" || got[1].title != "Haute" || got[1].priority != "high" {
		t.Fatalf("tasks = %+v, want the two worst", got)
	}
	for _, task := range got {
		if task.status != "todo" || task.assigneeID != agentID || task.runs != 1 {
			t.Errorf("task = %+v, want as a task of an automation is born", task)
		}
		// Its facts are data a reader gets in their language, and the rule on
		// public pull requests reaches the agents.
		if strings.Contains(task.description, "Severity") || strings.Contains(task.description, "Found by") {
			t.Errorf("description = %q, want the finding alone", task.description)
		}
		var issue IssueResponse
		testutil.Call(t, testHandler.GetIssue, factoryIssueRequest("GET", task.id, "", nil)).Want(http.StatusOK).JSON(&issue)
		if o := issue.AutopilotOrigin; o == nil || o.Key == "" || o.Rule != service.SecurityRule {
			t.Errorf("origin = %+v, want the key and the rule", o)
		}
	}
	line := watchedRun(t, ap, run.runID)
	if line.Findings == nil || line.Findings.Reported != 4 || line.Findings.Opened != 2 || len(line.Findings.Over) != 2 ||
		line.Findings.Over[0].Title != "Moyenne, précisée" || line.Findings.Over[1].Title != "Faible" || len(line.Tasks) != 2 {
		t.Fatalf("history line = %+v %+v", line, line.Findings)
	}
	// What was over the cap is not lost: the next run that reports it opens it.
	next := startAutomationRun(t, ap)
	reportFinding(t, next, finding("k-med", "medium", "Moyenne encore")).Want(http.StatusOK)
	completeRun(t, next, "Une chose.")
	workAutomations(t)
	if got := tasksOf(t, ap); len(got) != 3 {
		t.Fatalf("tasks = %d, want 3", len(got))
	}
}

func TestFindingsSameKeyCompletesTheOpenTask(t *testing.T) {
	agentID, _ := findingsAgent(t, "Wächter")
	ap := automation(t, agentID, "", nil)
	report := func(severity string) automationRun {
		run := startAutomationRun(t, ap)
		reportFinding(t, run, finding("adv-1:lib", severity, "Bibliothèque à monter")).Want(http.StatusOK)
		completeRun(t, run, "Vu.")
		workAutomations(t)
		return run
	}
	report("medium")
	first := tasksOf(t, ap)
	if len(first) != 1 || first[0].runs != 1 {
		t.Fatalf("tasks = %+v", first)
	}
	// The same link an audit leaves, with no task behind it.
	if came := readHandoffs(t, first[0].id).CameFrom; len(came) != 1 || came[0].Kind != linkFinding || came[0].Source != nil {
		t.Fatalf("came from = %+v", came)
	}
	dbfx.Exec(t, `UPDATE agent_task_queue SET status = 'completed', completed_at = now() WHERE issue_id = $1`, first[0].id)

	// Seen again, no worse: one comment, no second task, no second run.
	again := report("medium")
	got := tasksOf(t, ap)
	if len(got) != 1 || got[0].runs != 1 || got[0].priority != "medium" {
		t.Fatalf("after the same finding = %+v", got)
	}
	if c := comments(t, got[0].id); len(c) != 1 || !strings.Contains(c[0], "Found again") {
		t.Fatalf("comments = %q", c)
	}
	line := watchedRun(t, ap, again.runID)
	if line.Findings.Opened != 0 || line.Findings.Added != 1 || len(line.Tasks) != 1 || line.Tasks[0].Outcome != "added" {
		t.Fatalf("history line = %+v %+v", line, line.Findings)
	}

	// Worse: the comment, the priority and one run.
	report("critical")
	got = tasksOf(t, ap)
	if len(got) != 1 || got[0].runs != 2 || got[0].priority != "urgent" || len(comments(t, got[0].id)) != 2 {
		t.Fatalf("after a worse finding = %+v %q", got, comments(t, got[0].id))
	}
	dbfx.Exec(t, `UPDATE agent_task_queue SET status = 'completed', completed_at = now() WHERE issue_id = $1`, got[0].id)
	// As bad as the worst known is not worse.
	report("critical")
	if got = tasksOf(t, ap); len(got) != 1 || got[0].runs != 2 {
		t.Fatalf("after the same critical finding = %+v", got)
	}

	// Done or cancelled: a new finding opens a new task that links the old one.
	for i, status := range []string{"done", "cancelled"} {
		setIssueStatus(t, tasksOf(t, ap)[i].id, status)
		report("low")
		got = tasksOf(t, ap)
		if len(got) != i+2 || !strings.Contains(got[i+1].description, "mention://issue/"+got[i].id) {
			t.Fatalf("after %s = %d tasks, last %q", status, len(got), got[len(got)-1].description)
		}
	}
}

func TestFindingsTwoRunsAtOnceOpenOneTask(t *testing.T) {
	agentID, _ := findingsAgent(t, "Doppio")
	ap := automation(t, agentID, "", nil)
	setPolicy(t, ap, map[string]any{"cap": 50}).Want(http.StatusOK)
	first, second := startAutomationRun(t, ap), startAutomationRun(t, ap)
	const keys = 8
	for i := range keys {
		for _, run := range []automationRun{first, second} {
			reportFinding(t, run, finding(fmt.Sprintf("same-%d", i), "high", fmt.Sprintf("Même constat %d", i))).Want(http.StatusOK)
		}
	}
	completeRun(t, first, "a")
	completeRun(t, second, "b")

	var wg sync.WaitGroup
	errs := make(chan error, 4)
	for _, run := range []automationRun{first, second, first, second} {
		wg.Go(func() {
			errs <- testHandler.settleAutomationRun(context.Background(), parseUUID(ap), parseUUID(run.runID))
		})
	}
	wg.Wait()
	close(errs)
	for err := range errs {
		if err != nil {
			t.Fatalf("settle: %v", err)
		}
	}
	got := tasksOf(t, ap)
	if len(got) != keys {
		t.Fatalf("tasks = %d, want %d: %+v", len(got), keys, got)
	}
	for _, task := range got {
		if c := comments(t, task.id); task.runs != 1 || len(c) != 1 {
			t.Errorf("task %q: runs %d, comments %d, want 1 and 1", task.title, task.runs, len(c))
		}
	}
}

func TestFindingsSameKeyInAnotherProjectIsAnotherTask(t *testing.T) {
	agentID, _ := findingsAgent(t, "Deux")
	one := createWorkflowTestProject(t, "Un "+workflowTestSuffix())
	two := createWorkflowTestProject(t, "二 "+workflowTestSuffix())
	ap := automation(t, agentID, one, nil)
	for _, project := range []string{one, two} {
		dbfx.Exec(t, `UPDATE autopilot SET project_id = $1 WHERE id = $2`, project, ap)
		run := startAutomationRun(t, ap)
		reportFinding(t, run, finding("shared", "low", "Partout")).Want(http.StatusOK)
		completeRun(t, run, "vu")
		workAutomations(t)
	}
	if got := tasksOf(t, ap); len(got) != 2 {
		t.Fatalf("tasks = %+v, want one per project", got)
	}
}

func TestFindingsFailedRunIsNeverNothingFound(t *testing.T) {
	agentID, _ := findingsAgent(t, "Cassé")
	ap := automation(t, agentID, "", nil)

	empty := startAutomationRun(t, ap)
	if _, err := testHandler.TaskService.FailTask(context.Background(), parseUUID(empty.taskID), "the scanner crashed", "", "", "", "agent_error", false, "", ""); err != nil {
		t.Fatalf("fail task: %v", err)
	}
	workAutomations(t)
	if line := watchedRun(t, ap, empty.runID); line.Status != "failed" || line.FailureReason == nil {
		t.Fatalf("failed run = %+v", line)
	}

	// What it had reported before it failed is not thrown away.
	half := startAutomationRun(t, ap)
	reportFinding(t, half, finding("before-crash", "high", "Vu avant la panne")).Want(http.StatusOK)
	if _, err := testHandler.TaskService.FailTask(context.Background(), parseUUID(half.taskID), "the scanner crashed", "", "", "", "agent_error", false, "", ""); err != nil {
		t.Fatalf("fail task: %v", err)
	}
	dbfx.Exec(t, `DELETE FROM agent_task_queue WHERE autopilot_run_id = $1 AND id <> $2`, half.runID, half.taskID)
	dbfx.Exec(t, `UPDATE autopilot_run SET status = 'failed', completed_at = now() WHERE id = $1`, half.runID)
	workAutomations(t)
	if line := watchedRun(t, ap, half.runID); line.Status != "failed" || line.Findings == nil || line.Findings.Opened != 1 {
		t.Fatalf("failed run with a finding = %+v", line)
	}

	// An agent that could not look ends its run normally but not successfully.
	blind := startAutomationRun(t, ap)
	reportFinding(t, blind, map[string]any{"cannot_check": "Pas d'accès au dépôt."}).Want(http.StatusOK)
	completeRun(t, blind, "Je n'ai rien pu regarder.")
	workAutomations(t)
	line := watchedRun(t, ap, blind.runID)
	if line.Status != "failed" || line.FailureReason == nil || *line.FailureReason != "Pas d'accès au dépôt." {
		t.Fatalf("run that could not check = %+v", line)
	}
}

func TestFindingsSurviveARestartBetweenFindingAndTask(t *testing.T) {
	agentID, _ := findingsAgent(t, "Reprise")
	ap := automation(t, agentID, "", nil)
	run := startAutomationRun(t, ap)
	reportFinding(t, run, finding("restart-a", "high", "Avant l'arrêt")).Want(http.StatusOK)
	reportFinding(t, run, finding("restart-b", "low", "Aussi")).Want(http.StatusOK)
	completeRun(t, run, "vu")

	// The server stops after one task is written and before its run starts.
	ctx := context.Background()
	autopilot, err := testHandler.Queries.GetAutopilot(ctx, parseUUID(ap))
	if err != nil {
		t.Fatal(err)
	}
	stored, err := testHandler.Queries.GetAutopilotRun(ctx, parseUUID(run.runID))
	if err != nil {
		t.Fatal(err)
	}
	all, err := testHandler.Queries.ListAutopilotRunFindings(ctx, db.ListAutopilotRunFindingsParams{AutopilotID: parseUUID(ap), RunID: parseUUID(run.runID)})
	if err != nil {
		t.Fatal(err)
	}
	for _, f := range all {
		if f.Key == "restart-a" {
			if _, err := testHandler.decideFinding(ctx, autopilot, stored, f); err != nil {
				t.Fatalf("decide: %v", err)
			}
		}
	}
	if got := tasksOf(t, ap); len(got) != 1 || got[0].runs != 0 {
		t.Fatalf("after the stop = %+v, want one task without a run", got)
	}

	// The job is still there; a new server takes it up, twice for good measure.
	workAutomations(t)
	if err := testHandler.settleAutomationRun(ctx, parseUUID(ap), parseUUID(run.runID)); err != nil {
		t.Fatalf("settle again: %v", err)
	}
	got := tasksOf(t, ap)
	if len(got) != 2 || got[0].runs != 1 || got[1].runs != 1 {
		t.Fatalf("after the restart = %+v, want two tasks with one run each", got)
	}
	for _, task := range got {
		if c := comments(t, task.id); len(c) != 0 {
			t.Errorf("comments = %q", c)
		}
	}
}

func TestFindingsRights(t *testing.T) {
	agentID, _ := findingsAgent(t, "Droits")
	ap := automation(t, agentID, "", nil)
	run := startAutomationRun(t, ap)

	// A person has no run to report from.
	testutil.Call(t, testHandler.ReportAutopilotFinding, newRequest("POST", "/api/autopilots/findings?workspace_id="+testWorkspaceID,
		finding("k", "high", "T"))).Want(http.StatusForbidden)
	// Another agent cannot report into the run.
	other := createHandlerTestAgent(t, "Autre "+workflowTestSuffix(), nil)
	otherTask := createHandlerTestTaskForAgent(t, other)
	reportFinding(t, automationRun{runID: run.runID, agentID: other, taskID: otherTask}, finding("k", "high", "T")).Want(http.StatusConflict)
	// A made-up task id for the right agent is not a run.
	reportFinding(t, automationRun{agentID: agentID, taskID: otherTask}, finding("k", "high", "T")).Want(http.StatusForbidden)
	// A bad finding says why.
	for _, bad := range []map[string]any{
		finding("", "high", "T"), finding("k", "grave", "T"), finding("k", "high", ""), finding("a\nb", "high", "T"),
	} {
		reportFinding(t, run, bad).Want(http.StatusBadRequest)
	}
	completeRun(t, run, "vu")
	// The run is over.
	reportFinding(t, run, finding("late", "high", "Trop tard")).Want(http.StatusConflict)

	// A run of an automation that takes no findings refuses them.
	plain := automation(t, agentID, "", map[string]any{"execution_mode": "run_only"})
	reportFinding(t, startAutomationRun(t, plain), finding("k", "high", "T")).Want(http.StatusConflict)

	_, asMember := addWorkflowTestMember(t, "finding-reader")
	setPolicy(t, ap, map[string]any{"cap": 9}, asMember).Want(http.StatusForbidden)
	setPolicy(t, ap, map[string]any{"cap": 0}).Want(http.StatusBadRequest)
	setPolicy(t, ap, map[string]any{"urgent_from": "grave"}).Want(http.StatusBadRequest)
	if got := watch(t, ap).Policy; got.Cap != service.DefaultFindingCap || !got.UpdateOpen || got.UrgentFrom != "high" || got.NotifyMe {
		t.Fatalf("default policy = %+v", got)
	}
}

func TestFindingsSeriousOneTellsWhoAsked(t *testing.T) {
	agentID, _ := findingsAgent(t, "Alerte")
	// Quiet all day: the notice goes out all the same.
	ap := automation(t, agentID, "", map[string]any{
		"quiet_hours": map[string]any{"enabled": true, "start": "00:00", "end": "23:59", "timezone": "UTC"},
	})
	told := func() int {
		return dbfx.Count(t, `SELECT count(*) FROM inbox_item WHERE type = 'autopilot_finding' AND details->>'autopilot_id' = $1`, ap)
	}
	report := func(key, severity string) automationRun {
		run := startAutomationRun(t, ap)
		reportFinding(t, run, finding(key, severity, "Grave "+key)).Want(http.StatusOK)
		return run
	}
	report("unasked", "critical")
	if told() != 0 {
		t.Fatal("told someone who did not ask")
	}
	setPolicy(t, ap, map[string]any{"notify": true}).Want(http.StatusOK)
	if !watch(t, ap).Policy.NotifyMe {
		t.Fatal("notify_me not kept")
	}
	report("small", "medium")
	if told() != 0 {
		t.Fatal("told of a finding that is not serious")
	}
	run := report("big", "high")
	// At once: the run has not ended and no task exists.
	if told() != 1 || len(tasksOf(t, ap)) != 0 {
		t.Fatalf("told = %d, tasks = %d, want the notice before any task", told(), len(tasksOf(t, ap)))
	}
	reportFinding(t, run, finding("big", "high", "Grave big")).Want(http.StatusOK)
	completeRun(t, run, "vu")
	workAutomations(t)
	// The same one, still open and no worse, is not said again; worse is.
	report("big", "high")
	if told() != 1 {
		t.Fatalf("told = %d after the same finding", told())
	}
	report("big", "critical")
	if told() != 2 {
		t.Fatalf("told = %d after a worse finding", told())
	}
	setPolicy(t, ap, map[string]any{"notify": false}).Want(http.StatusOK)
	report("other", "critical")
	if told() != 2 {
		t.Fatal("told after the member asked no more")
	}
}
