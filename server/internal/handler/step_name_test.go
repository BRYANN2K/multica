package handler

import (
	"net/http"
	"strings"
	"testing"

	"github.com/multica-ai/multica/server/internal/testutil"
)

func TestStepNameIsUsedInsideItsWorkflow(t *testing.T) {
	fx := newPersonFixture(t)
	status := factoryStepByKey(t, fx.flow, fx.look)
	if status.Name != "" || status.Icon != "" {
		t.Fatalf("a step has no name of its own until one is given: %+v", status)
	}
	fx.edit(t, map[string]any{}, fx.look, map[string]any{"name": "Spiegelprobe", "icon": "eye"})

	// What an agent is refused, and told.
	issueID := fx.task(t, fx.work, nil)
	var refusal struct {
		Error    string
		StepName string `json:"step_name"`
	}
	fx.agentMoves(t, issueID, map[string]any{"status": fx.ship}).Want(http.StatusConflict).JSON(&refusal)
	if refusal.StepName != "Spiegelprobe" || !strings.Contains(refusal.Error, "Spiegelprobe") || !strings.Contains(refusal.Error, fx.look) {
		t.Errorf("refusal = %+v", refusal)
	}
	var preview struct{ Brief string }
	testutil.Call(t, testHandler.PreviewIssueWorkflowBrief, withURLParam(workflowRequest("POST", "/api/issue-workflows/"+fx.flow.ID+"/brief",
		map[string]any{"status_key": fx.look, "handler": map[string]any{"type": "agent", "id": fx.agentID}, "instructions": "Look."}), "id", fx.flow.ID)).
		Want(http.StatusOK).JSON(&preview)
	if !strings.Contains(preview.Brief, `the "Spiegelprobe" step`) {
		t.Errorf("brief = %s", preview.Brief)
	}

	issue, err := testHandler.Queries.GetIssue(t.Context(), parseUUID(issueID))
	if err != nil {
		t.Fatal(err)
	}
	notice := map[string]any{"step": fx.work, "target": fx.look}
	testHandler.nameNoticeSteps(t.Context(), issue, notice)
	if notice["target_own_name"] != "Spiegelprobe" || notice["step_own_name"] != nil {
		t.Errorf("notice = %v", notice)
	}

	// A client that knows neither field saves whole steps without them, and a
	// draft that does not name them publishes the same.
	bare := statusSteps("backlog", "todo", fx.work, fx.look, fx.ship, "blocked")
	var saved IssueWorkflowResponse
	testutil.Call(t, testHandler.UpdateIssueWorkflow, withURLParam(workflowRequest("PATCH", "/api/issue-workflows/"+fx.flow.ID, map[string]any{"steps": bare}), "id", fx.flow.ID)).
		Want(http.StatusOK).JSON(&saved)
	if got := factoryStepByKey(t, saved, fx.look); got.Name != "Spiegelprobe" || got.Icon != "eye" {
		t.Errorf("an older client lost the name: %+v", got)
	}
	doc := FactoryDraftDocument{Name: saved.Name, Steps: draftStepsForTest(saved.Steps), BaseVersion: saved.Version}
	at := func(method, suffix string, body any) *http.Request {
		return withURLParam(workflowRequest(method, "/api/issue-workflows/"+fx.flow.ID+suffix, body), "id", fx.flow.ID)
	}
	for i := range doc.Steps {
		doc.Steps[i].StepFactory.Name, doc.Steps[i].StepFactory.Icon = "", ""
	}
	testutil.Call(t, testHandler.SaveIssueWorkflowDraft, at("PUT", "/draft", doc)).Want(http.StatusOK)
	testutil.Call(t, testHandler.PublishIssueWorkflowDraft, at("POST", "/draft/publish", map[string]any{})).Want(http.StatusOK).JSON(&saved)
	if got := factoryStepByKey(t, saved, fx.look); got.Name != "Spiegelprobe" {
		t.Errorf("a draft without the name cleared it: %+v", got)
	}
}

func TestPipelineSaysItsOwnNameForAStudio(t *testing.T) {
	seedTestCatalog(t)
	studio := testStudios(t, 1)[0]
	projectID := createWorkflowTestProject(t, "Pipeline names "+uniqueSuffix(t))
	pipeline := createTestPipeline(t, studio)
	setPipeline(t, projectID, pipeline.ID).Want(http.StatusOK)
	read := func() projectStudioResponse {
		t.Helper()
		var out struct{ Studios []projectStudioResponse }
		testutil.Call(t, testHandler.GetProjectPipeline, withURLParam(workflowRequest("GET", "/api/projects/"+projectID+"/pipeline", nil), "id", projectID)).
			Want(http.StatusOK).JSON(&out)
		return out.Studios[0]
	}
	before := read()
	if before.OwnName != "" || before.Name == "" {
		t.Fatalf("studio = %+v", before)
	}
	steps := make([]map[string]any, 0, len(pipeline.Steps))
	for _, s := range pipeline.Steps {
		step := map[string]any{"status_key": s.StatusKey}
		if s.StatusKey == before.StepKey {
			step["name"], step["icon"] = "Atelier", "hammer"
		}
		steps = append(steps, step)
	}
	testutil.Call(t, testHandler.UpdateIssueWorkflow, withURLParam(workflowRequest("PATCH", "/api/issue-workflows/"+pipeline.ID, map[string]any{"steps": steps}), "id", pipeline.ID)).Want(http.StatusOK)
	if got := read(); got.OwnName != "Atelier" || got.Name != "Atelier" || got.OwnIcon != "hammer" || got.Icon != "hammer" {
		t.Errorf("studio = %+v", got)
	}
}

func TestStartCarriesTheModelOfItsFirstRun(t *testing.T) {
	if testHandler == nil {
		t.Skip("handler test fixture not initialized (no DB?)")
	}
	_, projectID := startingWorkflowForTest(t, "Start: model")
	start := func(step string, setting map[string]any, want int) IssueResponse {
		return createStarted(t, map[string]any{"auto_title": true, "allow_duplicate": true, "project_id": projectID, "description": "Juste écrire",
			"start": map[string]any{"key": "", "model_settings": map[string]any{step: setting}}}, want)
	}
	issue := start("todo", map[string]any{"provider": "claude", "model": "some-model"}, http.StatusCreated)
	var out issueModelSettingsResponse
	testutil.Call(t, testHandler.GetIssueModelSetting, factoryIssueRequest("GET", issue.ID, "/model-setting", nil)).Want(http.StatusOK).JSON(&out)
	if out.Settings["todo"].Model != "some-model" {
		t.Errorf("settings = %+v", out.Settings)
	}
	start("nowhere", map[string]any{"provider": "claude", "model": "some-model"}, http.StatusBadRequest)
	start("todo", map[string]any{"provider": "claude", "model": "some-model", "thinking_level": "not a level"}, http.StatusBadRequest)
}
