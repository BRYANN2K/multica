package handler

import (
	"context"
	"fmt"
	"net/http"
	"testing"

	"github.com/multica-ai/multica/server/internal/issueworkflow"
	"github.com/multica-ai/multica/server/internal/service"
	"github.com/multica-ai/multica/server/internal/testutil"
	"github.com/multica-ai/multica/server/internal/util"
)

type pipelineResult struct {
	PipelineWorkflowID *string                 `json:"pipeline_workflow_id"`
	Studios            []projectStudioResponse `json:"studios"`
}

func setPipeline(t *testing.T, projectID string, workflowID any, as ...func(*http.Request) *http.Request) *testutil.Response {
	t.Helper()
	req := workflowRequest("PUT", "/api/projects/"+projectID+"/pipeline", map[string]any{"pipeline_workflow_id": workflowID})
	for _, f := range as {
		req = f(req)
	}
	return testutil.Call(t, testHandler.SetProjectPipeline, withURLParam(req, "id", projectID))
}

func getPipeline(t *testing.T, projectID string) pipelineResult {
	t.Helper()
	var out pipelineResult
	req := withURLParam(workflowRequest("GET", "/api/projects/"+projectID+"/pipeline", nil), "id", projectID)
	testutil.Call(t, testHandler.GetProjectPipeline, req).Want(http.StatusOK).JSON(&out)
	return out
}

// createTestPipeline creates a pipeline with one new status per child, each
// step naming that child workflow.
func createTestPipeline(t *testing.T, children ...IssueWorkflowResponse) IssueWorkflowResponse {
	t.Helper()
	suffix := workflowTestSuffix()
	steps := statusSteps("backlog")
	for i, child := range children {
		steps = append(steps, map[string]any{
			"new_status": map[string]any{
				"name":     fmt.Sprintf("Studio %d %s", i, suffix[len(suffix)-9:]),
				"category": "started", "color": "#123456",
			},
			"child_workflow_id": child.ID,
		})
	}
	// Registered first, so it runs after the workflow is gone.
	var keys []string
	t.Cleanup(func() {
		testPool.Exec(context.Background(), `DELETE FROM issue_status WHERE workspace_id = $1 AND key = ANY($2)`, testWorkspaceID, keys)
	})
	pipeline := createTestWorkflowSteps(t, "Pipeline "+suffix, steps)
	t.Cleanup(func() {
		testPool.Exec(context.Background(), `UPDATE project SET pipeline_workflow_id = NULL WHERE pipeline_workflow_id = $1`, pipeline.ID)
	})
	for _, s := range pipeline.Steps {
		if s.ChildWorkflowID != "" {
			keys = append(keys, s.StatusKey)
		}
	}
	return pipeline
}

func testStudios(t *testing.T, n int) []IssueWorkflowResponse {
	t.Helper()
	out := make([]IssueWorkflowResponse, n)
	for i := range out {
		out[i] = createTestWorkflow(t, fmt.Sprintf("Studio wf %d %s", i, workflowTestSuffix()), "in_progress")
	}
	return out
}

func pipelineIssueRows(t *testing.T, projectID string) string {
	t.Helper()
	var rows string
	dbfx.QueryRow(t, `SELECT COALESCE(jsonb_agg(to_jsonb(i) ORDER BY i.id), '[]')::text
		|| (SELECT COUNT(*) FROM agent_task_queue q JOIN issue x ON x.id = q.issue_id WHERE x.project_id = $1)::text
		FROM issue i WHERE i.project_id = $1`, projectID).Scan(&rows)
	return rows
}

