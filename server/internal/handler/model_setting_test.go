package handler

// A model set on a task, on a step in a lane and on a step (migration 1113),
// resolved at claim. The workspace here names its statuses, lanes and agents in
// other languages, with one, two and seven lanes.

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/multica-ai/multica/server/internal/modelsetting"
	"github.com/multica-ai/multica/server/internal/testutil"
	"github.com/multica-ai/multica/server/pkg/protocol"
)

type modelWorld struct {
	t                                 *testing.T
	workflowID, projectID             string
	write, check                      string // status keys
	writer, checker                   string // agents
	runtimeID, otherRuntimeID, daemon string
	lanes                             []string
}

func modelRow(provider, model, level string) map[string]any {
	return map[string]any{"provider": provider, "model": model, "thinking_level": level}
}

func modelChoice(model, end string, backups ...map[string]any) map[string]any {
	return map[string]any{"provider": "claude", "model": model, "thinking_level": "", "fallbacks": backups, "on_exhausted": end}
}

func newModelWorld(t *testing.T, laneCount int) *modelWorld {
	t.Helper()
	if testHandler == nil {
		t.Skip("handler test fixture not initialized (no DB?)")
	}
	suffix := workflowTestSuffix()
	m := &modelWorld{t: t, daemon: "machine-" + suffix}
	m.runtimeID = dbfx.Runtime(t, "Ordinateur "+suffix, testutil.Cols{"provider": "claude", "daemon_id": m.daemon})
	m.otherRuntimeID = dbfx.Runtime(t, "Второй "+suffix, testutil.Cols{"provider": "codex", "daemon_id": m.daemon})
	m.writer = m.agent("Rédactrice " + suffix)
	m.checker = m.agent("검토자 " + suffix)
	lanes := make([]map[string]any, laneCount)
	for i := range lanes {
		key := fmt.Sprintf("voie-%d", i+1)
		m.lanes = append(m.lanes, key)
		lanes[i] = map[string]any{"key": key, "name": fmt.Sprintf("Дорожка %d", i+1)}
	}
	var created IssueWorkflowResponse
	testutil.Call(t, testHandler.CreateIssueWorkflow, workflowRequest("POST", "/api/issue-workflows", map[string]any{
		"name": "Atelier " + suffix,
		"steps": []map[string]any{
			{"status_key": "backlog"},
			{"new_status": map[string]any{"name": "確認 " + suffix, "category": "started"}, "handler": map[string]any{"type": "agent", "id": m.checker}, "code_role": "check"},
			{"new_status": map[string]any{"name": "Écriture " + suffix, "category": "started"}, "handler": map[string]any{"type": "agent", "id": m.writer}, "code_role": "write"},
			{"status_key": "blocked"},
		},
		"lanes":            lanes,
		"default_lane_key": m.lanes[0],
	})).Want(http.StatusCreated).JSON(&created)
	m.workflowID = created.ID
	for _, s := range created.Steps {
		switch s.CodeRole {
		case "write":
			m.write = s.StatusKey
		case "check":
			m.check = s.StatusKey
		}
	}
	if m.write == "" || m.check == "" {
		t.Fatalf("steps = %+v", created.Steps)
	}
	m.projectID = createWorkflowTestProject(t, "Projet "+suffix)
	t.Cleanup(func() {
		ctx := context.Background()
		testPool.Exec(ctx, `UPDATE project SET workflow_id = NULL WHERE workflow_id = $1`, m.workflowID)
		testPool.Exec(ctx, `DELETE FROM issue_workflow WHERE id = $1`, m.workflowID)
		testPool.Exec(ctx, `DELETE FROM issue_status WHERE workspace_id = $1 AND key = ANY($2)`, testWorkspaceID, []string{m.write, m.check})
	})
	setProjectWorkflow(t, m.projectID, map[string]any{"workflow_id": m.workflowID}).Want(http.StatusOK)
	return m
}

// agent has its own model and one backup, as the settings page writes them.
func (m *modelWorld) agent(name string) string {
	m.t.Helper()
	id := createHandlerTestAgent(m.t, name, []byte("null"))
	dbfx.Exec(m.t, `UPDATE agent SET runtime_id = $1, model = 'own-model', thinking_level = 'low', max_concurrent_tasks = 6,
		runtime_config = '{"fallbacks":[{"provider":"codex","model":"own-backup"}]}'::jsonb WHERE id = $2`, m.runtimeID, id)
	m.t.Cleanup(func() {
		testPool.Exec(context.Background(), `DELETE FROM task_usage WHERE task_id IN (SELECT id FROM agent_task_queue WHERE agent_id = $1)`, id)
		testPool.Exec(context.Background(), `DELETE FROM run_file_change WHERE task_id IN (SELECT id FROM agent_task_queue WHERE agent_id = $1)`, id)
		testPool.Exec(context.Background(), `DELETE FROM agent_task_queue WHERE agent_id = $1`, id)
	})
	return id
}

