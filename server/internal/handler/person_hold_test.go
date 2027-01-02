package handler

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"github.com/multica-ai/multica/server/internal/testutil"
)

// wantHeld has an agent make the request, which would loosen step, then checks
// that a person may make the same one.
func (fx *personFixture) wantHeld(t *testing.T, name string, handler http.HandlerFunc, request func() *http.Request, step string) {
	t.Helper()
	var out map[string]any
	testutil.Call(t, handler, fx.by(t, request(), "")).Want(http.StatusConflict).JSON(&out)
	if out["code"] != "loosens_person_step" || out["step"] != step || out["reason"] == "" || !strings.Contains(out["error"].(string), "Only a person") {
		t.Fatalf("%s: %v", name, out)
	}
}

func (fx *personFixture) at(method, id, suffix string, body any) func() *http.Request {
	return func() *http.Request {
		return withURLParam(workflowRequest(method, "/api/issue-workflows/"+id+suffix, body), "id", id)
	}
}

func (fx *personFixture) stepsWith(t *testing.T, step string, change map[string]any) []map[string]any {
	t.Helper()
	raw, err := json.Marshal(fx.flow.Steps)
	if err != nil {
		t.Fatal(err)
	}
	var steps, out []map[string]any
	if err := json.Unmarshal(raw, &steps); err != nil {
		t.Fatal(err)
	}
	for _, s := range steps {
		if s["status_key"] == step {
			if change == nil {
				continue
			}
			for k, v := range change {
				s[k] = v
			}
		}
		out = append(out, s)
	}
	return out
}

func TestPersonHoldKeepsAWorkflow(t *testing.T) {
	fx := newPersonFixture(t)
	fx.lanes(t)
	agent := map[string]any{"type": "agent", "id": fx.agentID}
	for name, steps := range map[string][]map[string]any{
		"without the step": fx.stepsWith(t, fx.look, nil),
		"optional":         fx.stepsWith(t, fx.look, map[string]any{"optional": true}),
		"an agent's":       fx.stepsWith(t, fx.look, map[string]any{"handler": agent}),
		"out of a lane":    fx.stepsWith(t, fx.look, map[string]any{"lane_keys": []string{"gala"}}),
		"jumped over":      fx.stepsWith(t, fx.work, map[string]any{"next_status_key": fx.ship}),
	} {
		for _, dry := range []bool{true, false} {
			fx.wantHeld(t, name, testHandler.UpdateIssueWorkflow, fx.at("PATCH", fx.flow.ID, "", map[string]any{"steps": steps, "dry_run": dry}), fx.look)
		}
	}
	// What loosens nothing stays possible, and the agent's own steps its own.
	var out IssueWorkflowResponse
	testutil.Call(t, testHandler.UpdateIssueWorkflow, fx.by(t, fx.at("PATCH", fx.flow.ID, "", map[string]any{
		"description": "Почта", "steps": fx.stepsWith(t, fx.work, map[string]any{"instructions": "Nähe langsam.", "next_status_key": fx.look}),
	})(), "")).Want(http.StatusOK).JSON(&out)
	fx.flow = out

	// The handoff of one step is another way to write it.
	handoff := func(status string, body map[string]any) func() *http.Request {
		return func() *http.Request {
			return withURLParams(workflowRequest("PUT", "/api/issue-workflows/"+fx.flow.ID+"/handoffs/"+status, body), "id", fx.flow.ID, "status", status)
		}
	}
	fx.wantHeld(t, "handoff", testHandler.SetIssueWorkflowHandoff, handoff(fx.look, map[string]any{"handler": agent}), fx.look)
	fx.wantHeld(t, "handoff that jumps", testHandler.SetIssueWorkflowHandoff, handoff(fx.work, map[string]any{"handler": agent, "next_status_key": fx.ship}), fx.look)
	shop := fx.shop(t)
	fx.wantHeld(t, "copy for a project", testHandler.SetIssueWorkflowHandoff, handoff(fx.look, map[string]any{"handler": agent, "copy_for_project_id": shop}), fx.look)
	testutil.Call(t, testHandler.SetIssueWorkflowHandoff, fx.by(t, handoff(fx.work, map[string]any{"handler": agent, "instructions": "Ruhig."})(), "")).Want(http.StatusOK).JSON(&out)
	fx.flow = out

	// A person does as they like.
	testutil.Call(t, testHandler.UpdateIssueWorkflow, fx.at("PATCH", fx.flow.ID, "", map[string]any{"steps": fx.stepsWith(t, fx.look, map[string]any{"optional": true})})()).Want(http.StatusOK)
}