func TestProjectPipelineStudios(t *testing.T) {
	seedTestCatalog(t)
	for _, n := range []int{0, 3, 4, 8} {
		t.Run(fmt.Sprint(n), func(t *testing.T) {
			projectID := createWorkflowTestProject(t, fmt.Sprintf("Pipeline %d", n))
			if n == 0 {
				got := getPipeline(t, projectID)
				if got.PipelineWorkflowID != nil || got.Studios == nil || len(got.Studios) != 0 {
					t.Fatalf("no pipeline = %+v", got)
				}
				return
			}
			children := testStudios(t, n)
			pipeline := createTestPipeline(t, children...)
			var project ProjectResponse
			setPipeline(t, projectID, pipeline.ID).Want(http.StatusOK).JSON(&project)
			if project.PipelineWorkflowID == nil || *project.PipelineWorkflowID != pipeline.ID || project.WorkflowID != nil {
				t.Fatalf("project = %+v", project)
			}
			got := getPipeline(t, projectID)
			if len(got.Studios) != n {
				t.Fatalf("studios = %+v, want %d", got.Studios, n)
			}
			for i, s := range got.Studios {
				if s.WorkflowID != children[i].ID || s.WorkflowName != children[i].Name || s.Color != "#123456" ||
					s.Name == "" || s.StepKey == "" || s.Total != 0 || len(s.ByState) != len(taskStates) {
					t.Errorf("studio %d = %+v, want %s", i, s, children[i].Name)
				}
			}
			// A child that no longer exists is left out, the order kept.
			dbfx.Exec(t, `DELETE FROM issue_workflow WHERE id = $1`, children[1].ID)
			got = getPipeline(t, projectID)
			if len(got.Studios) != n-1 || got.Studios[0].WorkflowID != children[0].ID || got.Studios[1].WorkflowID != children[2].ID {
				t.Errorf("after losing a child = %+v", got.Studios)
			}
		})
	}
}

func TestProjectPipelineSetAndClear(t *testing.T) {
	seedTestCatalog(t)
	studios := testStudios(t, 1)
	pipeline := createTestPipeline(t, studios...)
	projectID := createWorkflowTestProject(t, "Pipeline permissions")
	createFactoryIssueForTest(t, projectID, "untouched", "in_progress", nil)
	before := pipelineIssueRows(t, projectID)

	leadID, asLead := addWorkflowTestMember(t, "pipeline-lead")
	_, asOther := addWorkflowTestMember(t, "pipeline-other")
	setPipeline(t, projectID, pipeline.ID, asOther).Want(http.StatusForbidden)
	dbfx.Exec(t, `UPDATE project SET lead_type = 'member', lead_id = $1 WHERE id = $2`, leadID, projectID)
	setPipeline(t, projectID, pipeline.ID, asLead).Want(http.StatusOK)

	setPipeline(t, projectID, "00000000-0000-0000-0000-000000000001").Want(http.StatusBadRequest)
	setPipeline(t, projectID, "nope").Want(http.StatusBadRequest)
	setPipeline(t, projectID, studios[0].ID).Want(http.StatusBadRequest)
	missing := withURLParam(workflowRequest("PUT", "/api/projects/"+projectID+"/pipeline", map[string]any{}), "id", projectID)
	testutil.Call(t, testHandler.SetProjectPipeline, missing).Want(http.StatusBadRequest)
	if got := getPipeline(t, projectID); got.PipelineWorkflowID == nil || *got.PipelineWorkflowID != pipeline.ID {
		t.Fatalf("a refused write changed the pipeline: %+v", got)
	}

	// A workflow used as a pipeline cannot be deleted.
	remove := withURLParam(workflowRequest("DELETE", "/api/issue-workflows/"+pipeline.ID, nil), "id", pipeline.ID)
	resp := testutil.Call(t, testHandler.DeleteIssueWorkflow, remove).Want(http.StatusConflict)
	var refused struct {
		Code string `json:"code"`
	}
	resp.JSON(&refused)
	if refused.Code != "workflow_in_use" {
		t.Errorf("delete code = %q", refused.Code)
	}

	var cleared ProjectResponse
	setPipeline(t, projectID, nil, asLead).Want(http.StatusOK).JSON(&cleared)
	if cleared.PipelineWorkflowID != nil {
		t.Fatalf("cleared = %+v", cleared)
	}
	if after := pipelineIssueRows(t, projectID); after != before {
		t.Errorf("issue rows changed:\n%s\n%s", before, after)
	}

	// A private project is hidden from a non-member.
	dbfx.Exec(t, `UPDATE project SET visibility = 'private' WHERE id = $1`, projectID)
	_, asOutsider := addWorkflowTestMember(t, "pipeline-outsider")
	req := asOutsider(withURLParam(workflowRequest("GET", "/api/projects/"+projectID+"/pipeline", nil), "id", projectID))
	testutil.Call(t, testHandler.GetProjectPipeline, req).Want(http.StatusNotFound)
	setPipeline(t, projectID, pipeline.ID, asOutsider).Want(http.StatusNotFound)
}