// issue creates a task on a step and returns it with the run the step queued.
func (m *modelWorld) issue(status, agentID string, extra map[string]any) (issueID, taskID string) {
	m.t.Helper()
	body := map[string]any{"assignee_type": "agent", "assignee_id": agentID}
	for k, v := range extra {
		body[k] = v
	}
	issueID = createFactoryIssueForTest(m.t, m.projectID, "tâche "+workflowTestSuffix(), status, body)
	m.t.Cleanup(func() {
		testPool.Exec(context.Background(), `DELETE FROM inbox_item WHERE issue_id = $1`, issueID)
		testPool.Exec(context.Background(), `DELETE FROM agent_task_queue WHERE issue_id = $1`, issueID)
	})
	ids := m.runs(issueID, "queued")
	if len(ids) != 1 {
		m.t.Fatalf("queued runs = %v, want one", ids)
	}
	return issueID, ids[0]
}

func (m *modelWorld) runs(issueID, status string) []string {
	m.t.Helper()
	rows, err := testPool.Query(m.t.Context(), `SELECT id::text FROM agent_task_queue WHERE issue_id = $1 AND status = $2`, issueID, status)
	if err != nil {
		m.t.Fatal(err)
	}
	defer rows.Close()
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			m.t.Fatal(err)
		}
		ids = append(ids, id)
	}
	return ids
}

// patch saves the workflow with the given fields added to the named steps, as
// the Models table does.
func (m *modelWorld) patch(fields map[string]map[string]any, top map[string]any) IssueWorkflowResponse {
	m.t.Helper()
	var current IssueWorkflowResponse
	get := withURLParam(workflowRequest("GET", "/api/issue-workflows/"+m.workflowID, nil), "id", m.workflowID)
	testutil.Call(m.t, testHandler.GetIssueWorkflow, get).Want(http.StatusOK).JSON(&current)
	steps := make([]map[string]any, len(current.Steps))
	for i, s := range current.Steps {
		steps[i] = map[string]any{"status_key": s.StatusKey, "handler": s.Handler, "instructions": s.Instructions}
		for k, v := range fields[s.StatusKey] {
			steps[i][k] = v
		}
	}
	body := map[string]any{"steps": steps}
	for k, v := range top {
		body[k] = v
	}
	var out IssueWorkflowResponse
	testutil.Call(m.t, testHandler.UpdateIssueWorkflow, withURLParam(
		workflowRequest("PATCH", "/api/issue-workflows/"+m.workflowID, body), "id", m.workflowID)).Want(http.StatusOK).JSON(&out)
	return out
}

func (m *modelWorld) chooseForTask(issueID string, setting any) *testutil.Response {
	m.t.Helper()
	return testutil.Call(m.t, testHandler.SetIssueModelSetting, factoryIssueRequest("PUT", issueID, "/model-setting", map[string]any{"model_setting": setting}))
}

type modelClaim struct {
	ID                            string        `json:"id"`
	PriorSessionID                string        `json:"prior_session_id"`
	PriorSessionResumeUnavailable bool          `json:"prior_session_resume_unavailable"`
	RunModel                      *TaskRunModel `json:"run_model"`
	Agent                         struct {
		Model         string             `json:"model"`
		ThinkingLevel string             `json:"thinking_level"`
		RunModel      *protocol.RunModel `json:"run_model"`
	} `json:"agent"`
}

func (m *modelWorld) claimWith(capability string) *modelClaim {
	m.t.Helper()
	refreshClaimFixtureHeartbeat(m.t, m.runtimeID)
	req := withURLParam(newOwnerDaemonRequest("POST", "/api/daemon/runtimes/"+m.runtimeID+"/claim", nil), "runtimeId", m.runtimeID)
	req.Header.Set("X-Client-Capabilities", capability)
	var resp struct {
		Task *modelClaim `json:"task"`
	}
	testutil.Call(m.t, testHandler.ClaimTaskByRuntime, req).Want(http.StatusOK).JSON(&resp)
	return resp.Task
}

func (m *modelWorld) claim(taskID string) *modelClaim {
	m.t.Helper()
	got := m.claimWith(protocol.DaemonCapabilityRunModelV1)
	if got == nil || got.ID != taskID {
		m.t.Fatalf("claimed %+v, want %s", got, taskID)
	}
	return got
}

func (m *modelWorld) report(taskID string, report protocol.RunModelReport) bool {
	m.t.Helper()
	var reply protocol.RunModelReply
	req := withURLParam(newOwnerDaemonRequest("POST", "/api/daemon/tasks/"+taskID+"/run-model", report), "taskId", taskID)
	testutil.Call(m.t, testHandler.ReportTaskRunModel, req).Want(http.StatusOK).JSON(&reply)
	return reply.Held
}

func (m *modelWorld) start(taskID string) {
	m.t.Helper()
	req := withURLParam(newOwnerDaemonRequest("POST", "/api/daemon/tasks/"+taskID+"/start", nil), "taskId", taskID)
	testutil.Call(m.t, testHandler.StartTask, req).Want(http.StatusOK)
}

