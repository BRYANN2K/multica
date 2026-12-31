package handler

import (
	"context"
	"fmt"
	"net/http"
	"testing"

	"github.com/multica-ai/multica/server/internal/issueworkflow"
	"github.com/multica-ai/multica/server/internal/testutil"
)

// factoryStepsForTest is a workflow with two lanes: only "feature" goes through
// review, and a task may come back to in_progress once.
func factoryStepsForTest() []map[string]any {
	return []map[string]any{
		{"status_key": "backlog"},
		{"status_key": "in_progress", "zone_key": "build", "max_returns": 1},
		{"status_key": "in_review", "zone_key": "build", "lane_keys": []string{"feature"}, "back_status_key": "in_progress"},
		{"status_key": "blocked"},
	}
}

func createFactoryWorkflowForTest(t *testing.T, name string, steps []map[string]any) (IssueWorkflowResponse, string) {
	t.Helper()
	var created IssueWorkflowResponse
	testutil.Call(t, testHandler.CreateIssueWorkflow, workflowRequest("POST", "/api/issue-workflows", map[string]any{
		"name":             name,
		"steps":            steps,
		"lanes":            []map[string]any{{"key": "bug", "name": "Bug"}, {"key": "feature", "name": "Feature"}},
		"zones":            []map[string]any{{"key": "build", "name": "Build"}},
		"default_lane_key": "feature",
	})).Want(http.StatusCreated).JSON(&created)
	projectID := createWorkflowTestProject(t, name+" project")
	t.Cleanup(func() {
		ctx := context.Background()
		testPool.Exec(ctx, `UPDATE project SET workflow_id = NULL WHERE workflow_id = $1`, created.ID)
		testPool.Exec(ctx, `DELETE FROM issue_workflow WHERE id = $1`, created.ID)
	})
	setProjectWorkflow(t, projectID, map[string]any{"workflow_id": created.ID}).Want(http.StatusOK)
	return created, projectID
}

func createFactoryIssueForTest(t *testing.T, projectID, title, status string, extra map[string]any) string {
	t.Helper()
	body := map[string]any{"title": title, "status": status, "project_id": projectID}
	for k, v := range extra {
		body[k] = v
	}
	var issue IssueResponse
	testutil.Call(t, testHandler.CreateIssue, newRequest("POST", "/api/issues?workspace_id="+testWorkspaceID, body)).
		Want(http.StatusCreated).JSON(&issue)
	t.Cleanup(func() {
		ctx := context.Background()
		testPool.Exec(ctx, `DELETE FROM issue_verdict WHERE issue_id = $1`, issue.ID)
		testPool.Exec(ctx, `DELETE FROM issue_step_passage WHERE issue_id = $1`, issue.ID)
		testPool.Exec(ctx, `DELETE FROM issue_workflow_state WHERE issue_id = $1`, issue.ID)
		testPool.Exec(ctx, testutil.DeleteIssueByID, issue.ID)
	})
	return issue.ID
}

func factoryStepByKey(t *testing.T, workflow IssueWorkflowResponse, key string) IssueWorkflowStepPayload {
	t.Helper()
	for _, s := range workflow.Steps {
		if s.StatusKey == key {
			return s
		}
	}
	t.Fatalf("workflow has no step %q", key)
	return IssueWorkflowStepPayload{}
}

func factoryIssueRequest(method, issueID, suffix string, body any) *http.Request {
	return withURLParam(newRequest(method, "/api/issues/"+issueID+suffix+"?workspace_id="+testWorkspaceID, body), "id", issueID)
}

