package handler

import (
	"context"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/multica-ai/multica/server/internal/entitlement"
	"github.com/multica-ai/multica/server/internal/entitlement/entitlementtest"
	"github.com/multica-ai/multica/server/internal/testutil"
	"github.com/multica-ai/multica/server/pkg/protocol"
)

func addEventTrigger(t *testing.T, autopilotID string, event map[string]any) *testutil.Response {
	t.Helper()
	return testutil.Call(t, testHandler.CreateAutopilotTrigger, withURLParam(
		newRequest("POST", "/api/autopilots/"+autopilotID+"/triggers?workspace_id="+testWorkspaceID,
			map[string]any{"kind": "event", "app_event": event}), "id", autopilotID))
}

// onStep creates an automation that starts when a task of the project reaches
// the status.
func onStep(t *testing.T, agentID, projectID, status string, over map[string]any) string {
	t.Helper()
	ap := automation(t, agentID, projectID, over)
	var trigger AutopilotTriggerResponse
	addEventTrigger(t, ap, map[string]any{"type": "step_reached", "status_key": status}).Want(http.StatusCreated).JSON(&trigger)
	if trigger.Kind != "event" || trigger.AppEvent == nil || trigger.AppEvent.StatusKey != status {
		t.Fatalf("trigger = %+v", trigger)
	}
	return ap
}

func eventRuns(t *testing.T, autopilotID string) []string {
	t.Helper()
	rows, err := testPool.Query(context.Background(),
		`SELECT id::text FROM autopilot_run WHERE autopilot_id = $1 AND source = 'event' ORDER BY created_at`, autopilotID)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	out := []string{}
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			t.Fatal(err)
		}
		out = append(out, id)
	}
	return out
}

func wantEventRuns(t *testing.T, autopilotID string, n int) []string {
	t.Helper()
	workAutomations(t)
	got := eventRuns(t, autopilotID)
	if len(got) != n {
		var notes []string
		dbfx.QueryRow(t, `SELECT COALESCE(array_agg(COALESCE(note, 'pending')), '{}') FROM autopilot_job WHERE autopilot_id = $1`, autopilotID).Scan(&notes)
		t.Fatalf("event runs = %d, want %d (jobs: %v)", len(got), n, notes)
	}
	return got
}

// eventTask is a task of the project in progress, ready to be moved.
func eventTask(t *testing.T, projectID, title string) string {
	t.Helper()
	id := createFactoryIssueForTest(t, projectID, title, "in_progress", nil)
	t.Cleanup(func() {
		testPool.Exec(context.Background(), `DELETE FROM agent_task_queue WHERE issue_id = $1`, id)
		testPool.Exec(context.Background(), `DELETE FROM autopilot_lineage WHERE subject_id = $1`, id)
	})
	return id
}

func endOpenRuns(t *testing.T, issueID string) {
	t.Helper()
	dbfx.Exec(t, `UPDATE agent_task_queue SET status = 'completed', completed_at = now() WHERE issue_id = $1 AND status NOT IN ('completed', 'failed', 'cancelled')`, issueID)
}

func TestAppEventStepReachedStartsOneRunPerStay(t *testing.T) {
	agentID, _ := findingsAgent(t, "Veilleur")
	project := createWorkflowTestProject(t, "Événements "+workflowTestSuffix())
	elsewhere := createWorkflowTestProject(t, "別 "+workflowTestSuffix())
	ap := onStep(t, agentID, project, "in_review", nil)

	addEventTrigger(t, ap, map[string]any{"type": "step_reached", "status_key": "no_such_step"}).Want(http.StatusBadRequest)
	addEventTrigger(t, ap, map[string]any{"type": "step_reached"}).Want(http.StatusBadRequest)
	addEventTrigger(t, ap, map[string]any{"type": "moon_rose"}).Want(http.StatusBadRequest)
	addEventTrigger(t, ap, map[string]any{"type": "step_reached", "status_key": "in_review", "workflow_id": uuid.NewString()}).Want(http.StatusBadRequest)

	task := eventTask(t, project, "À relire")
	other := eventTask(t, elsewhere, "Ailleurs")
	setIssueStatus(t, other, "in_review")
	wantEventRuns(t, ap, 0)
	setIssueStatus(t, task, "in_review")
	runs := wantEventRuns(t, ap, 1)
	line := watchedRun(t, ap, runs[0])
	if line.Source != "event" || line.Status != "running" {
		t.Fatalf("history line = %+v", line)
	}
	var payload string
	dbfx.QueryRow(t, `SELECT trigger_payload::text FROM autopilot_run WHERE id = $1`, runs[0]).Scan(&payload)
	if !strings.Contains(payload, "À relire") || !strings.Contains(payload, "step_reached") {
		t.Fatalf("payload = %s", payload)
	}
	// The same stay starts it once; coming back is another stay.
	wantEventRuns(t, ap, 1)
	setIssueStatus(t, task, "in_progress")
	setIssueStatus(t, task, "in_review")
	wantEventRuns(t, ap, 2)
	// Switched off, it hears nothing.
	dbfx.Exec(t, `UPDATE autopilot SET status = 'paused' WHERE id = $1`, ap)
	setIssueStatus(t, task, "in_progress")
	setIssueStatus(t, task, "in_review")
	wantEventRuns(t, ap, 2)
}