func (m *modelWorld) fail(taskID string) {
	m.t.Helper()
	req := withURLParam(newOwnerDaemonRequest("POST", "/api/daemon/tasks/"+taskID+"/fail", protocol.TaskFailRequest{
		Error: "No model could finish this task.", FailureReason: "agent_error.provider_quota_limit",
	}), "taskId", taskID)
	testutil.Call(m.t, testHandler.FailTask, req).Want(http.StatusOK)
}

type modelRunRow struct {
	status, context string
	fireAt          *time.Time
}

func (m *modelWorld) read(taskID string) (r modelRunRow) {
	m.t.Helper()
	dbfx.QueryRow(m.t, `SELECT status, COALESCE(context::text, ''), fire_at FROM agent_task_queue WHERE id = $1`, taskID).
		Scan(&r.status, &r.context, &r.fireAt)
	return r
}

func (m *modelWorld) held(issueID string) (reason string, notices int) {
	m.t.Helper()
	dbfx.QueryRow(m.t, `SELECT COALESCE((SELECT hold_reason FROM issue_workflow_state WHERE issue_id = $1), ''),
		(SELECT count(*) FROM inbox_item WHERE issue_id = $1 AND details->>'reason' = 'no_model')`, issueID).Scan(&reason, &notices)
	return reason, notices
}

func firstModel(c *modelClaim) string {
	if c.Agent.RunModel == nil || len(c.Agent.RunModel.Rows) == 0 {
		return ""
	}
	return c.Agent.RunModel.Rows[0].Model
}

// Task, step in one lane, step, agent: every combination of the first three
// being set, with one, two and seven lanes.
func TestRunModelClosestLevelWins(t *testing.T) {
	for _, laneCount := range []int{1, 2, 7} {
		t.Run(fmt.Sprintf("%d lanes", laneCount), func(t *testing.T) {
			m := newModelWorld(t, laneCount)
			lane := m.lanes[laneCount-1]
			for mask := range 8 {
				step, lanes := any(map[string]any{}), map[string]any{}
				want, source := "", ""
				if mask&1 != 0 {
					step, want, source = modelChoice("of-step", "wait"), "of-step", modelsetting.SourceStep
				}
				if mask&2 != 0 {
					lanes[lane] = modelChoice("of-lane", "ask")
					want, source = "of-lane", modelsetting.SourceLane
				}
				m.patch(map[string]map[string]any{m.write: {"model_setting": step, "lane_models": lanes}}, nil)
				issueID, taskID := m.issue(m.write, m.writer, map[string]any{})
				testutil.Call(t, testHandler.SetIssueLane, factoryIssueRequest("PUT", issueID, "/lane", map[string]any{"lane_key": lane})).Want(http.StatusOK)
				if mask&4 != 0 {
					m.chooseForTask(issueID, modelChoice("of-task", "agent", modelRow("codex", "spare", ""))).Want(http.StatusOK)
					want, source = "of-task", modelsetting.SourceTask
				}
				got := m.claim(taskID)
				if firstModel(got) != want {
					t.Errorf("mask %03b: first model %q, want %q", mask, firstModel(got), want)
				}
				// The agent's own fields are never rewritten.
				if got.Agent.Model != "own-model" || got.Agent.ThinkingLevel != "low" {
					t.Errorf("mask %03b: agent fields %q %q", mask, got.Agent.Model, got.Agent.ThinkingLevel)
				}
				if want == "" {
					// Nothing set changes nothing.
					if got.RunModel != nil || got.Agent.RunModel != nil || strings.Contains(m.read(taskID).context, "run_model") {
						t.Errorf("mask %03b: a run with nothing set carries a model: %+v", mask, got)
					}
				} else if got.RunModel == nil || got.RunModel.Source != source {
					t.Errorf("mask %03b: source %+v, want %s", mask, got.RunModel, source)
				}
				if source == modelsetting.SourceTask {
					// The task's setting is taken as a whole: its backup, then the
					// agent's own, and nothing of the lane's or the step's.
					models := []string{}
					for _, r := range got.Agent.RunModel.Rows {
						models = append(models, r.Model)
					}
					if !slices.Equal(models, []string{"of-task", "spare", "own-model", "own-backup"}) {
						t.Errorf("mask %03b: rows %v", mask, models)
					}
				}
				dbfx.Exec(t, `UPDATE agent_task_queue SET status = 'completed', completed_at = now() WHERE id = $1`, taskID)
			}
		})
	}
}

