package handler

import (
	"net/http"
	"testing"

	"github.com/multica-ai/multica/server/internal/issueworkflow"
	"github.com/multica-ai/multica/server/internal/testutil"
)

func startingPointsForTest() []map[string]any {
	return []map[string]any{{
		"key": "idee", "name": "Idée", "help": "Une envie", "icon": "lightbulb", "color": "#a855f7", "lane_key": "bug",
		"fields":   []map[string]any{{"key": "appetit", "label": "Appétit"}},
		"sections": []map[string]any{{"key": "pitch", "title": "Pitch"}, {"key": "sources", "title": "Sources", "kind": "sources"}},
	}}
}

func TestStartingPointsThroughEveryWrite(t *testing.T) {
	if testHandler == nil {
		t.Skip("handler test fixture not initialized (no DB?)")
	}
	created, _ := createFactoryWorkflowForTest(t, "Factory: starting points", factoryStepsForTest())
	request := func(method, suffix string, body any) *http.Request {
		return withURLParam(workflowRequest(method, "/api/issue-workflows/"+created.ID+suffix, body), "id", created.ID)
	}
	patch := func(body map[string]any, want int) IssueWorkflowResponse {
		t.Helper()
		var out IssueWorkflowResponse
		res := testutil.Call(t, testHandler.UpdateIssueWorkflow, request("PATCH", "", body)).Want(want)
		if want == http.StatusOK {
			res.JSON(&out)
		}
		return out
	}
	if created.StartingPoints == nil || len(created.StartingPoints) != 0 {
		t.Fatalf("a workflow without starting points answers an empty list, got %#v", created.StartingPoints)
	}
	got := patch(map[string]any{"starting_points": startingPointsForTest()}, http.StatusOK)
	if len(got.StartingPoints) != 1 || got.StartingPoints[0].Sections[1].Kind != "sources" {
		t.Fatalf("starting points = %+v", got.StartingPoints)
	}
	patch(map[string]any{"starting_points": []map[string]any{{"key": "x", "name": "X", "lane_key": "nowhere"}}}, http.StatusBadRequest)

	// An older client sends a name and bare steps: nothing is lost.
	kept := patch(map[string]any{"name": "Factory: starting points, renamed", "steps": statusSteps("backlog", "in_progress", "in_review", "blocked")}, http.StatusOK)
	if len(kept.StartingPoints) != 1 || kept.StartingPoints[0].Name != "Idée" {
		t.Fatalf("older client lost them: %+v", kept.StartingPoints)
	}

	// A draft written by a client that does not know them keeps them.
	old := FactoryDraftDocument{Name: kept.Name, Steps: draftStepsForTest(kept.Steps), Lanes: kept.Lanes, Zones: kept.Zones, BaseVersion: kept.Version}
	testutil.Call(t, testHandler.SaveIssueWorkflowDraft, request("PUT", "/draft", old)).Want(http.StatusOK)
	var published IssueWorkflowResponse
	testutil.Call(t, testHandler.PublishIssueWorkflowDraft, request("POST", "/draft/publish", map[string]any{})).
		Want(http.StatusOK).JSON(&published)
	if len(published.StartingPoints) != 1 {
		t.Fatalf("publishing an older draft lost them: %+v", published.StartingPoints)
	}
	// A draft that names them replaces them, and a lane removed with it is taken off.
	named := []issueworkflow.StartingPoint{published.StartingPoints[0], {Key: "autre", Name: "Autre"}}
	named[0].LaneKey = ""
	old.StartingPoints, old.BaseVersion = &named, published.Version
	testutil.Call(t, testHandler.SaveIssueWorkflowDraft, request("PUT", "/draft", old)).Want(http.StatusOK)
	testutil.Call(t, testHandler.PublishIssueWorkflowDraft, request("POST", "/draft/publish", map[string]any{})).
		Want(http.StatusOK).JSON(&published)
	if len(published.StartingPoints) != 2 {
		t.Fatalf("published = %+v", published.StartingPoints)
	}

	// Rights: a plain member cannot edit another's workflow.
	member := createWorkspaceMemberUser(t, "Starting Points Member", "starting-points-member@example.com")
	testutil.Call(t, testHandler.UpdateIssueWorkflow, withURLParam(
		newRequestAs(member, "PATCH", "/api/issue-workflows/"+created.ID+"?workspace_id="+testWorkspaceID,
			map[string]any{"starting_points": []any{}}), "id", created.ID)).Want(http.StatusForbidden)
}