func TestFactoryFieldsSurviveAnOlderClient(t *testing.T) {
	if testHandler == nil {
		t.Skip("handler test fixture not initialized (no DB?)")
	}
	created, _ := createFactoryWorkflowForTest(t, "Factory: older client", factoryStepsForTest())

	// A client that predates the fields sends a name and bare steps.
	var updated IssueWorkflowResponse
	testutil.Call(t, testHandler.UpdateIssueWorkflow, withURLParam(
		workflowRequest("PATCH", "/api/issue-workflows/"+created.ID, map[string]any{
			"name":  "Factory: older client, renamed",
			"steps": statusSteps("backlog", "in_progress", "in_review", "blocked"),
		}), "id", created.ID)).Want(http.StatusOK).JSON(&updated)

	if len(updated.Lanes) != 2 || len(updated.Zones) != 1 || updated.DefaultLaneKey != "feature" {
		t.Fatalf("workflow fields lost: lanes %v zones %v default %q", updated.Lanes, updated.Zones, updated.DefaultLaneKey)
	}
	review := factoryStepByKey(t, updated, "in_review")
	if review.ZoneKey != "build" || len(review.LaneKeys) != 1 || review.LaneKeys[0] != "feature" {
		t.Errorf("review step fields lost: %+v", review.StepFactory)
	}
	if got := factoryStepByKey(t, updated, "in_progress").MaxReturns; got != 1 {
		t.Errorf("max_returns = %d, want 1", got)
	}
}

func TestSetIssueLaneAndCardFacts(t *testing.T) {
	if testHandler == nil {
		t.Skip("handler test fixture not initialized (no DB?)")
	}
	_, projectID := createFactoryWorkflowForTest(t, "Factory: lanes", factoryStepsForTest())
	issueID := createFactoryIssueForTest(t, projectID, "sort me", "in_progress", nil)

	testutil.Call(t, testHandler.SetIssueLane, factoryIssueRequest("PUT", issueID, "/lane", map[string]any{"lane_key": "nope"})).
		Want(http.StatusBadRequest)
	testutil.Call(t, testHandler.SetIssueLane, factoryIssueRequest("PUT", issueID, "/lane", map[string]any{"lane_key": "bug"})).
		Want(http.StatusOK)
	// Setting the same lane twice is not an error.
	testutil.Call(t, testHandler.SetIssueLane, factoryIssueRequest("PUT", issueID, "/lane", map[string]any{"lane_key": "bug"})).
		Want(http.StatusOK)

	var facts struct {
		Facts []cardFacts `json:"facts"`
	}
	testutil.Call(t, testHandler.GetIssueCardFacts, newRequest("POST", "/api/issues/card-facts?workspace_id="+testWorkspaceID,
		map[string]any{"issue_ids": []string{issueID}})).Want(http.StatusOK).JSON(&facts)
	if len(facts.Facts) != 1 || facts.Facts[0].LaneKey == nil || *facts.Facts[0].LaneKey != "bug" {
		t.Fatalf("facts = %+v, want the bug lane", facts.Facts)
	}

	testutil.Call(t, testHandler.SetIssueLane, factoryIssueRequest("PUT", issueID, "/lane", map[string]any{"lane_key": nil})).
		Want(http.StatusOK)
	var lane *string
	dbfx.QueryRow(t, `SELECT lane_key FROM issue WHERE id = $1`, issueID).Scan(&lane)
	if lane != nil {
		t.Errorf("lane_key = %q, want cleared", *lane)
	}
}