// A task's setting is for the step it was made on, and a member asked in a
// comment keeps their own model.
func TestRunModelIsForTheStepAndItsHolder(t *testing.T) {
	m := newModelWorld(t, 2)
	issueID, first := m.issue(m.write, m.writer, nil)
	m.chooseForTask(issueID, modelChoice("of-task", "wait")).Want(http.StatusOK)
	var settings issueModelSettingsResponse
	testutil.Call(t, testHandler.GetIssueModelSetting, factoryIssueRequest("GET", issueID, "/model-setting", nil)).Want(http.StatusOK).JSON(&settings)
	if settings.StatusKey != m.write || settings.Settings[m.write].Model != "of-task" {
		t.Fatalf("settings = %+v", settings)
	}
	dbfx.Exec(t, `UPDATE agent_task_queue SET status = 'cancelled', completed_at = now() WHERE id = $1`, first)

	// Another agent asked about the same step.
	other := dbfx.Task(t, m.checker, testutil.Cols{"runtime_id": m.runtimeID, "issue_id": issueID, "status": "queued", "workflow_step": m.write})
	if got := m.claim(other); got.Agent.RunModel != nil {
		t.Errorf("an agent that does not hold the step took the task's model: %+v", got.Agent.RunModel)
	}
	dbfx.Exec(t, `UPDATE agent_task_queue SET status = 'completed', completed_at = now() WHERE id = $1`, other)

	// The holder, on another step.
	later := dbfx.Task(t, m.writer, testutil.Cols{"runtime_id": m.runtimeID, "issue_id": issueID, "status": "queued", "workflow_step": m.check})
	if got := m.claim(later); got.Agent.RunModel != nil {
		t.Errorf("a setting of another step applied: %+v", got.Agent.RunModel)
	}

	var cleared issueModelSettingsResponse
	m.chooseForTask(issueID, nil).Want(http.StatusOK).JSON(&cleared)
	if len(cleared.Settings) != 0 {
		t.Errorf("cleared settings = %+v", cleared.Settings)
	}
	m.chooseForTask(issueID, map[string]any{"provider": "claude", "on_exhausted": "never"}).Want(http.StatusBadRequest)
	testutil.Call(t, testHandler.SetIssueModelSetting, factoryIssueRequest("PUT", issueID, "/model-setting",
		map[string]any{"model_setting": modelChoice("x", "wait"), "status_key": m.check})).Want(http.StatusConflict)
}

func TestRunModelOldDaemonKeepsTheAgentsModelAndSaysSo(t *testing.T) {
	m := newModelWorld(t, 1)
	m.patch(map[string]map[string]any{m.write: {"model_setting": modelChoice("of-step", "wait")}}, nil)
	_, taskID := m.issue(m.write, m.writer, nil)
	got := m.claimWith("")
	if got == nil || got.ID != taskID || got.Agent.RunModel != nil || got.Agent.Model != "own-model" {
		t.Fatalf("claim = %+v", got)
	}
	if got.RunModel == nil || got.RunModel.Ignored != runModelOldDaemon {
		t.Fatalf("the run does not say why: %+v", got.RunModel)
	}
	if !strings.Contains(m.read(taskID).context, `"ignored": "old_daemon"`) {
		t.Fatalf("context = %s", m.read(taskID).context)
	}
}

func TestRunModelChangeLeavesARunInFlight(t *testing.T) {
	m := newModelWorld(t, 2)
	m.patch(map[string]map[string]any{m.write: {"model_setting": modelChoice("before", "wait")}}, nil)
	issueID, taskID := m.issue(m.write, m.writer, nil)
	m.claim(taskID)
	m.start(taskID)
	m.patch(map[string]map[string]any{m.write: {"model_setting": modelChoice("after", "wait")}}, nil)
	m.chooseForTask(issueID, modelChoice("of-task", "wait")).Want(http.StatusOK)
	if c := m.read(taskID).context; !strings.Contains(c, "before") || strings.Contains(c, "after") || strings.Contains(c, "of-task") {
		t.Fatalf("the running run changed: %s", c)
	}
}

func TestRunModelSurvivesAnOlderClient(t *testing.T) {
	m := newModelWorld(t, 2)
	m.patch(map[string]map[string]any{m.write: {
		"model_setting": modelChoice("of-step", "ask", modelRow("codex", "spare", "high")),
		"lane_models":   map[string]any{m.lanes[1]: modelChoice("of-lane", "agent")},
	}}, map[string]any{"verify_other_model": true})
	assertKept := func(when string, w IssueWorkflowResponse) {
		t.Helper()
		step := factoryStepByKey(t, w, m.write)
		if step.ModelSetting == nil || step.ModelSetting.Model != "of-step" || len(step.ModelSetting.Fallbacks) != 1 ||
			step.LaneModels[m.lanes[1]].Model != "of-lane" || step.CodeRole != "write" || !w.VerifyOtherModel {
			t.Errorf("%s: %+v verify=%v", when, step.StepFactory, w.VerifyOtherModel)
		}
	}
	// A client that predates the fields sends bare steps.
	assertKept("older client's PATCH", m.patch(nil, nil))

	request := func(method, suffix string, body any) *http.Request {
		return withURLParam(workflowRequest(method, "/api/issue-workflows/"+m.workflowID+suffix, body), "id", m.workflowID)
	}
	var saved IssueWorkflowResponse
	testutil.Call(t, testHandler.GetIssueWorkflow, request("GET", "", nil)).Want(http.StatusOK).JSON(&saved)
	old := FactoryDraftDocument{Name: saved.Name, Steps: draftStepsForTest(saved.Steps), Lanes: saved.Lanes, Zones: saved.Zones, BaseVersion: saved.Version}
	for i := range old.Steps {
		old.Steps[i].StepFactory.ModelSetting, old.Steps[i].StepFactory.LaneModels, old.Steps[i].StepFactory.CodeRole = nil, nil, ""
	}
	testutil.Call(t, testHandler.SaveIssueWorkflowDraft, request("PUT", "/draft", old)).Want(http.StatusOK)
	var published IssueWorkflowResponse
	testutil.Call(t, testHandler.PublishIssueWorkflowDraft, request("POST", "/draft/publish", map[string]any{})).Want(http.StatusOK).JSON(&published)
	assertKept("older client's draft", published)

	// A removed lane takes its setting with it; clearing is explicit.
	cleared := m.patch(map[string]map[string]any{m.write: {"model_setting": map[string]any{}}},
		map[string]any{"lanes": []map[string]any{{"key": m.lanes[0], "name": "Seule"}}, "default_lane_key": m.lanes[0]})
	if step := factoryStepByKey(t, cleared, m.write); step.ModelSetting != nil || len(step.LaneModels) != 0 {
		t.Errorf("after clearing: %+v", step.StepFactory)
	}
}