// A list row says what starts an automation from inside the app: the switched on
// events only.
func TestAppEventIsNamedInTheList(t *testing.T) {
	agentID, _ := findingsAgent(t, "Veilleur")
	ap := onStep(t, agentID, "", "in_review", nil)
	var off AutopilotTriggerResponse
	addEventTrigger(t, ap, map[string]any{"type": "release_merged"}).Want(http.StatusCreated).JSON(&off)
	dbfx.Exec(t, `UPDATE autopilot_trigger SET enabled = FALSE WHERE id = $1`, off.ID)
	plain := automation(t, agentID, "", nil)

	var list struct {
		Items []struct {
			AutopilotID string `json:"autopilot_id"`
			Events      []struct {
				Type      string `json:"type"`
				StatusKey string `json:"status_key"`
			} `json:"events"`
		} `json:"items"`
	}
	testutil.Call(t, testHandler.ListAutopilotWatch, newRequest("GET", "/api/autopilots/watch?workspace_id="+testWorkspaceID, nil)).
		Want(http.StatusOK).JSON(&list)
	seen := 0
	for _, item := range list.Items {
		switch item.AutopilotID {
		case ap:
			seen++
			if len(item.Events) != 1 || item.Events[0].Type != "step_reached" || item.Events[0].StatusKey != "in_review" {
				t.Errorf("events = %+v, want the one switched on", item.Events)
			}
		case plain:
			seen++
			if len(item.Events) != 0 {
				t.Errorf("events = %+v, want none", item.Events)
			}
		}
	}
	if seen != 2 {
		t.Fatalf("%d of the 2 automations listed", seen)
	}
}

func TestAppEventSurvivesALostListener(t *testing.T) {
	agentID, _ := findingsAgent(t, "Rattrapage")
	project := createWorkflowTestProject(t, "Perdu "+workflowTestSuffix())
	ap := onStep(t, agentID, project, "in_review", nil)
	task := eventTask(t, project, "Perdu puis retrouvé")
	setIssueStatus(t, task, "in_review")
	dbfx.Exec(t, `DELETE FROM autopilot_job WHERE autopilot_id = $1`, ap)
	wantEventRuns(t, ap, 0)
	dbfx.Exec(t, `UPDATE autopilot_trigger SET created_at = now() - interval '1 hour' WHERE autopilot_id = $1`, ap)
	for range 2 {
		if err := testHandler.RecoverAutomationEvents(context.Background(), time.Now().Add(-time.Hour), time.Now().Add(time.Minute)); err != nil {
			t.Fatalf("recover: %v", err)
		}
	}
	wantEventRuns(t, ap, 1)
}

