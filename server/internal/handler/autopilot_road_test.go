package handler

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"testing"

	"github.com/multica-ai/multica/server/internal/service"
	"github.com/multica-ai/multica/server/internal/testutil"
)

// studioForRoad is a studio in the words of another team: an agent takes the
// task first, a person rereads it on two of the three lanes, and a last step
// waits for the checks of its pull request, so the workflow merges code.
func studioForRoad(t *testing.T, name, firstAgent, reviewer string) (IssueWorkflowResponse, string) {
	t.Helper()
	seedTestCatalog(t)
	suffix := workflowTestSuffix()
	var created IssueWorkflowResponse
	// Registered first, so it runs after the workflow is gone.
	var status string
	t.Cleanup(func() {
		testPool.Exec(context.Background(), `DELETE FROM issue_status WHERE workspace_id = $1 AND key = $2`, testWorkspaceID, status)
	})
	testutil.Call(t, testHandler.CreateIssueWorkflow, workflowRequest("POST", "/api/issue-workflows", map[string]any{
		"name": name + " " + suffix,
		"lanes": []map[string]any{
			{"key": "court", "name": "Court"}, {"key": "long", "name": "長い"}, {"key": "seul", "name": "Sans relecture"},
		},
		"default_lane_key": "long",
		"steps": []map[string]any{
			{"status_key": "backlog"},
			{"status_key": "todo", "handler": map[string]any{"type": "agent", "id": firstAgent}, "instructions": "Prépare."},
			{"new_status": map[string]any{"name": "Relecture " + suffix[len(suffix)-9:], "category": "started"},
				"handler": map[string]any{"type": "member", "id": reviewer}, "lane_keys": []string{"court", "long"}},
			{"status_key": "in_review", "gate": "checks"},
			{"status_key": "blocked"},
		},
	})).Want(http.StatusCreated).JSON(&created)
	t.Cleanup(func() {
		testPool.Exec(context.Background(), `DELETE FROM issue_workflow WHERE id = $1`, created.ID)
	})
	for _, s := range created.Steps {
		switch s.StatusKey {
		case "backlog", "todo", "in_review", "blocked", "done", "cancelled":
		default:
			status = s.StatusKey
		}
	}
	return created, status
}

func road(t *testing.T, autopilotID, query string) roadResponse {
	t.Helper()
	var out roadResponse
	testutil.Call(t, testHandler.GetAutopilotRoad, withURLParam(
		newRequest("GET", "/api/autopilots/"+autopilotID+"/road?workspace_id="+testWorkspaceID+query, nil), "id", autopilotID)).
		Want(http.StatusOK).JSON(&out)
	return out
}

func stepKeys(steps []roadStepResponse) []string {
	out := make([]string, len(steps))
	for i, s := range steps {
		out[i] = s.StatusKey
	}
	return out
}

// studioProject is a project whose pipeline has n studios, the last of them the
// one described by studioForRoad.
func studioProject(t *testing.T, n int, firstAgent, reviewer string) (projectID string, studio IssueWorkflowResponse, status string) {
	t.Helper()
	seedTestCatalog(t)
	studio, status = studioForRoad(t, "アトリエ", firstAgent, reviewer)
	studios := append(testStudios(t, n-1), studio)
	pipeline := createTestPipeline(t, studios...)
	projectID = createWorkflowTestProject(t, "Projet "+workflowTestSuffix())
	setPipeline(t, projectID, pipeline.ID).Want(http.StatusOK)
	return projectID, studio, status
}