func TestRunModelRights(t *testing.T) {
	m := newModelWorld(t, 1)
	issueID, _ := m.issue(m.write, m.writer, nil)
	suffix := workflowTestSuffix()
	member := dbfx.User(t, "Membre "+suffix, suffix+"@example.com")
	dbfx.Member(t, testWorkspaceID, member, "member")

	// A member may choose for a task they may change, not for its workflow.
	as := func(user string, req *http.Request) *http.Request { req.Header.Set("X-User-ID", user); return req }
	body := map[string]any{"model_setting": modelChoice("of-member", "wait")}
	choose := func(want int) {
		t.Helper()
		testutil.Call(t, testHandler.SetIssueModelSetting, as(member, factoryIssueRequest("PUT", issueID, "/model-setting", body))).Want(want)
	}
	choose(http.StatusOK)
	testutil.Call(t, testHandler.UpdateIssueWorkflow, as(member, withURLParam(
		workflowRequest("PATCH", "/api/issue-workflows/"+m.workflowID, map[string]any{"verify_other_model": true}), "id", m.workflowID))).
		Want(http.StatusForbidden)
	// A task they cannot see cannot be chosen for.
	dbfx.Exec(t, `UPDATE project SET visibility = 'private' WHERE id = $1`, m.projectID)
	choose(http.StatusNotFound)
	testutil.Call(t, testHandler.GetIssueModelSetting, as(member, factoryIssueRequest("GET", issueID, "/model-setting", nil))).
		Want(http.StatusNotFound)
}

// A plan spent before the run starts: the run waits in the queue, once, and
// starts when the plan is back.
func TestRunModelWaitsForThePlanBeforeTheRun(t *testing.T) {
	m := newModelWorld(t, 1)
	m.patch(map[string]map[string]any{m.write: {"model_setting": modelChoice("of-step", "wait")}}, nil)
	issueID, taskID := m.issue(m.write, m.writer, nil)
	m.claim(taskID)
	until := time.Now().Add(time.Hour).UTC().Truncate(time.Second)
	exhausted := protocol.RunModelReport{Exhausted: &protocol.ModelsExhausted{Until: &until, NothingRan: true}}
	if !m.report(taskID, exhausted) {
		t.Fatal("the run was not held")
	}
	row := m.read(taskID)
	if row.status != "queued" || row.fireAt == nil || !row.fireAt.Equal(until) || strings.Contains(row.context, "run_model") {
		t.Fatalf("held run = %+v", row)
	}
	// A second report of the same claim changes nothing.
	if m.report(taskID, exhausted) {
		t.Error("held twice")
	}
	if got := m.claimWith(protocol.DaemonCapabilityRunModelV1); got != nil {
		t.Fatalf("claimed before the plan came back: %+v", got)
	}
	var list []AgentTaskResponse
	testutil.Call(t, testHandler.ListTasksByIssue, factoryIssueRequest("GET", issueID, "/task-runs", nil)).Want(http.StatusOK).JSON(&list)
	if len(list) != 1 || list[0].RunModel == nil || list[0].RunModel.WaitUntil != until.Format(time.RFC3339) {
		t.Fatalf("the run does not say until when: %+v", list)
	}

	// The time comes: one claim, the model resolved again.
	dbfx.Exec(t, `UPDATE agent_task_queue SET fire_at = now() - interval '1 second' WHERE id = $1`, taskID)
	if got := m.claim(taskID); firstModel(got) != "of-step" {
		t.Fatalf("claim = %+v", got)
	}
	if runs := m.runs(issueID, "queued"); len(runs) != 0 {
		t.Fatalf("a second run: %v", runs)
	}

	// Changing the choice releases a waiting run at once.
	if !m.report(taskID, exhausted) {
		t.Fatal("not held again")
	}
	m.chooseForTask(issueID, modelChoice("of-task", "wait")).Want(http.StatusOK)
	if got := m.claim(taskID); firstModel(got) != "of-task" {
		t.Fatalf("claim after the change = %+v", got)
	}
}