func TestAppEventWaitsOutQuietHoursAndCountsInTheQuota(t *testing.T) {
	agentID, _ := findingsAgent(t, "Silencieux")
	project := createWorkflowTestProject(t, "Calme "+workflowTestSuffix())
	ap := onStep(t, agentID, project, "in_review", map[string]any{
		"quiet_hours": map[string]any{"enabled": true, "start": "00:00", "end": "23:59", "timezone": "UTC"},
	})
	if now := time.Now().UTC(); now.Hour() == 23 && now.Minute() == 59 {
		t.Skip("the one minute the quiet hours leave open")
	}
	setIssueStatus(t, eventTask(t, project, "La nuit"), "in_review")
	wantEventRuns(t, ap, 0)
	if n := dbfx.Count(t, `SELECT count(*) FROM autopilot_job WHERE autopilot_id = $1 AND done_at IS NULL AND due_at > now() + interval '1 minute'`, ap); n != 1 {
		t.Fatalf("deferred jobs = %d, want 1", n)
	}

	// A full period refuses an event run as it does a scheduled one, and the
	// history says so.
	dbfx.Exec(t, `UPDATE autopilot SET quiet_hours = NULL WHERE id = $1`, ap)
	start := time.Now().UTC().Truncate(time.Second)
	end, limit := start.Add(time.Hour), 0
	stub := entitlementtest.New()
	stub.Set(uuid.MustParse(testWorkspaceID), entitlement.GateAutopilotRuns, entitlement.Decision{
		Gate:           entitlement.Gate{Action: entitlement.ActionEnforce, Limit: &limit, PeriodStart: &start, PeriodEnd: &end, ResetAt: &end},
		PolicyRevision: 1, SubscriptionVersion: 1,
	})
	prior := testHandler.AutopilotService.Entitlements
	testHandler.AutopilotService.Entitlements = stub
	t.Cleanup(func() {
		testHandler.AutopilotService.Entitlements = prior
		testPool.Exec(context.Background(), `DELETE FROM autopilot_quota_reservation WHERE workspace_id = $1`, testWorkspaceID)
		testPool.Exec(context.Background(), `DELETE FROM autopilot_quota_period WHERE workspace_id = $1`, testWorkspaceID)
		testPool.Exec(context.Background(), `DELETE FROM inbox_item WHERE workspace_id = $1 AND type = 'autopilot_quota_exceeded'`, testWorkspaceID)
	})
	runs := wantEventRuns(t, ap, 1)
	if line := watchedRun(t, ap, runs[0]); line.Status != "skipped" || line.ReasonCode == nil || *line.ReasonCode != "quota_exceeded" {
		t.Fatalf("history line = %+v", line)
	}
}

func TestAppEventNeverStartsWhatCausedIt(t *testing.T) {
	agentID, _ := findingsAgent(t, "Boucle")
	project := createWorkflowTestProject(t, "Boucle "+workflowTestSuffix())
	// A starts on "todo", where its own tasks are born; B on "in_review"; C
	// watches "todo" too.
	a := onStep(t, agentID, project, "todo", map[string]any{"title": "A"})
	b := onStep(t, agentID, project, "in_review", map[string]any{"title": "B"})

	run := startAutomationRun(t, a)
	reportFinding(t, run, finding("loop-a", "high", "Trouvé par A")).Want(http.StatusOK)
	completeRun(t, run, "un")
	workAutomations(t)
	born := tasksOf(t, a)[0]
	endOpenRuns(t, born.id)
	wantEventRuns(t, a, 0)

	c := onStep(t, agentID, project, "todo", map[string]any{"title": "C"})
	// B did not make A's task: a person moving it to review starts B.
	setIssueStatus(t, born.id, "in_review")
	bRuns := wantEventRuns(t, b, 1)
	bRun := takeRun(t, bRuns[0])

	// B's task is born through A's and B's work: A is not started, C is.
	reportFinding(t, bRun, finding("loop-b", "high", "Trouvé par B")).Want(http.StatusOK)
	completeRun(t, bRun, "un")
	workAutomations(t)
	if len(tasksOf(t, b)) != 1 {
		t.Fatalf("B's tasks = %+v", tasksOf(t, b))
	}
	endOpenRuns(t, tasksOf(t, b)[0].id)
	wantEventRuns(t, a, 0)
	wantEventRuns(t, c, 1)
	// A person's move does not make A the author of its own task any less.
	setIssueStatus(t, born.id, "in_progress")
	setIssueStatus(t, born.id, "todo")
	endOpenRuns(t, born.id)
	wantEventRuns(t, a, 0)
}