func TestAutomationRoadIsReadFromTheWorkflow(t *testing.T) {
	worker, _ := findingsAgent(t, "Ouvrier")
	first := createHandlerTestAgent(t, "Premier "+workflowTestSuffix(), nil)
	for _, n := range []int{1, 2, 7} {
		t.Run(fmt.Sprint(n), func(t *testing.T) {
			projectID, studio, status := studioProject(t, n, first, testUserID)
			ap := automation(t, worker, projectID, nil)

			none := road(t, ap, "")
			if len(none.Studios) != n || none.StudioWorkflowID != "" || none.Problem != "" {
				t.Fatalf("no choice = %+v", none)
			}
			if none.Studios[n-1].WorkflowID != studio.ID {
				t.Fatalf("studios out of order: %+v", none.Studios)
			}

			long := road(t, ap, "&studio_workflow_id="+studio.ID)
			if !slices.Equal(stepKeys(long.Steps), []string{"todo", status, "in_review"}) || long.LaneKey != "long" || !long.MergesCode {
				t.Fatalf("default lane = %+v", long)
			}
			todo, person, checks := long.Steps[0], long.Steps[1], long.Steps[2]
			if todo.HolderType != "agent" || *todo.HolderID != first || todo.Person {
				t.Errorf("todo = %+v", todo)
			}
			if person.HolderType != "member" || *person.HolderID != testUserID || !person.Person {
				t.Errorf("reread = %+v", person)
			}
			// A step that hands to nobody stays with who had the task.
			if checks.HolderType != "member" || !checks.Person {
				t.Errorf("checks = %+v", checks)
			}
			if long.Lanes[1].Name != "長い" || len(long.Lanes) != 3 {
				t.Errorf("lanes = %+v", long.Lanes)
			}

			alone := road(t, ap, "&studio_workflow_id="+studio.ID+"&lane_key=seul")
			if !slices.Equal(stepKeys(alone.Steps), []string{"todo", "in_review"}) || alone.Problem != service.PlaceNoPerson {
				t.Fatalf("lane without a person = %+v", alone)
			}
			// Trying a choice saves nothing.
			if got := watch(t, ap).Policy; got.StudioWorkflowID != "" || got.LaneKey != "" {
				t.Fatalf("policy = %+v", got)
			}
		})
	}
}

// Without a choice the tasks go where the code is changed, on the lane kept for
// upkeep when one is marked; a choice, even of another studio, stays as made.
func TestAutomationRoadProposesTheStudioThatChangesTheCode(t *testing.T) {
	worker, _ := findingsAgent(t, "Ouvrier")
	first := createHandlerTestAgent(t, "Premier "+workflowTestSuffix(), nil)
	projectID, studio, _ := studioProject(t, 3, first, testUserID)
	ap := automation(t, worker, projectID, nil)
	lanes := []map[string]any{{"key": "court", "name": "Court"}, {"key": "long", "name": "長い"}, {"key": "seul", "name": "Sans relecture"}}
	shows := func(lanes []map[string]any) {
		t.Helper()
		steps := make([]map[string]any, len(studio.Steps))
		for i, s := range studio.Steps {
			raw, _ := json.Marshal(s)
			_ = json.Unmarshal(raw, &steps[i])
			if s.StatusKey == "todo" {
				steps[i]["view"] = "changes"
			}
		}
		testutil.Call(t, testHandler.UpdateIssueWorkflow, withURLParam(workflowRequest("PATCH", "/api/issue-workflows/"+studio.ID,
			map[string]any{"steps": steps, "lanes": lanes}), "id", studio.ID)).Want(http.StatusOK)
	}
	shows(lanes)
	if got := road(t, ap, ""); got.StudioWorkflowID != studio.ID || got.LaneKey != "long" || !got.Proposes {
		t.Fatalf("no lane for upkeep = %+v", got)
	}
	shows(append(lanes, map[string]any{"key": "soin", "name": "Soin", "upkeep": true}))
	if got := road(t, ap, ""); got.StudioWorkflowID != studio.ID || got.LaneKey != "soin" {
		t.Fatalf("lane for upkeep = %+v", got)
	}
	if got := road(t, ap, "&lane_key=court&studio_workflow_id="+studio.ID); got.LaneKey != "court" {
		t.Fatalf("chosen lane = %+v", got)
	}
	other := road(t, ap, "").Studios[0].WorkflowID
	if got := road(t, ap, "&studio_workflow_id="+other); got.StudioWorkflowID != other {
		t.Fatalf("chosen studio = %+v", got)
	}
	// Only a task born from a finding takes it.
	dbfx.Exec(t, `UPDATE autopilot SET execution_mode = 'create_issue' WHERE id = $1`, ap)
	if got := road(t, ap, ""); got.StudioWorkflowID != "" || got.Proposes {
		t.Fatalf("a task each time = %+v", got)
	}
}