// A plan that runs out on the way: the run fails once and one run waits in the
// queue to continue.
func TestRunModelWaitsForThePlanDuringTheRun(t *testing.T) {
	m := newModelWorld(t, 1)
	m.patch(map[string]map[string]any{m.write: {"model_setting": modelChoice("of-step", "wait")}}, nil)
	issueID, taskID := m.issue(m.write, m.writer, nil)
	m.claim(taskID)
	m.start(taskID)
	until := time.Now().Add(2 * time.Hour).UTC().Truncate(time.Second)
	if m.report(taskID, protocol.RunModelReport{Exhausted: &protocol.ModelsExhausted{Until: &until}}) {
		t.Fatal("a started run is not taken back")
	}
	var once sync.WaitGroup
	for range 2 { // A replayed report must not queue a second run.
		once.Go(func() { m.fail(taskID) })
	}
	once.Wait()
	queued := m.runs(issueID, "queued")
	if len(queued) != 1 || len(m.runs(issueID, "deferred")) != 0 {
		t.Fatalf("queued = %v", queued)
	}
	row := m.read(queued[0])
	if row.fireAt == nil || !row.fireAt.Equal(until) || !strings.Contains(row.context, `"count": 1`) || strings.Contains(row.context, "run_model") {
		t.Fatalf("waiting run = %+v", row)
	}
	if reason, _ := m.held(issueID); reason != "" {
		t.Fatalf("held for a person: %s", reason)
	}
	if got := m.claimWith(protocol.DaemonCapabilityRunModelV1); got != nil {
		t.Fatalf("claimed too early: %+v", got)
	}
}

// Asking, and waiting with nothing to wait for, hold the task for a person;
// letting it go starts one run.
func TestRunModelAsksAPerson(t *testing.T) {
	later := time.Now().Add(time.Hour)
	past := time.Now().Add(-time.Hour)
	for name, tc := range map[string]struct {
		end   string
		until *time.Time
		waits int
	}{
		"the setting asks":             {end: "ask", until: &later},
		"no time said":                 {end: "wait"},
		"a time already past":          {end: "wait", until: &past},
		"waited too many times in row": {end: "wait", until: &later, waits: modelsetting.MaxWaits},
	} {
		t.Run(name, func(t *testing.T) {
			m := newModelWorld(t, 1)
			m.patch(map[string]map[string]any{m.write: {"model_setting": modelChoice("of-step", tc.end)}}, nil)
			issueID, taskID := m.issue(m.write, m.writer, nil)
			dbfx.Exec(t, `UPDATE agent_task_queue SET context = jsonb_build_object('model_wait', jsonb_build_object('count', $2::int)) WHERE id = $1`, taskID, tc.waits)
			m.claim(taskID)
			if m.report(taskID, protocol.RunModelReport{Exhausted: &protocol.ModelsExhausted{Until: tc.until, NothingRan: true}}) {
				t.Fatal("held for a plan")
			}
			m.fail(taskID)
			reason, notices := m.held(issueID)
			if reason != HoldReasonNoModel || notices != 1 {
				t.Fatalf("hold %q, %d notices", reason, notices)
			}
			if queued := m.runs(issueID, "queued"); len(queued) != 0 {
				t.Fatalf("a run was queued on its own: %v", queued)
			}
			testutil.Call(t, testHandler.ReleaseIssueWorkflowHold, factoryIssueRequest("POST", issueID, "/workflow-hold/release", nil)).
				Want(http.StatusAccepted)
			if queued := m.runs(issueID, "queued"); len(queued) != 1 {
				t.Fatalf("after release: %v", queued)
			}
			var releasedAt *time.Time
			dbfx.QueryRow(t, `SELECT released_at FROM issue_workflow_state WHERE issue_id = $1`, issueID).Scan(&releasedAt)
			if releasedAt != nil {
				t.Error("letting a model hold go forgave the returns")
			}
		})
	}
}

// Using the agent's own model is the daemon's list, so an exhausted run is a
// plain failure: no hold, no wait.
func TestRunModelUseTheAgentsOwn(t *testing.T) {
	m := newModelWorld(t, 1)
	m.patch(map[string]map[string]any{m.write: {"model_setting": modelChoice("of-step", "agent")}}, nil)
	issueID, taskID := m.issue(m.write, m.writer, nil)
	got := m.claim(taskID)
	if n := len(got.Agent.RunModel.Rows); n != 3 || got.Agent.RunModel.Rows[1].Model != "own-model" {
		t.Fatalf("rows = %+v", got.Agent.RunModel.Rows)
	}
	until := time.Now().Add(time.Hour)
	m.report(taskID, protocol.RunModelReport{Exhausted: &protocol.ModelsExhausted{Until: &until}})
	m.fail(taskID)
	if reason, _ := m.held(issueID); reason != "" || len(m.runs(issueID, "queued")) != 0 {
		t.Fatalf("held %q, queued %v", reason, m.runs(issueID, "queued"))
	}
}