func TestFactoryReturnsLimitHoldsAndReleases(t *testing.T) {
	if testHandler == nil {
		t.Skip("handler test fixture not initialized (no DB?)")
	}
	ctx := context.Background()
	_, projectID := createFactoryWorkflowForTest(t, "Factory: returns", factoryStepsForTest())
	issueID := createFactoryIssueForTest(t, projectID, "back and forth", "in_progress", nil)

	sendBack := func() {
		updateIssueForTest(t, issueID, map[string]any{"status": "in_review"}).Want(http.StatusOK)
		issue, err := testHandler.Queries.GetIssue(ctx, parseUUID(issueID))
		if err != nil {
			t.Fatalf("GetIssue: %v", err)
		}
		if _, moved, err := testHandler.moveByWorkflow(ctx, issue, "in_progress", "workflow_test"); err != nil || !moved {
			t.Fatalf("moveByWorkflow: moved %v, err %v", moved, err)
		}
	}
	holds := func() int {
		return dbfx.Count(t, `SELECT count(*) FROM issue_workflow_state WHERE issue_id = $1 AND hold_reason = $2`,
			issueID, HoldReasonReturnsLimit)
	}

	sendBack()
	if holds() != 0 {
		t.Fatal("the first return is within the limit")
	}
	sendBack()
	if holds() != 1 {
		t.Fatal("the second return must hold the task")
	}
	testutil.Call(t, testHandler.ReleaseIssueWorkflowHold, factoryIssueRequest("POST", issueID, "/workflow-hold/release", nil)).
		Want(http.StatusOK)
	if holds() != 0 {
		t.Fatal("release must end the hold")
	}
	testutil.Call(t, testHandler.ReleaseIssueWorkflowHold, factoryIssueRequest("POST", issueID, "/workflow-hold/release", nil)).
		Want(http.StatusConflict)
}

func TestFactoryGateChecks(t *testing.T) {
	if testHandler == nil {
		t.Skip("handler test fixture not initialized (no DB?)")
	}
	const secret = "factory-gate-secret"
	const installationID int64 = 30265501
	t.Setenv("GITHUB_WEBHOOK_SECRET", secret)
	ctx := context.Background()

	steps := factoryStepsForTest()
	steps[2]["gate"] = issueworkflow.GateChecks
	delete(steps[2], "lane_keys")
	_, projectID := createFactoryWorkflowForTest(t, "Factory: gate", steps)

	for i, tc := range []struct {
		conclusion string
		want       string
	}{
		{"success", "done"},
		{"failure", "in_progress"},
	} {
		install := int64(0)
		if i == 0 {
			install = installationID
		}
		issue := prAutoCompleteTestIssue(t, "gate "+tc.conclusion, install)
		dbfx.Exec(t, `UPDATE issue SET project_id = $2, status = 'in_review' WHERE id = $1`, issue.ID, projectID)
		number := int32(700 + i)
		firePRWebhook(t, secret, installationID, number, issue.Identifier+": change", "", fmt.Sprintf("fix/gate-%d", i), "opened")

		sha := fmt.Sprintf("sha-%d", i)
		var prID string
		dbfx.QueryRow(t, `UPDATE github_pull_request SET head_sha = $3, snapshot_head_sha = $3
			WHERE workspace_id = $1 AND pr_number = $2 RETURNING id`, testWorkspaceID, number, sha).Scan(&prID)
		dbfx.Exec(t, `INSERT INTO github_pull_request_check_run
			(pr_id, head_sha, ordinal, name, status, conclusion, is_status_context)
			VALUES ($1, $2, 0, 'unit tests', 'completed', $3, false)`, prID, sha, tc.conclusion)
		dbfx.Cleanup(t, `DELETE FROM github_pull_request_check_run WHERE pr_id = $1`, prID)

		if err := testHandler.runWorkflowGate(ctx, parseUUID(testWorkspaceID), parseUUID(issue.ID)); err != nil {
			t.Fatalf("runWorkflowGate: %v", err)
		}
		if got := issueStatusForTest(t, issue.ID); got != tc.want {
			t.Errorf("%s: status = %q, want %q", tc.conclusion, got, tc.want)
		}
	}
}