func TestAppEventFollowsTheRunsBehindAnAgent(t *testing.T) {
	agentID, _ := findingsAgent(t, "Chaîne")
	project := createWorkflowTestProject(t, "Chaîne "+workflowTestSuffix())
	a := onStep(t, agentID, project, "in_review", map[string]any{"title": "A"})
	b := onStep(t, agentID, project, "todo", map[string]any{"title": "B", "execution_mode": "run_only"})
	task := eventTask(t, project, "Tâche d'une personne")

	setIssueStatus(t, task, "todo")
	endOpenRuns(t, task)
	bRun := takeRun(t, wantEventRuns(t, b, 1)[0])
	// B's run moves the task: A, which did not lead there, starts. B does not
	// start on its own move back.
	setIssueStatus(t, task, "in_review", func(r *http.Request) *http.Request { return asRunAgent(r, bRun) })
	endOpenRuns(t, task)
	wantEventRuns(t, a, 1)
	setIssueStatus(t, task, "todo", func(r *http.Request) *http.Request { return asRunAgent(r, bRun) })
	endOpenRuns(t, task)
	wantEventRuns(t, b, 1)

	// So does the run that B's run delegated to.
	delegated := createHandlerTestTaskForAgentOnIssue(t, agentID, task)
	dbfx.Exec(t, `UPDATE agent_task_queue SET delegated_from_task_id = $1 WHERE id = $2`, bRun.taskID, delegated)
	byDelegate := func(r *http.Request) *http.Request {
		return asRunAgent(r, automationRun{agentID: agentID, taskID: delegated})
	}
	setIssueStatus(t, task, "in_progress", byDelegate)
	setIssueStatus(t, task, "todo", byDelegate)
	wantEventRuns(t, b, 1)

	// A move the app makes on its own counts every automation that moved the
	// task before.
	setIssueStatus(t, task, "in_progress")
	issue, err := testHandler.Queries.GetIssue(context.Background(), parseUUID(task))
	if err != nil {
		t.Fatal(err)
	}
	if _, moved, err := testHandler.moveByWorkflow(context.Background(), issue, "todo", "workflow_checks"); err != nil || !moved {
		t.Fatalf("system move: %v %v", moved, err)
	}
	endOpenRuns(t, task)
	wantEventRuns(t, b, 1)

	// An agent's unrelated run, and a person, start it again.
	unrelated := createHandlerTestTaskForAgent(t, agentID)
	setIssueStatus(t, task, "in_progress")
	setIssueStatus(t, task, "todo", func(r *http.Request) *http.Request {
		return asRunAgent(r, automationRun{agentID: agentID, taskID: unrelated})
	})
	endOpenRuns(t, task)
	wantEventRuns(t, b, 2)
}

func TestAppEventMergeIntoTheReleaseBranch(t *testing.T) {
	fx := newAfterMergeFixture(t, "Livraison "+workflowTestSuffix(), "production")
	agentID, _ := findingsAgent(t, "Après")
	ap := automation(t, agentID, fx.projectID, map[string]any{"execution_mode": "run_only"})
	addEventTrigger(t, ap, map[string]any{"type": "release_merged"}).Want(http.StatusCreated)
	now := func() string { return time.Now().Add(time.Second).UTC().Format(time.RFC3339) }
	forgetReleases := func() {
		testPool.Exec(context.Background(), `DELETE FROM agent_task_queue WHERE issue_id IN (SELECT id FROM issue WHERE project_id = $1)`, fx.projectID)
		testPool.Exec(context.Background(), `DELETE FROM issue WHERE project_id = $1`, fx.projectID)
	}
	t.Cleanup(forgetReleases)

	fx.report(t, 1, "Travail", "integration", "merged", now())
	wantEventRuns(t, ap, 0)
	fx.report(t, 2, "Mise en ligne", "production", "merged", now())
	run := takeRun(t, wantEventRuns(t, ap, 1)[0])
	// The same merge reported again by another machine is the same event.
	fx.report(t, 2, "Mise en ligne", "production", "merged", now())
	wantEventRuns(t, ap, 1)
	completeRun(t, run, "vu")
	// A merge from before the trigger existed is history.
	fx.report(t, 3, "Vieille", "production", "merged", "2026-12-20T20:00:00Z")
	wantEventRuns(t, ap, 1)

	// A merge a machine traces to the automation's own run does not start it.
	again := takeRun(t, func() string {
		var out AutopilotRunResponse
		testutil.Call(t, testHandler.TriggerAutopilot, withURLParam(newRequest("POST", "/api/autopilots/"+ap+"/trigger?workspace_id="+testWorkspaceID, nil), "id", ap)).
			Want(http.StatusOK).JSON(&out)
		return out.ID
	}())
	item := map[string]any{
		"repo_owner": "after-merge", "repo_name": fx.repo, "number": 4, "title": "Fait par l'automatisation", "state": "merged",
		"merged": true, "merged_at": now(), "created_at": "2026-12-20T18:00:00Z", "updated_at": now(), "base_branch": "production",
	}
	req := withURLParam(newLocalPRDaemonRequest("POST", "/api/daemon/workspaces/"+testWorkspaceID+"/github/sync-prs",
		map[string]any{"pull_requests": []map[string]any{item}, "task_id": again.taskID}, testWorkspaceID, "daemon-events", testUserID), "workspaceId", testWorkspaceID)
	testutil.Call(t, testHandler.SyncDaemonGitHubPRs, req).Want(http.StatusOK)
	wantEventRuns(t, ap, 1)
}