func (m *modelWorld) changedFiles(taskID string) {
	m.t.Helper()
	dbfx.Exec(m.t, `INSERT INTO run_file_change (workspace_id, task_id, collection_id, manifest, bodies)
		VALUES ($1, $2, gen_random_uuid(), '{"files":[{"id":"a"}]}'::jsonb, '{}'::jsonb)`, testWorkspaceID, taskID)
}

// The check is compared with what really ran on the last run that changed
// files, not with what was planned.
func TestRunModelChecksWithAnotherModel(t *testing.T) {
	m := newModelWorld(t, 2)
	m.patch(map[string]map[string]any{
		m.write: {"model_setting": modelChoice("planned", "wait")},
		m.check: {"model_setting": modelChoice("shared", "wait", modelRow("claude", "shared", "high"), modelRow("codex", "different", ""))},
	}, map[string]any{"verify_other_model": true})
	issueID, coded := m.issue(m.write, m.writer, nil)
	m.claim(coded)
	m.start(coded)
	// A backup took over: "shared" wrote the code, not "planned".
	m.report(coded, protocol.RunModelReport{Ran: &protocol.ModelRow{Provider: "claude", Model: "shared"}})
	m.changedFiles(coded)
	dbfx.Exec(t, `UPDATE agent_task_queue SET status = 'completed', completed_at = now() WHERE id = $1`, coded)
	dbfx.Exec(t, `UPDATE issue SET status = $2, assignee_id = $3 WHERE id = $1`, issueID, m.check, m.checker)
	queue := func() string {
		return dbfx.Task(t, m.checker, testutil.Cols{"runtime_id": m.runtimeID, "issue_id": issueID, "status": "queued", "workflow_step": m.check})
	}
	finish := func(id string) {
		dbfx.Exec(t, `UPDATE agent_task_queue SET status = 'completed', completed_at = now() WHERE id = $1`, id)
	}

	check := queue()
	got := m.claim(check)
	if firstModel(got) != "different" || got.RunModel.Check != checkOtherModel || !strings.Contains(got.Agent.RunModel.Notice, "shared") {
		t.Fatalf("check = %+v %+v", got.Agent.RunModel, got.RunModel)
	}
	finish(check)

	// No backup differs: run as set, and say so.
	m.patch(map[string]map[string]any{m.check: {"model_setting": modelChoice("shared", "wait")}}, nil)
	check = queue()
	got = m.claim(check)
	if firstModel(got) != "shared" || got.RunModel.Check != checkSameModel || !strings.Contains(got.Agent.RunModel.Notice, "no model here differs") {
		t.Fatalf("check = %+v %+v", got.Agent.RunModel, got.RunModel)
	}
	finish(check)

	// A backup on a tool the machine does not run cannot be the one that checks.
	dbfx.Exec(t, `UPDATE agent SET runtime_config = '{}'::jsonb WHERE id = $1`, m.checker)
	m.patch(map[string]map[string]any{m.check: {"model_setting": modelChoice("shared", "wait", modelRow("gemini", "elsewhere", ""))}}, nil)
	check = queue()
	if got = m.claim(check); got.RunModel.Check != checkSameModel {
		t.Fatalf("check = %+v", got.RunModel)
	}
	finish(check)

	// With no setting at all, the agent's own list is used; without a report,
	// the run's usage says who wrote.
	m.patch(map[string]map[string]any{m.check: {"model_setting": map[string]any{}}}, nil)
	dbfx.Exec(t, `UPDATE agent SET runtime_config = '{"fallbacks":[{"provider":"codex","model":"own-backup"}]}'::jsonb WHERE id = $1`, m.checker)
	dbfx.Exec(t, `UPDATE agent_task_queue SET context = context - 'run_model' WHERE id = $1`, coded)
	dbfx.Exec(t, `INSERT INTO task_usage (task_id, provider, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens)
		VALUES ($1, 'claude', 'own-model-20260101', 1, 900, 0, 0), ($1, 'claude', 'small', 1, 3, 0, 0)`, coded)
	check = queue()
	if got = m.claim(check); firstModel(got) != "own-backup" {
		t.Fatalf("check = %+v", got.Agent.RunModel)
	}
}

// A run after one with a chosen model does not resume it on a default left empty.
func TestRunModelDoesNotKeepAChosenModelOnResume(t *testing.T) {
	m := newModelWorld(t, 1)
	dbfx.Exec(t, `UPDATE agent SET model = NULL, thinking_level = NULL WHERE id = $1`, m.writer)
	m.patch(map[string]map[string]any{m.write: {"model_setting": modelChoice("chosen", "wait")}}, nil)
	issueID, first := m.issue(m.write, m.writer, nil)
	m.claim(first)
	m.start(first)
	m.report(first, protocol.RunModelReport{Ran: &protocol.ModelRow{Provider: "claude", Model: "chosen"}})
	dbfx.Exec(t, `UPDATE agent_task_queue SET status = 'completed', session_id = 'session-1', completed_at = now() WHERE id = $1`, first)
	m.patch(map[string]map[string]any{m.write: {"model_setting": map[string]any{}}}, nil)
	next := dbfx.Task(t, m.writer, testutil.Cols{"runtime_id": m.runtimeID, "issue_id": issueID, "status": "queued", "workflow_step": m.write})
	got := m.claim(next)
	if got.PriorSessionID != "" || !got.PriorSessionResumeUnavailable {
		t.Fatalf("resumed on the model chosen before: %+v", got)
	}
}