func TestFactoryDraftPublishAndDiscard(t *testing.T) {
	if testHandler == nil {
		t.Skip("handler test fixture not initialized (no DB?)")
	}
	created, _ := createFactoryWorkflowForTest(t, "Factory: draft", factoryStepsForTest())
	draft := func(method, suffix string, body any) *http.Request {
		return withURLParam(workflowRequest(method, "/api/issue-workflows/"+created.ID+suffix, body), "id", created.ID)
	}
	doc := FactoryDraftDocument{
		Name: "Factory: draft, published", Steps: created.Steps,
		Lanes: created.Lanes, Zones: created.Zones, DefaultLaneKey: "bug",
	}

	var saved IssueWorkflowResponse
	testutil.Call(t, testHandler.SaveIssueWorkflowDraft, draft("PUT", "/draft", doc)).Want(http.StatusOK).JSON(&saved)
	if saved.Draft == nil || saved.Name != created.Name || saved.DefaultLaneKey != "feature" {
		t.Fatalf("a draft must not change the workflow: %+v", saved)
	}
	testutil.Call(t, testHandler.PublishIssueWorkflowDraft, draft("POST", "/draft/publish", map[string]any{"dry_run": true})).
		Want(http.StatusOK)
	var published IssueWorkflowResponse
	testutil.Call(t, testHandler.PublishIssueWorkflowDraft, draft("POST", "/draft/publish", map[string]any{})).
		Want(http.StatusOK).JSON(&published)
	if published.Draft != nil || published.Name != doc.Name || published.DefaultLaneKey != "bug" {
		t.Fatalf("published = %+v", published)
	}
	testutil.Call(t, testHandler.PublishIssueWorkflowDraft, draft("POST", "/draft/publish", map[string]any{})).
		Want(http.StatusConflict)

	testutil.Call(t, testHandler.SaveIssueWorkflowDraft, draft("PUT", "/draft", doc)).Want(http.StatusOK)
	var discarded IssueWorkflowResponse
	testutil.Call(t, testHandler.DiscardIssueWorkflowDraft, draft("DELETE", "/draft", nil)).Want(http.StatusOK).JSON(&discarded)
	if discarded.Draft != nil {
		t.Error("discard must drop the draft")
	}
}

func TestFactoryChildWorkflow(t *testing.T) {
	if testHandler == nil {
		t.Skip("handler test fixture not initialized (no DB?)")
	}
	child := createTestWorkflow(t, "Factory: child", "in_progress")
	steps := factoryStepsForTest()
	steps[1]["child_workflow_id"] = child.ID
	parent, projectID := createFactoryWorkflowForTest(t, "Factory: parent", steps)

	parentID := createFactoryIssueForTest(t, projectID, "parent", "in_progress", nil)
	childID := createFactoryIssueForTest(t, projectID, "child", "todo", map[string]any{"parent_issue_id": parentID})
	var got string
	dbfx.QueryRow(t, `SELECT COALESCE(workflow_id::text, '') FROM issue WHERE id = $1`, childID).Scan(&got)
	if got != child.ID {
		t.Errorf("sub-issue workflow = %q, want %q", got, child.ID)
	}

	// The child cannot send its own sub-tasks back to the parent's workflow.
	testutil.Call(t, testHandler.UpdateIssueWorkflow, withURLParam(
		workflowRequest("PATCH", "/api/issue-workflows/"+child.ID, map[string]any{
			"steps": []map[string]any{
				{"status_key": "backlog"},
				{"status_key": "in_progress", "child_workflow_id": parent.ID},
				{"status_key": "blocked"},
			},
		}), "id", child.ID)).Want(http.StatusBadRequest)
}