func TestPersonHoldKeepsADraftForAPerson(t *testing.T) {
	fx := newPersonFixture(t)
	yes := true
	doc := FactoryDraftDocument{Name: fx.flow.Name, Steps: draftStepsForTest(fx.flow.Steps), BaseVersion: fx.flow.Version}
	for i := range doc.Steps {
		if doc.Steps[i].StatusKey == fx.look {
			doc.Steps[i].Optional = &yes
		}
	}
	testutil.Call(t, testHandler.SaveIssueWorkflowDraft, fx.by(t, fx.at("PUT", fx.flow.ID, "/draft", doc)(), "")).Want(http.StatusOK)
	for _, dry := range []bool{true, false} {
		fx.wantHeld(t, "publish", testHandler.PublishIssueWorkflowDraft, fx.at("POST", fx.flow.ID, "/draft/publish", map[string]any{"dry_run": dry}), fx.look)
	}
	var out IssueWorkflowResponse
	testutil.Call(t, testHandler.GetIssueWorkflow, fx.at("GET", fx.flow.ID, "", nil)()).Want(http.StatusOK).JSON(&out)
	if out.Draft == nil || factoryStepByKey(t, out, fx.look).Optional {
		t.Fatalf("draft = %v", out.Draft)
	}
	testutil.Call(t, testHandler.PublishIssueWorkflowDraft, fx.at("POST", fx.flow.ID, "/draft/publish", map[string]any{})()).Want(http.StatusOK).JSON(&out)
	if !factoryStepByKey(t, out, fx.look).Optional {
		t.Fatal("the person's publish changed nothing")
	}
}

func TestPersonHoldKeepsAProject(t *testing.T) {
	fx := newPersonFixture(t)
	task := fx.task(t, fx.work, nil)
	shop := fx.shop(t)
	workflow := func(id any, dry bool) func() *http.Request {
		return func() *http.Request {
			return withURLParam(workflowRequest("POST", "/api/projects/"+shop+"/workflow", map[string]any{"workflow_id": id, "dry_run": dry}), "id", shop)
		}
	}
	for _, to := range []any{fx.next.ID, nil} {
		for _, dry := range []bool{true, false} {
			fx.wantHeld(t, "project workflow", testHandler.SetProjectWorkflow, workflow(to, dry), fx.look)
		}
	}
	testutil.Call(t, testHandler.SetProjectWorkflow, fx.by(t, workflow(fx.flow.ID, false)(), "")).Want(http.StatusOK)
	testutil.Call(t, testHandler.SetProjectWorkflow, workflow(nil, false)()).Want(http.StatusOK)
	// Now nobody holds a step of it, so the agent may choose again.
	testutil.Call(t, testHandler.SetProjectWorkflow, fx.by(t, workflow(fx.next.ID, false)(), "")).Want(http.StatusOK)

	// The studios: a pipeline without the one a person works in.
	pipeline := func(id any) func() *http.Request {
		return func() *http.Request {
			return withURLParam(workflowRequest("PUT", "/api/projects/"+fx.projectID+"/pipeline", map[string]any{"pipeline_workflow_id": id}), "id", fx.projectID)
		}
	}
	other, same := createTestPipeline(t, fx.next), createTestPipeline(t, fx.next, fx.flow)
	fx.wantHeld(t, "pipeline", testHandler.SetProjectPipeline, pipeline(other.ID), fx.look)
	fx.wantHeld(t, "no pipeline", testHandler.SetProjectPipeline, pipeline(nil), fx.look)
	testutil.Call(t, testHandler.SetProjectPipeline, fx.by(t, pipeline(same.ID)(), "")).Want(http.StatusOK)

	// Or the same pipeline whose step names another studio.
	studio := ""
	for _, s := range same.Steps {
		if s.ChildWorkflowID == fx.flow.ID {
			studio = s.StatusKey
		}
	}
	edit := func(child string) func() *http.Request {
		raw, _ := json.Marshal(same.Steps)
		var steps []map[string]any
		_ = json.Unmarshal(raw, &steps)
		for _, s := range steps {
			if s["status_key"] == studio {
				s["child_workflow_id"] = child
			}
		}
		return fx.at("PATCH", same.ID, "", map[string]any{"steps": steps})
	}
	fx.wantHeld(t, "another studio", testHandler.UpdateIssueWorkflow, edit(fx.next.ID), fx.look)
	fx.wantHeld(t, "no studio", testHandler.UpdateIssueWorkflow, edit(""), fx.look)
	testutil.Call(t, testHandler.UpdateIssueWorkflow, edit("")()).Want(http.StatusOK)

	// A task keeps its studio; deleting it would put the task on the project's.
	testutil.Call(t, testHandler.SetProjectPipeline, pipeline(other.ID)()).Want(http.StatusOK)
	dbfx.Exec(t, `UPDATE issue_workflow SET factory = '{}' WHERE workspace_id = $1 AND position($2::text in factory::text) > 0 AND id::text <> $2::text`, testWorkspaceID, fx.flow.ID)
	fx.wantHeld(t, "delete", testHandler.DeleteIssueWorkflow, fx.at("DELETE", fx.flow.ID, "", nil), fx.look)
	testutil.Call(t, testHandler.DeleteIssueWorkflow, fx.at("DELETE", fx.flow.ID, "", nil)()).Want(http.StatusNoContent)
	if following := dbfx.Count(t, `SELECT count(*) FROM issue WHERE id = $1 AND workflow_id IS NULL`, task); following != 1 {
		t.Fatal("the task still follows the deleted workflow")
	}
}