func TestProjectPipelineCountsMatchFactoryLive(t *testing.T) {
	seedTestCatalog(t)
	studios := testStudios(t, 2)
	pipeline := createTestPipeline(t, studios...)
	projectID := createWorkflowTestProject(t, "Pipeline counts")
	otherID := createWorkflowTestProject(t, "Pipeline counts elsewhere")
	setProjectWorkflow(t, projectID, map[string]any{"workflow_id": studios[0].ID}).Want(http.StatusOK)
	setProjectWorkflow(t, otherID, map[string]any{"workflow_id": studios[0].ID}).Want(http.StatusOK)
	setPipeline(t, projectID, pipeline.ID).Want(http.StatusOK)
	setPipeline(t, otherID, pipeline.ID).Want(http.StatusOK)

	own := map[string]any{"workflow_id": studios[1].ID}
	failed := createFactoryIssueForTest(t, projectID, "count failed", "in_progress", nil)
	queued := createFactoryIssueForTest(t, projectID, "count queued", "in_progress", own)
	createFactoryIssueForTest(t, projectID, "count inherited", "todo", nil)
	createFactoryIssueForTest(t, projectID, "count own", "todo", own)
	createFactoryIssueForTest(t, projectID, "count ended", "done", nil)
	createFactoryIssueForTest(t, otherID, "count elsewhere", "todo", nil)
	createFactoryIssueForTest(t, otherID, "count elsewhere own", "todo", own)
	agentID := createHandlerTestAgent(t, "pipeline-count-agent", nil)
	runtimeID := handlerTestRuntimeID(t)
	dbfx.Task(t, agentID, testutil.Cols{"issue_id": failed, "runtime_id": runtimeID, "status": "failed", "completed_at": testutil.Raw("now()")})
	dbfx.Task(t, agentID, testutil.Cols{"issue_id": queued, "runtime_id": runtimeID})

	got := getPipeline(t, projectID)
	if len(got.Studios) != 2 {
		t.Fatalf("studios = %+v", got.Studios)
	}
	for i, studio := range got.Studios {
		var live struct {
			Steps []factoryStepLiveResponse `json:"steps"`
		}
		req := newRequest("GET", "/api/issue-workflows/"+studio.WorkflowID+"/live?workspace_id="+testWorkspaceID+"&project_id="+projectID, nil)
		testutil.Call(t, testHandler.GetFactoryLive, withURLParam(req, "id", studio.WorkflowID)).Want(http.StatusOK).JSON(&live)
		total, byState := 0, emptyByState()
		for _, step := range live.Steps {
			total += step.Total
			for state, n := range step.ByState {
				byState[state] += n
			}
		}
		if studio.Open != 2 || studio.Total != total || fmt.Sprint(studio.ByState) != fmt.Sprint(byState) {
			t.Errorf("studio %d = %d %v, live = %d %v", i, studio.Total, studio.ByState, total, byState)
		}
	}
	if got.Studios[0].ByState["failed"] != 1 || got.Studios[1].ByState["queued"] != 1 {
		t.Errorf("states = %v %v", got.Studios[0].ByState, got.Studios[1].ByState)
	}
}