func TestFactoryLiveTasksAndCounts(t *testing.T) {
	if testHandler == nil {
		t.Skip("handler test fixture not initialized (no DB?)")
	}
	workflow, projectID := createFactoryWorkflowForTest(t, "Factory: live", factoryStepsForTest())
	agentID := createHandlerTestAgent(t, "factory-live-agent", nil)
	failed := createFactoryIssueForTest(t, projectID, "live failed", "in_progress", nil)
	queued := createFactoryIssueForTest(t, projectID, "live queued", "in_progress", nil)
	createFactoryIssueForTest(t, projectID, "live idle", "in_progress", nil)
	runtimeID := handlerTestRuntimeID(t)
	dbfx.Task(t, agentID, testutil.Cols{"issue_id": failed, "runtime_id": runtimeID, "status": "failed", "completed_at": testutil.Raw("now()")})
	dbfx.Task(t, agentID, testutil.Cols{"issue_id": queued, "runtime_id": runtimeID})

	get := func(handler http.HandlerFunc, query string, dest any) {
		req := newRequest("GET", "/api/issue-workflows/"+workflow.ID+"?workspace_id="+testWorkspaceID+query, nil)
		testutil.Call(t, handler, withURLParam(req, "id", workflow.ID)).Want(http.StatusOK).JSON(dest)
	}

	var live struct {
		Steps []factoryStepLiveResponse `json:"steps"`
		Lost  int                       `json:"lost"`
	}
	get(testHandler.GetFactoryLive, "&project_id="+projectID+"&per_step=2", &live)
	found := false
	for _, step := range live.Steps {
		if step.StatusKey != "in_progress" {
			continue
		}
		found = true
		if step.Total != 3 || step.ByState["failed"] != 1 || step.ByState["queued"] != 1 || step.ByState["idle"] != 1 {
			t.Errorf("step = %d %v", step.Total, step.ByState)
		}
		if len(step.Tasks) != 2 || step.Tasks[0].ID != failed {
			t.Errorf("tasks = %+v, want 2 with the failed one first", step.Tasks)
		}
	}
	if !found {
		t.Fatal("no in_progress step")
	}

	var page struct {
		Tasks      []factoryTaskResponse `json:"tasks"`
		Total      int                   `json:"total"`
		NextCursor *string               `json:"next_cursor"`
	}
	get(testHandler.ListFactoryTasks, "&project_id="+projectID+"&limit=2", &page)
	if page.Total != 3 || len(page.Tasks) != 2 || page.NextCursor == nil {
		t.Fatalf("first page = %+v", page)
	}
	first := *page.NextCursor
	page.Tasks, page.NextCursor = nil, nil
	get(testHandler.ListFactoryTasks, "&project_id="+projectID+"&limit=2&cursor="+first, &page)
	if len(page.Tasks) != 1 || page.NextCursor != nil {
		t.Fatalf("second page = %+v", page)
	}
	get(testHandler.ListFactoryTasks, "&project_id="+projectID+"&q=QUEUED", &page)
	if page.Total != 1 || page.Tasks[0].ID != queued {
		t.Errorf("search = %+v", page)
	}

	var summaries struct {
		Workflows []factorySummaryResponse `json:"workflows"`
	}
	testutil.Call(t, testHandler.ListFactorySummaries,
		newRequest("GET", "/api/issue-workflows/live?workspace_id="+testWorkspaceID, nil)).Want(http.StatusOK).JSON(&summaries)
	for _, s := range summaries.Workflows {
		if s.WorkflowID == workflow.ID && (s.Open != 3 || s.Failed != 1) {
			t.Errorf("summary = %+v", s)
		}
	}

	var counts struct {
		OpenTasks int `json:"open_tasks"`
	}
	testutil.Call(t, testHandler.GetWindowCounts,
		newRequest("GET", "/api/window/counts?workspace_id="+testWorkspaceID, nil)).Want(http.StatusOK).JSON(&counts)
	// The workspace is shared by the package, so only the floor is known.
	if counts.OpenTasks < 3 {
		t.Errorf("open_tasks = %d, want at least 3", counts.OpenTasks)
	}
}