func TestAutomationTaskIsBornInItsStudioAndLane(t *testing.T) {
	worker, _ := findingsAgent(t, "Arpenteur")
	first := createHandlerTestAgent(t, "Premier "+workflowTestSuffix(), nil)
	projectID, studio, _ := studioProject(t, 2, first, testUserID)
	ap := automation(t, worker, projectID, nil)
	setPolicy(t, ap, map[string]any{"studio_workflow_id": studio.ID, "lane_key": "court"}).Want(http.StatusOK)

	run := startAutomationRun(t, ap)
	reportFinding(t, run, finding("born", "high", "Né au bon endroit")).Want(http.StatusOK)
	completeRun(t, run, "un")
	workAutomations(t)

	got := tasksOf(t, ap)
	if len(got) != 1 {
		t.Fatalf("tasks = %+v", got)
	}
	task := got[0]
	if task.workflowID != studio.ID || task.lane != "court" || task.status != "todo" || task.assigneeID != first || task.runs != 1 {
		t.Fatalf("task = %+v, want born in the studio on its lane, held by the first step", task)
	}
	var agent string
	dbfx.QueryRow(t, `SELECT agent_id FROM agent_task_queue WHERE issue_id = $1`, task.id).Scan(&agent)
	if agent != first {
		t.Fatalf("run = %s, want the step's holder %s", agent, first)
	}
	var origin IssueResponse
	testutil.Call(t, testHandler.GetIssue, factoryIssueRequest("GET", task.id, "", nil)).Want(http.StatusOK).JSON(&origin)
	if origin.AutopilotOrigin == nil || origin.AutopilotOrigin.Severity != "high" || origin.AutopilotOrigin.TriggerSource != "manual" {
		t.Fatalf("origin = %+v", origin.AutopilotOrigin)
	}
}

func TestAutomationLaneWithoutPersonIsRefused(t *testing.T) {
	worker, _ := findingsAgent(t, "Solitaire")
	projectID, studio, _ := studioProject(t, 1, worker, testUserID)
	ap := automation(t, worker, projectID, nil)

	wantErrorCode(t, setPolicy(t, ap, map[string]any{"studio_workflow_id": studio.ID, "lane_key": "seul"}).
		Want(http.StatusBadRequest), "automation_no_person")
	wantErrorCode(t, setPolicy(t, ap, map[string]any{"studio_workflow_id": studio.ID, "lane_key": "nulle-part"}).
		Want(http.StatusBadRequest), "automation_lane_gone")
	wantErrorCode(t, setPolicy(t, ap, map[string]any{"studio_workflow_id": "00000000-0000-0000-0000-000000000009"}).
		Want(http.StatusBadRequest), "automation_studio_gone")

	allow := func(allowed bool, as ...func(*http.Request) *http.Request) *testutil.Response {
		req := newRequest("PUT", "/api/projects/"+projectID+"/unattended-merge?workspace_id="+testWorkspaceID, map[string]any{"allowed": allowed})
		for _, f := range as {
			req = f(req)
		}
		return testutil.Call(t, testHandler.SetProjectUnattendedMerge, withURLParam(req, "id", projectID))
	}
	_, asMember := addWorkflowTestMember(t, "road-member")
	allow(true, asMember).Want(http.StatusForbidden)
	// An agent cannot allow it for itself.
	task := createHandlerTestTaskForAgent(t, worker)
	allow(true, func(r *http.Request) *http.Request {
		return asRunAgent(r, automationRun{agentID: worker, taskID: task})
	}).Want(http.StatusForbidden)

	allow(true).Want(http.StatusOK)
	setPolicy(t, ap, map[string]any{"studio_workflow_id": studio.ID, "lane_key": "seul"}).Want(http.StatusOK)
	if got := road(t, ap, ""); got.Problem != "" || !got.UnattendedMergeAllowed || !got.CanAllow {
		t.Fatalf("road once allowed = %+v", got)
	}

	// Taken back: the automation can be paused, and not switched on again.
	allow(false).Want(http.StatusOK)
	patch := func(status string) *testutil.Response {
		return testutil.Call(t, testHandler.UpdateAutopilot, withURLParam(
			newRequest("PATCH", "/api/autopilots/"+ap+"?workspace_id="+testWorkspaceID, map[string]any{"status": status}), "id", ap))
	}
	patch("paused").Want(http.StatusOK)
	wantErrorCode(t, patch("active").Want(http.StatusBadRequest), "automation_no_person")

	// The same rule holds without a choice, when the project's own workflow
	// merges code and nobody holds a step of it.
	plain := createWorkflowTestProject(t, "Sans personne "+workflowTestSuffix())
	merging := createTestWorkflowSteps(t, "Fusion "+workflowTestSuffix(), []map[string]any{
		{"status_key": "backlog"}, {"status_key": "in_review", "gate": "checks"}, {"status_key": "blocked"},
	})
	t.Cleanup(func() {
		testPool.Exec(context.Background(), `UPDATE project SET workflow_id = NULL WHERE workflow_id = $1`, merging.ID)
		testPool.Exec(context.Background(), `DELETE FROM issue_workflow WHERE id = $1`, merging.ID)
	})
	setProjectWorkflow(t, plain, map[string]any{"workflow_id": merging.ID}).Want(http.StatusOK)
	wantErrorCode(t, testutil.Call(t, testHandler.CreateAutopilot, newRequest("POST", "/api/autopilots?workspace_id="+testWorkspaceID, map[string]any{
		"title": "Refusée", "assignee_id": worker, "execution_mode": "findings", "project_id": plain,
	})).Want(http.StatusBadRequest), "automation_no_person")
	// The other modes are as they were.
	automation(t, worker, plain, map[string]any{"execution_mode": "create_issue"})
}