// Two runs claimed at once each take their own task's model.
func TestRunModelTwoRunsAtOnce(t *testing.T) {
	m := newModelWorld(t, 2)
	m.patch(map[string]map[string]any{m.write: {"model_setting": modelChoice("of-step", "wait")}}, nil)
	oneIssue, one := m.issue(m.write, m.writer, nil)
	twoIssue, two := m.issue(m.write, m.writer, nil)
	m.chooseForTask(oneIssue, modelChoice("one", "wait")).Want(http.StatusOK)
	m.chooseForTask(twoIssue, modelChoice("two", "wait")).Want(http.StatusOK)
	var wg sync.WaitGroup
	got := make([]*modelClaim, 2)
	for i := range got {
		wg.Go(func() { got[i] = m.claimWith(protocol.DaemonCapabilityRunModelV1) })
	}
	wg.Wait()
	want := map[string]string{one: "one", two: "two"}
	for _, c := range got {
		if c == nil || firstModel(c) != want[c.ID] {
			t.Fatalf("claim = %+v", c)
		}
		delete(want, c.ID)
		raw, _ := json.Marshal(c.Agent.RunModel)
		if !strings.Contains(m.read(c.ID).context, firstModel(c)) {
			t.Fatalf("not copied onto its run: %s / %s", raw, m.read(c.ID).context)
		}
	}
}

// An automation keeps a model for the runs it makes itself; its run carries it
// as the closest level, and a run already queued keeps what it was made with.
func TestRunModelOfAnAutomation(t *testing.T) {
	m := newModelWorld(t, 1)
	ap := automation(t, m.writer, "", map[string]any{"execution_mode": "run_only"})
	choose := func(setting any, as ...func(*http.Request) *http.Request) *testutil.Response {
		t.Helper()
		req := newRequest("PUT", "/api/autopilots/"+ap+"/model-setting?workspace_id="+testWorkspaceID, map[string]any{"model_setting": setting})
		for _, f := range as {
			req = f(req)
		}
		return testutil.Call(t, testHandler.SetAutopilotModelSetting, withURLParam(req, "id", ap))
	}
	stored := func() *modelsetting.Setting {
		t.Helper()
		var out struct {
			ModelSetting *modelsetting.Setting `json:"model_setting"`
		}
		testutil.Call(t, testHandler.GetAutopilotWatch, withURLParam(
			newRequest("GET", "/api/autopilots/"+ap+"/watch?workspace_id="+testWorkspaceID, nil), "id", ap)).Want(http.StatusOK).JSON(&out)
		return out.ModelSetting
	}
	queue := func() (runID, taskID string) {
		t.Helper()
		var run AutopilotRunResponse
		testutil.Call(t, testHandler.TriggerAutopilot, withURLParam(
			newRequest("POST", "/api/autopilots/"+ap+"/trigger?workspace_id="+testWorkspaceID, nil), "id", ap)).Want(http.StatusOK).JSON(&run)
		if run.TaskID == nil {
			t.Fatalf("run = %+v, want a task", run)
		}
		return run.ID, *run.TaskID
	}

	if got := stored(); got != nil {
		t.Fatalf("setting = %+v, want none", got)
	}
	plainRun, plain := queue()
	if got := m.claim(plain); got.Agent.RunModel != nil {
		t.Fatalf("run model = %+v, want the agent's own", got.Agent.RunModel)
	}
	completeRun(t, takeRun(t, plainRun), "Fait.")

	choose(modelChoice("of-automation", "", modelRow("codex", "spare", ""))).Want(http.StatusOK)
	if got := stored(); got == nil || got.Model != "of-automation" {
		t.Fatalf("setting = %+v, want the chosen one", got)
	}
	_, chosen := queue()
	choose(nil).Want(http.StatusOK)
	got := m.claim(chosen)
	if firstModel(got) != "of-automation" || len(got.Agent.RunModel.Rows) != 2 {
		t.Fatalf("run model = %+v, want the automation's and its backup", got.Agent.RunModel)
	}
	if got := stored(); got != nil {
		t.Fatalf("setting = %+v, want none again", got)
	}

	choose(map[string]any{"provider": "no-such-tool", "model": "x", "on_exhausted": "never"}).Want(http.StatusBadRequest)
	_, asMember := addWorkflowTestMember(t, "model-reader")
	choose(modelChoice("of-a-reader", ""), asMember).Want(http.StatusForbidden)
}