// An app from before findings keeps working as it did, and is never handed a
// run whose findings it could not report.
func TestFindingsOldClientsAndApps(t *testing.T) {
	agentID, runtimeID := findingsAgent(t, "Ancien")
	ap := automation(t, agentID, "", nil)
	setPolicy(t, ap, map[string]any{"cap": 7}).Want(http.StatusOK)
	// An old client renames it without knowing the new fields.
	testutil.Call(t, testHandler.UpdateAutopilot, withURLParam(newRequest("PATCH", "/api/autopilots/"+ap+"?workspace_id="+testWorkspaceID,
		map[string]any{"title": "Renommée"}), "id", ap)).Want(http.StatusOK)
	if got := watch(t, ap).Policy; got.Cap != 7 {
		t.Fatalf("cap = %d after an old client's edit", got.Cap)
	}

	claim := func(capabilities string) *testutil.Response {
		req := newOwnerDaemonRequest(http.MethodPost, "/api/daemon/runtimes/"+runtimeID+"/tasks/claim", nil)
		req.Header.Set("X-Client-Capabilities", capabilities)
		refreshClaimFixtureHeartbeat(t, runtimeID)
		return testutil.Call(t, testHandler.ClaimTaskByRuntime, withURLParam(req, "runtimeId", runtimeID))
	}
	queued := func() string {
		var run AutopilotRunResponse
		testutil.Call(t, testHandler.TriggerAutopilot, withURLParam(newRequest("POST", "/api/autopilots/"+ap+"/trigger?workspace_id="+testWorkspaceID, nil), "id", ap)).
			Want(http.StatusOK).JSON(&run)
		if run.Status != "running" {
			t.Fatalf("run = %+v", run)
		}
		return run.ID
	}
	first := queued()
	var claimed struct {
		Task *AgentTaskResponse `json:"task"`
	}
	claim(protocol.DaemonCapabilityAutomationFindingsV1).Want(http.StatusOK).JSON(&claimed)
	if claimed.Task == nil || claimed.Task.AutopilotRunID != first {
		t.Fatalf("claim = %+v", claimed.Task)
	}
	for _, want := range []string{"Cherche ce qui cloche.", "multica autopilot finding add", "up to 7 new tasks", "pull request"} {
		if !strings.Contains(claimed.Task.AutopilotDescription, want) {
			t.Errorf("instructions lack %q: %s", want, claimed.Task.AutopilotDescription)
		}
	}
	dbfx.Exec(t, `UPDATE agent_task_queue SET status = 'completed', completed_at = now() WHERE autopilot_run_id = $1`, first)
	dbfx.Exec(t, `UPDATE autopilot_run SET status = 'completed' WHERE id = $1`, first)

	// A machine downgraded since the run was queued: the run fails rather than
	// reading as nothing found.
	second := queued()
	claim("")
	var status string
	dbfx.QueryRow(t, `SELECT status FROM autopilot_run WHERE id = $1`, second).Scan(&status)
	if status != "failed" {
		t.Fatalf("run on an old app = %q, want failed", status)
	}
	// A machine that registered without the command is not given the run at all.
	dbfx.Exec(t, `UPDATE agent_runtime SET metadata = '{}'::jsonb WHERE id = $1`, runtimeID)
	var skipped AutopilotRunResponse
	testutil.Call(t, testHandler.TriggerAutopilot, withURLParam(newRequest("POST", "/api/autopilots/"+ap+"/trigger?workspace_id="+testWorkspaceID, nil), "id", ap)).
		Want(http.StatusOK).JSON(&skipped)
	if skipped.Status != "skipped" || skipped.FailureReason == nil || !strings.Contains(*skipped.FailureReason, "update") {
		t.Fatalf("run = %+v", skipped)
	}
	// Other modes do not ask for it.
	plain := automation(t, agentID, "", map[string]any{"execution_mode": "run_only"})
	startAutomationRun(t, plain)
}