func TestAutomationPlaceIsCheckedAgainWhenUsed(t *testing.T) {
	cases := map[string]struct {
		breakIt func(t *testing.T, f placeFixture)
		problem string
	}{
		"lane deleted": {func(t *testing.T, f placeFixture) {
			testutil.Call(t, testHandler.UpdateIssueWorkflow, withURLParam(workflowRequest("PATCH", "/api/issue-workflows/"+f.studio.ID,
				map[string]any{"lanes": []map[string]any{{"key": "long", "name": "長い"}}}), "id", f.studio.ID)).Want(http.StatusOK)
		}, service.PlaceLaneGone},
		"studio deleted": {func(t *testing.T, f placeFixture) {
			dbfx.Exec(t, `DELETE FROM issue_workflow WHERE id = $1`, f.studio.ID)
		}, service.PlaceStudioGone},
		"project deleted": {func(t *testing.T, f placeFixture) {
			testutil.Call(t, testHandler.DeleteProject, withURLParam(
				newRequest("DELETE", "/api/projects/"+f.projectID+"?workspace_id="+testWorkspaceID, nil), "id", f.projectID)).Want(http.StatusNoContent)
		}, service.PlaceProjectGone},
		"agent archived": {func(t *testing.T, f placeFixture) {
			dbfx.Exec(t, `UPDATE agent SET archived_at = now() WHERE id = $1`, f.worker)
		}, ""},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			worker, _ := findingsAgent(t, "Éphémère")
			first := createHandlerTestAgent(t, "Premier "+workflowTestSuffix(), nil)
			projectID, studio, _ := studioProject(t, 2, first, testUserID)
			ap := automation(t, worker, projectID, nil)
			setPolicy(t, ap, map[string]any{"studio_workflow_id": studio.ID, "lane_key": "court"}).Want(http.StatusOK)
			run := startAutomationRun(t, ap)
			reportFinding(t, run, finding("gone", "high", "Parti entre-temps")).Want(http.StatusOK)
			completeRun(t, run, "un")

			tc.breakIt(t, placeFixture{worker: worker, projectID: projectID, studio: studio})
			workAutomations(t)

			got := tasksOf(t, ap)
			if len(got) != 1 {
				t.Fatalf("tasks = %+v, want the finding kept as a task", got)
			}
			task := got[0]
			if task.assigneeType != "member" || task.assigneeID != testUserID || task.runs != 0 || task.lane != "" || task.workflowID != "" {
				t.Fatalf("task = %+v, want it to wait for a person, with no run", task)
			}
			if tc.problem != "" {
				line := watchedRun(t, ap, run.runID)
				if line.Findings == nil || line.Findings.Problem != tc.problem || !strings.Contains(task.description, "Waits for a person") {
					t.Fatalf("history = %+v, description %q", line.Findings, task.description)
				}
			}
		})
	}
}

type placeFixture struct {
	worker, projectID string
	studio            IssueWorkflowResponse
}
