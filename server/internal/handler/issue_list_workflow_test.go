package handler

import (
	"context"
	"fmt"
	"testing"
	"time"

	"github.com/multica-ai/multica/server/internal/testutil"
)

// Every list of issues says which workflow and lane each one follows: without
// them a client places the task in the project's workflow, or in none.
func TestIssueListsCarryWorkflowAndLane(t *testing.T) {
	ctx := context.Background()
	word := fmt.Sprintf("marquetry%d", time.Now().UnixNano())

	var projectID string
	if err := testPool.QueryRow(ctx, `INSERT INTO project (workspace_id, title) VALUES ($1, $2) RETURNING id`,
		testWorkspaceID, word).Scan(&projectID); err != nil {
		t.Fatalf("create project: %v", err)
	}
	t.Cleanup(func() { testPool.Exec(context.Background(), `DELETE FROM project WHERE id = $1`, projectID) })

	issue := testutil.Call(t, testHandler.CreateIssue, newRequest("POST", "/api/issues?workspace_id="+testWorkspaceID,
		map[string]any{"title": word, "project_id": projectID, "status": "todo"})).Want(201)
	var created IssueResponse
	issue.JSON(&created)
	t.Cleanup(func() { testPool.Exec(context.Background(), testutil.DeleteIssueByID, created.ID) })

	const workflowID = "5b0e6f0a-6a0f-4c53-9a53-0f6f5b7f1c11"
	if _, err := testPool.Exec(ctx, `UPDATE issue SET workflow_id = $2, lane_key = 'small' WHERE id = $1`, created.ID, workflowID); err != nil {
		t.Fatalf("set workflow: %v", err)
	}

	check := func(where string, found []IssueResponse) {
		t.Helper()
		if len(found) != 1 || found[0].ID != created.ID {
			t.Fatalf("%s: got %d issues, want the one created", where, len(found))
		}
		got := found[0]
		if got.WorkflowID == nil || *got.WorkflowID != workflowID || got.LaneKey == nil || *got.LaneKey != "small" {
			t.Errorf("%s: workflow_id = %v, lane_key = %v", where, got.WorkflowID, got.LaneKey)
		}
	}

	scope := "?workspace_id=" + testWorkspaceID + "&project_id=" + projectID
	var list struct{ Issues []IssueResponse }
	testutil.Call(t, testHandler.ListIssues, newRequest("GET", "/api/issues"+scope, nil)).Want(200).JSON(&list)
	check("list", list.Issues)

	var grouped struct {
		Groups []struct{ Issues []IssueResponse }
	}
	testutil.Call(t, testHandler.ListGroupedIssues, newRequest("GET", "/api/issues/grouped"+scope+"&group_by=assignee", nil)).Want(200).JSON(&grouped)
	if len(grouped.Groups) != 1 {
		t.Fatalf("groups = %d, want 1", len(grouped.Groups))
	}
	check("grouped", grouped.Groups[0].Issues)

	var search struct{ Issues []IssueResponse }
	testutil.Call(t, testHandler.SearchIssues, newRequest("GET", "/api/issues/search?workspace_id="+testWorkspaceID+"&q="+word, nil)).Want(200).JSON(&search)
	check("search", search.Issues)
}