func TestAutomationDraftStaysOffUntilAPersonAccepts(t *testing.T) {
	agentID, _ := findingsAgent(t, "Rédacteur")
	var out struct {
		Autopilot AutopilotResponse    `json:"autopilot"`
		Run       AutopilotRunResponse `json:"run"`
	}
	testutil.Call(t, testHandler.CreateAutopilotDraft, newRequest("POST", "/api/autopilots/drafts?workspace_id="+testWorkspaceID, map[string]any{
		"words": "毎朝、脆弱性を調べて\n簡単なものは直して", "assignee_id": agentID, "timezone": "Asia/Tokyo",
	})).Want(http.StatusCreated).JSON(&out)
	ap := out.Autopilot
	forgetAutomation(t, ap.ID)
	if ap.Status != "paused" || ap.PauseReason == nil || *ap.PauseReason != "draft" || ap.Title != "毎朝、脆弱性を調べて" || out.Run.Status != "running" {
		t.Fatalf("draft = %+v, run = %+v", ap, out.Run)
	}
	run := takeRun(t, out.Run.ID)
	if line := watchedRun(t, ap.ID, run.runID); !line.Draft {
		t.Fatalf("history line = %+v", line)
	}
	// The run that prepares it takes no findings.
	reportFinding(t, run, finding("k", "high", "T")).Want(http.StatusConflict)

	patch := func(body map[string]any, as ...func(*http.Request) *http.Request) *testutil.Response {
		req := newRequest("PATCH", "/api/autopilots/"+ap.ID+"?workspace_id="+testWorkspaceID, body)
		for _, f := range as {
			req = f(req)
		}
		return testutil.Call(t, testHandler.UpdateAutopilot, withURLParam(req, "id", ap.ID))
	}
	byAgent := func(r *http.Request) *http.Request { return asRunAgent(r, run) }
	dbfx.Exec(t, `UPDATE agent_task_queue SET originator_user_id = $1 WHERE id = $2`, testUserID, run.taskID)
	patch(map[string]any{"title": "Veille des failles"}, byAgent).Want(http.StatusOK)
	refused := patch(map[string]any{"status": "active"}, byAgent).Want(http.StatusForbidden).Text()
	if !strings.Contains(refused, "autopilot_draft_needs_person") {
		t.Fatalf("refusal = %s", refused)
	}

	// Whatever else the drafting run creates is a draft too.
	var extra AutopilotResponse
	testutil.Call(t, testHandler.CreateAutopilot, asRunAgent(newRequest("POST", "/api/autopilots?workspace_id="+testWorkspaceID, map[string]any{
		"title": "Une autre", "assignee_id": agentID, "execution_mode": "run_only",
	}), run)).Want(http.StatusCreated).JSON(&extra)
	forgetAutomation(t, extra.ID)
	if extra.Status != "paused" || extra.PauseReason == nil || *extra.PauseReason != "draft" {
		t.Fatalf("created while drafting = %+v", extra)
	}

	var accepted AutopilotResponse
	patch(map[string]any{"status": "active"}).Want(http.StatusOK).JSON(&accepted)
	if accepted.Status != "active" || accepted.PauseReason != nil {
		t.Fatalf("accepted = %+v", accepted)
	}
}