// A status that is archived leaves Default, with the person who handles it.
func TestPersonHoldKeepsDefaultsStatus(t *testing.T) {
	fx := newPersonFixture(t)
	resetDefaultWorkflow(t)
	var status IssueStatusResponse
	testutil.Call(t, testHandler.CreateIssueStatus, workflowRequest("POST", "/api/issue-statuses", map[string]any{"name": "Abnahme " + fx.repo, "category": "started", "color": "#112233"})).
		Want(http.StatusCreated).JSON(&status)
	t.Cleanup(func() { dbfx.Exec(t, `DELETE FROM issue_status WHERE id = $1`, status.ID) })
	testutil.Call(t, testHandler.ListIssueWorkflows, workflowRequest("GET", "/api/issue-workflows", nil)).Want(http.StatusOK)
	var id string
	dbfx.QueryRow(t, `SELECT id::text FROM issue_workflow WHERE workspace_id = $1 AND is_default`, testWorkspaceID).Scan(&id)
	testutil.Call(t, testHandler.SetIssueWorkflowHandoff, withURLParams(workflowRequest("PUT", "/api/issue-workflows/"+id+"/handoffs/"+status.Key,
		map[string]any{"handler": map[string]any{"type": "member", "id": testUserID}}), "id", id, "status", status.Key)).Want(http.StatusOK)
	archive := func() *http.Request {
		return withURLParam(workflowRequest("POST", "/api/issue-statuses/"+status.ID+"/archive", nil), "id", status.ID)
	}
	fx.wantHeld(t, "archive", testHandler.ArchiveIssueStatus, archive, status.Key)
	testutil.Call(t, testHandler.ArchiveIssueStatus, archive()).Want(http.StatusOK)
}

func TestPersonHoldKeepsTheLeadAPerson(t *testing.T) {
	fx := newPersonFixture(t)
	fx.edit(t, map[string]any{}, fx.look, map[string]any{"handler": map[string]any{"type": "project_lead"}})
	shop := fx.shop(t)
	lead := func(project string, kind, id any, extra map[string]any) func() *http.Request {
		body := map[string]any{"lead_type": kind, "lead_id": id}
		for k, v := range extra {
			body[k] = v
		}
		return func() *http.Request {
			return withURLParam(workflowRequest("PUT", "/api/projects/"+project, body), "id", project)
		}
	}
	// Its own workflow, then a studio of its pipeline.
	for _, project := range []string{shop, fx.projectID} {
		dbfx.Exec(t, `UPDATE project SET lead_type = 'agent', lead_id = $2 WHERE id = $1`, project, fx.agentID)
		testutil.Call(t, testHandler.UpdateProject, fx.by(t, lead(project, "member", testUserID, nil)(), "")).Want(http.StatusOK)
		fx.wantHeld(t, "an agent leads", testHandler.UpdateProject, lead(project, "agent", fx.agentID, nil), fx.look)
		fx.wantHeld(t, "nobody leads", testHandler.UpdateProject, lead(project, nil, nil, nil), fx.look)
		fx.wantHeld(t, "with a description", testHandler.UpdateProject, lead(project, "agent", fx.agentID, map[string]any{"description": "Stoff", "expected_description_revision": 0}), fx.look)
		testutil.Call(t, testHandler.UpdateProject, fx.by(t, lead(project, "member", testUserID, map[string]any{"title": "Мастерская"})(), "")).Want(http.StatusOK)
		testutil.Call(t, testHandler.UpdateProject, lead(project, "agent", fx.agentID, nil)()).Want(http.StatusOK)
	}
}