func TestCreateIssueInStudio(t *testing.T) {
	seedTestCatalog(t)
	// The first studio lists in_review, the second does not.
	first := createTestWorkflow(t, "Studio first "+workflowTestSuffix(), "in_progress", "in_review")
	second := createTestWorkflow(t, "Studio second "+workflowTestSuffix(), "in_progress")
	foreign := createTestWorkflow(t, "Studio foreign "+workflowTestSuffix(), "in_progress")
	pipeline := createTestPipeline(t, first, second)
	base := createTestWorkflowSteps(t, "Studio project "+workflowTestSuffix(), []map[string]any{
		{"status_key": "in_progress", "child_workflow_id": first.ID},
		{"status_key": "in_review"},
	})
	projectID := createWorkflowTestProject(t, "Pipeline create")
	setProjectWorkflow(t, projectID, map[string]any{"workflow_id": base.ID}).Want(http.StatusOK)
	setPipeline(t, projectID, pipeline.ID).Want(http.StatusOK)
	agentID := createHandlerTestAgent(t, "pipeline-create-agent", nil)
	setWorkflowHandoff(t, second.ID, "todo", handToAgent(agentID, "Start here")).Want(http.StatusOK)

	override := func(issueID string) string {
		var got string
		dbfx.QueryRow(t, `SELECT COALESCE(workflow_id::text, '') FROM issue WHERE id = $1`, issueID).Scan(&got)
		return got
	}
	refused := func(body map[string]any) {
		t.Helper()
		req := newRequest("POST", "/api/issues?workspace_id="+testWorkspaceID, body)
		testutil.Call(t, testHandler.CreateIssue, req).Want(http.StatusBadRequest)
	}

	// Initial status and its handoff follow the studio.
	studio := createFactoryIssueForTest(t, projectID, "in studio", "", map[string]any{"workflow_id": second.ID})
	var status, assignee string
	dbfx.QueryRow(t, `SELECT status, COALESCE(assignee_id::text, '') FROM issue WHERE id = $1`, studio).Scan(&status, &assignee)
	if override(studio) != second.ID || status != "todo" || assignee != agentID {
		t.Errorf("studio issue = %s %s %s", override(studio), status, assignee)
	}
	// So does status validation.
	refused(map[string]any{"title": "bad status", "project_id": projectID, "workflow_id": second.ID, "status": "in_review"})
	refused(map[string]any{"title": "foreign", "project_id": projectID, "workflow_id": foreign.ID})
	refused(map[string]any{"title": "no project", "workflow_id": second.ID})

	plain := createFactoryIssueForTest(t, projectID, "project workflow", "todo", map[string]any{"workflow_id": base.ID})
	if got := override(plain); got != "" {
		t.Errorf("project workflow stored as override %s", got)
	}

	// Explicit beats the parent's step.
	parent := createFactoryIssueForTest(t, projectID, "parent", "in_progress", nil)
	for name, want := range map[string]struct{ chosen, stored string }{
		"derived":  {"", first.ID},
		"studio":   {second.ID, second.ID},
		"projects": {base.ID, ""},
	} {
		extra := map[string]any{"parent_issue_id": parent}
		if want.chosen != "" {
			extra["workflow_id"] = want.chosen
		}
		child := createFactoryIssueForTest(t, projectID, "child "+name, "todo", extra)
		if got := override(child); got != want.stored {
			t.Errorf("child %s: workflow = %q, want %q", name, got, want.stored)
		}
	}

	// The service, used by the other creators, applies the same rule.
	create := func(workflowID string) (service.IssueCreateResult, error) {
		return testHandler.IssueService.Create(context.Background(), service.IssueCreateParams{
			WorkspaceID: parseUUID(testWorkspaceID), Title: "service " + workflowID, Status: "in_review", Priority: "none",
			CreatorType: "member", CreatorID: parseUUID(testUserID), ProjectID: parseUUID(projectID),
			ParentIssueID: parseUUID(parent), WorkflowID: parseUUID(workflowID),
		}, service.IssueCreateOpts{})
	}
	made, err := create(second.ID)
	if err != nil {
		t.Fatalf("service create: %v", err)
	}
	// in_review is not in the chosen studio, though the parent's has it.
	if got := override(util.UUIDToString(made.Issue.ID)); got != second.ID || made.Issue.Status != issueworkflow.StartStatus {
		t.Errorf("service issue = %s %s", got, made.Issue.Status)
	}
	if _, err := create(foreign.ID); err == nil || err.Error() != issueworkflow.ErrWorkflowNotAllowed.Error() {
		t.Errorf("service foreign workflow err = %v", err)
	}

	// Moving to another project still drops the override.
	otherID := createWorkflowTestProject(t, "Pipeline create elsewhere")
	updateIssueForTest(t, studio, map[string]any{"project_id": otherID}).Want(http.StatusOK)
	if got := override(studio); got != "" {
		t.Errorf("override after move = %s", got)
	}
}