func TestIssueVerdictsCountFailuresInARow(t *testing.T) {
	if testHandler == nil {
		t.Skip("handler test fixture not initialized (no DB?)")
	}
	_, projectID := createFactoryWorkflowForTest(t, "Factory: verdicts", factoryStepsForTest())
	issueID := createFactoryIssueForTest(t, projectID, "check me", "in_review", nil)
	set := func(criterion, result string) []issueVerdictResponse {
		var out struct {
			Verdicts []issueVerdictResponse `json:"verdicts"`
		}
		testutil.Call(t, testHandler.SetIssueVerdicts, factoryIssueRequest("PUT", issueID, "/verdicts",
			map[string]any{"verdicts": []map[string]any{{"criterion": criterion, "result": result}}})).
			Want(http.StatusOK).JSON(&out)
		return out.Verdicts
	}

	set("Tests pass", "fail")
	// The same criterion written another way.
	got := set("  tests   PASS ", "fail")
	if len(got) != 1 || got[0].Failures != 2 {
		t.Fatalf("verdicts = %+v, want one with 2 failures", got)
	}
	got = set("Tests pass", "pass")
	if len(got) != 1 || got[0].Failures != 0 {
		t.Fatalf("verdicts = %+v, want the count reset", got)
	}
	if got = set("Docs updated", "unknown"); len(got) != 2 {
		t.Fatalf("verdicts = %+v, want two criteria", got)
	}
	testutil.Call(t, testHandler.SetIssueVerdicts, factoryIssueRequest("PUT", issueID, "/verdicts",
		map[string]any{"verdicts": []map[string]any{{"criterion": "x", "result": "maybe"}}})).Want(http.StatusBadRequest)
}

type prewarmRecorder struct {
	sessionID   string
	idleSeconds int
}

func (p *prewarmRecorder) NotifyPrewarm(_, sessionID string, idleSeconds int) {
	p.sessionID, p.idleSeconds = sessionID, idleSeconds
}

func TestChatSessionPagesAndPrewarm(t *testing.T) {
	if testHandler == nil {
		t.Skip("handler test fixture not initialized (no DB?)")
	}
	agentID := createHandlerTestAgent(t, "factory-chat-agent", nil)
	session := func(title string) string {
		return dbfx.ChatSession(t, agentID, testutil.Cols{"title": title, "explicitly_created_at": testutil.Raw("now()")})
	}
	waiting := session("needle waiting")
	quiet := session("quiet")
	dbfx.Insert(t, "chat_message", testutil.Cols{
		"chat_session_id": waiting, "role": "assistant", "content": "Which one?",
		"quick_actions": testutil.Raw(`'[{"choice": true}]'::jsonb`),
	})

	list := func(query string) ChatSessionPageResponse {
		var page ChatSessionPageResponse
		req := withChatTestWorkspaceCtx(t, newRequest("GET", "/api/chat/sessions?agent_id="+agentID+query, nil))
		testutil.Call(t, testHandler.ListChatSessions, req).Want(http.StatusOK).JSON(&page)
		return page
	}
	page := list("&limit=1")
	if len(page.Sessions) != 1 || page.Sessions[0].ID != waiting || !page.Sessions[0].WaitsForYou || page.NextCursor == nil {
		t.Fatalf("first page = %+v", page)
	}
	page = list("&limit=1&cursor=" + *page.NextCursor)
	if len(page.Sessions) != 1 || page.Sessions[0].ID != quiet || page.Sessions[0].WaitsForYou || page.NextCursor != nil {
		t.Fatalf("second page = %+v", page)
	}
	if page = list("&q=NEEDLE"); len(page.Sessions) != 1 || page.Sessions[0].ID != waiting {
		t.Errorf("search = %+v", page)
	}

	recorder := &prewarmRecorder{}
	previous := testHandler.DaemonPrewarm
	testHandler.DaemonPrewarm = recorder
	t.Cleanup(func() { testHandler.DaemonPrewarm = previous })
	req := withChatTestWorkspaceCtx(t, newRequest("POST", "/api/chat/sessions/"+quiet+"/prewarm", map[string]any{"idle_seconds": 100000}))
	testutil.Call(t, testHandler.PrewarmChatSession, withURLParam(req, "sessionId", quiet)).Want(http.StatusAccepted)
	if recorder.sessionID != quiet || recorder.idleSeconds != prewarmIdleMaxSeconds {
		t.Errorf("prewarm = %+v", recorder)
	}
}
