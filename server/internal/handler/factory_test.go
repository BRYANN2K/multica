package handler

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"slices"
	"strings"
	"sync"
	"testing"

	"github.com/jackc/pgx/v5/pgtype"
	"github.com/multica-ai/multica/server/internal/issueworkflow"
	"github.com/multica-ai/multica/server/internal/service"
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

func TestFactoryStepViewThroughEveryWrite(t *testing.T) {
	if testHandler == nil {
		t.Skip("handler test fixture not initialized (no DB?)")
	}
	steps := factoryStepsForTest()
	steps[1]["view"] = "changes"
	created, _ := createFactoryWorkflowForTest(t, "Factory: step view", steps)
	request := func(method, suffix string, body any) *http.Request {
		return withURLParam(workflowRequest(method, "/api/issue-workflows/"+created.ID+suffix, body), "id", created.ID)
	}
	view := func(w IssueWorkflowResponse) string { return factoryStepByKey(t, w, "in_progress").View }
	patch := func(step map[string]any, want int) IssueWorkflowResponse {
		t.Helper()
		var out IssueWorkflowResponse
		res := testutil.Call(t, testHandler.UpdateIssueWorkflow, request("PATCH", "", map[string]any{
			"steps": []map[string]any{{"status_key": "backlog"}, step, {"status_key": "in_review"}, {"status_key": "blocked"}},
		})).Want(want)
		if want == http.StatusOK {
			res.JSON(&out)
		}
		return out
	}

	if view(created) != "changes" {
		t.Fatalf("created view = %q", view(created))
	}
	var list struct {
		Workflows []IssueWorkflowResponse `json:"workflows"`
	}
	testutil.Call(t, testHandler.ListIssueWorkflows, workflowRequest("GET", "/api/issue-workflows", nil)).Want(http.StatusOK).JSON(&list)
	at := slices.IndexFunc(list.Workflows, func(w IssueWorkflowResponse) bool { return w.ID == created.ID })
	if at < 0 || view(list.Workflows[at]) != "changes" {
		t.Fatalf("the list does not carry the view")
	}
	if got := view(patch(map[string]any{"status_key": "in_progress"}, http.StatusOK)); got != "changes" {
		t.Errorf("an older client's PATCH left view %q", got)
	}
	if got := view(patch(map[string]any{"status_key": "in_progress", "view": "canvas"}, http.StatusOK)); got != "canvas" {
		t.Errorf("setting canvas view returned %q", got)
	}
	if got := view(patch(map[string]any{"status_key": "in_progress", "view": "changes"}, http.StatusOK)); got != "changes" {
		t.Errorf("restoring changes view returned %q", got)
	}
	patch(map[string]any{"status_key": "in_progress", "view": "hologram"}, http.StatusBadRequest)

	// A draft that does not name the view keeps it; one that names "" clears it.
	var saved IssueWorkflowResponse
	testutil.Call(t, testHandler.GetIssueWorkflow, request("GET", "", nil)).Want(http.StatusOK).JSON(&saved)
	old := FactoryDraftDocument{Name: saved.Name, Steps: draftStepsForTest(saved.Steps), Lanes: saved.Lanes, Zones: saved.Zones, BaseVersion: saved.Version}
	for i := range old.Steps {
		old.Steps[i].View = nil
		old.Steps[i].StepFactory.View = ""
	}
	testutil.Call(t, testHandler.SaveIssueWorkflowDraft, request("PUT", "/draft", old)).Want(http.StatusOK)
	var published IssueWorkflowResponse
	testutil.Call(t, testHandler.PublishIssueWorkflowDraft, request("POST", "/draft/publish", map[string]any{})).
		Want(http.StatusOK).JSON(&published)
	if view(published) != "changes" {
		t.Errorf("publishing an older draft left view %q", view(published))
	}

	empty := ""
	old.BaseVersion = published.Version
	for i := range old.Steps {
		if old.Steps[i].StatusKey == "in_progress" {
			old.Steps[i].View = &empty
		}
	}
	testutil.Call(t, testHandler.SaveIssueWorkflowDraft, request("PUT", "/draft", old)).Want(http.StatusOK).JSON(&saved)
	if saved.Draft == nil || !slices.ContainsFunc(saved.Draft.Steps, func(s FactoryDraftStep) bool { return s.View != nil }) {
		t.Fatalf("the draft lost the named view: %+v", saved.Draft)
	}
	var cleared IssueWorkflowResponse
	testutil.Call(t, testHandler.PublishIssueWorkflowDraft, request("POST", "/draft/publish", map[string]any{})).
		Want(http.StatusOK).JSON(&cleared)
	if got := view(cleared); got != "" {
		t.Errorf("publishing a cleared view left %q", got)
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
	wantNotice(t, issueID, service.NoticeReturnsHeld)
	testutil.Call(t, testHandler.ReleaseIssueWorkflowHold, factoryIssueRequest("POST", issueID, "/workflow-hold/release", nil)).
		Want(http.StatusOK)
	if holds() != 0 {
		t.Fatal("release must end the hold")
	}
	testutil.Call(t, testHandler.ReleaseIssueWorkflowHold, factoryIssueRequest("POST", issueID, "/workflow-hold/release", nil)).
		Want(http.StatusConflict)

	// The app counts returns from the release, as the limit does.
	var facts struct {
		Facts []cardFacts `json:"facts"`
	}
	testutil.Call(t, testHandler.GetIssueCardFacts, newRequest("POST", "/api/issues/card-facts?workspace_id="+testWorkspaceID,
		map[string]any{"issue_ids": []string{issueID}})).Want(http.StatusOK).JSON(&facts)
	if len(facts.Facts) != 1 || facts.Facts[0].Hold != nil || facts.Facts[0].ReturnsSince == nil {
		t.Fatalf("facts = %+v, want the release time and no hold", facts.Facts)
	}
}

func TestCardFactsNameTheTaskATaskWasContinuedFrom(t *testing.T) {
	if testHandler == nil {
		t.Skip("handler test fixture not initialized (no DB?)")
	}
	_, projectID := createFactoryWorkflowForTest(t, "Factory: sources", factoryStepsForTest())
	_, otherID := createFactoryWorkflowForTest(t, "Factory: other sources", factoryStepsForTest())
	source := createFactoryIssueForTest(t, otherID, "where it came from", "in_progress", nil)
	next := createFactoryIssueForTest(t, projectID, "continued", "in_progress", nil)
	passed := createFactoryIssueForTest(t, otherID, "passed on", "in_progress", nil)
	asked := createFactoryIssueForTest(t, otherID, "asked about", "in_progress", nil)
	dbfx.Exec(t, `INSERT INTO issue_source_context
		(id, workspace_id, issue_id, source_issue_id, anchor_comment_id, captured_by_user_id, snapshot_version, snapshot, capture_digest, state, attached_at)
		VALUES (gen_random_uuid(), $1, $2, $3, gen_random_uuid(), $4, 1, '{}', 'digest', 'attached', now())`,
		testWorkspaceID, next, source, testUserID)
	t.Cleanup(func() { dbfx.Exec(t, `DELETE FROM issue_source_context WHERE issue_id = $1`, next) })

	sourceOf := func() *string {
		var facts struct {
			Facts []cardFacts `json:"facts"`
		}
		testutil.Call(t, testHandler.GetIssueCardFacts, newRequest("POST", "/api/issues/card-facts?workspace_id="+testWorkspaceID,
			map[string]any{"issue_ids": []string{next}})).Want(http.StatusOK).JSON(&facts)
		if len(facts.Facts) != 1 {
			t.Fatalf("facts = %+v", facts.Facts)
		}
		return facts.Facts[0].SourceIssueID
	}
	if got := sourceOf(); got == nil || *got != source {
		t.Fatalf("source_issue_id = %v, want %s", got, source)
	}
	// A task passed on from another studio names it too; what it was continued from comes first.
	dbfx.Exec(t, `INSERT INTO issue_handoff (workspace_id, kind, source_issue_id, target_issue_id, actor_type, created_at)
		VALUES ($1, 'passed', $2, $3, 'member', now()), ($1, 'question', $4, $3, 'member', now() - interval '1 hour')`, testWorkspaceID, passed, next, asked)
	t.Cleanup(func() { dbfx.Exec(t, `DELETE FROM issue_handoff WHERE target_issue_id = $1`, next) })
	if got := sourceOf(); got == nil || *got != source {
		t.Fatalf("source_issue_id = %v, want the one it was continued from", got)
	}
	dbfx.Exec(t, `DELETE FROM issue_source_context WHERE issue_id = $1`, next)
	if got := sourceOf(); got == nil || *got != passed {
		t.Fatalf("source_issue_id = %v, want the task it was passed from, %s", got, passed)
	}
	// A source in a project the caller cannot see is not named.
	dbfx.Exec(t, "UPDATE project SET visibility='private' WHERE id=$1", otherID)
	t.Cleanup(func() { dbfx.Exec(t, "UPDATE project SET visibility='workspace' WHERE id=$1", otherID) })
	dbfx.Exec(t, `DELETE FROM project_member WHERE project_id = $1`, otherID)
	if got := sourceOf(); got != nil {
		t.Fatalf("source_issue_id = %s, want none from a hidden project", *got)
	}
}

// wantNotice fails unless a system comment on the issue carries the code, both
// in the table and on the comment list the app reads.
func wantNotice(t *testing.T, issueID, code string) {
	t.Helper()
	if n := dbfx.Count(t, `SELECT count(*) FROM comment WHERE issue_id = $1 AND author_type = 'system' AND notice->>'code' = $2`, issueID, code); n == 0 {
		t.Fatalf("no %s notice on the task", code)
	}
	var comments []CommentResponse
	req := withURLParam(newRequest("GET", "/api/issues/"+issueID+"/comments", nil), "id", issueID)
	testutil.Call(t, testHandler.ListComments, req).Want(http.StatusOK).JSON(&comments)
	for _, c := range comments {
		var notice service.CommentNotice
		if json.Unmarshal(c.Notice, &notice) == nil && notice.Code == code && c.Content != "" {
			return
		}
	}
	t.Fatalf("comment list has no %s notice beside its English text", code)
}

func TestCommentNoticeGoesWithADeletedComment(t *testing.T) {
	if testHandler == nil {
		t.Skip("handler test fixture not initialized (no DB?)")
	}
	ctx := context.Background()
	issueID := dbfx.Issue(t, "notice delete")
	t.Cleanup(func() { dbfx.Exec(t, `DELETE FROM comment WHERE issue_id = $1`, issueID) })
	issue, err := testHandler.Queries.GetIssue(ctx, parseUUID(issueID))
	if err != nil {
		t.Fatal(err)
	}
	testHandler.noteTriggerFailure(ctx, issue, "Not allowed.", service.CommentNotice{Code: service.NoticeInvocationDenied}, pgtype.UUID{})
	wantNotice(t, issueID, service.NoticeInvocationDenied)

	var id string
	dbfx.QueryRow(t, `SELECT id FROM comment WHERE issue_id = $1`, issueID).Scan(&id)
	// A reply keeps the row as a tombstone.
	dbfx.Comment(t, issueID, "seen", testutil.Cols{"parent_id": id})
	req := withURLParam(newRequest("DELETE", "/api/comments/"+id, nil), "commentId", id)
	testutil.Call(t, testHandler.DeleteComment, req).Want(http.StatusNoContent)
	if n := dbfx.Count(t, `SELECT count(*) FROM comment WHERE id = $1 AND deleted_at IS NOT NULL AND notice IS NULL`, id); n != 1 {
		t.Fatal("a deleted notice must lose its code")
	}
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
		if tc.conclusion == "failure" {
			wantNotice(t, issue.ID, service.NoticeChecksFailed)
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
		Name: "Factory: draft, published", Steps: draftStepsForTest(created.Steps),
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

	// The draft above was published, so this one starts from that version.
	doc.BaseVersion = published.Version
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
	// The agent's failed run is over, so only the queued one is its task.
	get(testHandler.ListFactoryTasks, "&project_id="+projectID+"&agent_id="+agentID, &page)
	if page.Total != 1 || page.Tasks[0].ID != queued {
		t.Errorf("agent filter = %+v", page)
	}
	testutil.Call(t, testHandler.SetIssueLane, factoryIssueRequest("PUT", queued, "/lane", map[string]any{"lane_key": "bug"})).
		Want(http.StatusOK)
	get(testHandler.ListFactoryTasks, "&project_id="+projectID+"&lane_key=bug", &page)
	if page.Total != 1 || page.Tasks[0].ID != queued {
		t.Errorf("lane filter = %+v", page)
	}
	// Tasks nobody sorted take the default lane.
	get(testHandler.ListFactoryTasks, "&project_id="+projectID+"&lane_key=feature", &page)
	if page.Total != 2 {
		t.Errorf("default lane filter = %+v", page)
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

func draftStepsForTest(steps []IssueWorkflowStepPayload) []FactoryDraftStep {
	out := make([]FactoryDraftStep, len(steps))
	for i, s := range steps {
		out[i] = FactoryDraftStep{IssueWorkflowStepPayload: s}
	}
	return out
}

// draftWriter sends draft and workflow writes for one workflow.
type draftWriter struct {
	t  *testing.T
	id string
}

func (d draftWriter) request(method, suffix string, body any) *http.Request {
	path, query, _ := strings.Cut("/api/issue-workflows/"+d.id+suffix, "?")
	if query != "" {
		query = "&" + query
	}
	return withURLParam(newRequest(method, path+"?workspace_id="+testWorkspaceID+query, body), "id", d.id)
}

func (d draftWriter) save(doc FactoryDraftDocument, stamp string) *testutil.Response {
	return testutil.Call(d.t, testHandler.SaveIssueWorkflowDraft, d.request("PUT", "/draft", struct {
		FactoryDraftDocument
		BaseDraftVersion string `json:"base_draft_version"`
	}{doc, stamp}))
}

func wantConflict(t *testing.T, response *testutil.Response, code string) {
	t.Helper()
	var body struct {
		Code string `json:"code"`
	}
	response.Want(http.StatusConflict).JSON(&body)
	if body.Code != code {
		t.Errorf("conflict code = %q, want %q", body.Code, code)
	}
}

// race runs the two writes at once and returns their status codes, ordered.
func race(handler http.HandlerFunc, first, second *http.Request) []int {
	codes := make([]int, 2)
	start := make(chan struct{})
	var wg sync.WaitGroup
	for i, req := range []*http.Request{first, second} {
		wg.Add(1)
		go func() {
			defer wg.Done()
			<-start
			w := httptest.NewRecorder()
			handler(w, req)
			codes[i] = w.Code
		}()
	}
	close(start)
	wg.Wait()
	slices.Sort(codes)
	return codes
}

func TestFactoryTwoWritersNeverLoseAnEdit(t *testing.T) {
	if testHandler == nil {
		t.Skip("handler test fixture not initialized (no DB?)")
	}
	created, _ := createFactoryWorkflowForTest(t, "Factory: two writers", factoryStepsForTest())
	w := draftWriter{t, created.ID}
	doc := func(name string) FactoryDraftDocument {
		return FactoryDraftDocument{
			Name: name, Steps: draftStepsForTest(created.Steps), Lanes: created.Lanes, Zones: created.Zones,
			BaseVersion: created.Version,
		}
	}

	// Both start with no draft: only one first save lands.
	both := func(name, stamp string) *http.Request {
		return w.request("PUT", "/draft", struct {
			FactoryDraftDocument
			BaseDraftVersion string `json:"base_draft_version"`
		}{doc(name), stamp})
	}
	if got := race(testHandler.SaveIssueWorkflowDraft, both("Factory: A", ""), both("Factory: B", "")); !slices.Equal(got, []int{200, 409}) {
		t.Fatalf("two first saves = %v, want one 200 and one 409", got)
	}
	var current IssueWorkflowResponse
	testutil.Call(t, testHandler.GetIssueWorkflow, w.request("GET", "", nil)).Want(http.StatusOK).JSON(&current)
	stale := current.Draft.UpdatedAt
	var saved IssueWorkflowResponse
	w.save(doc("Factory: second edit"), stale).Want(http.StatusOK).JSON(&saved)
	wantConflict(t, w.save(doc("Factory: stale edit"), stale), "workflow_draft_changed")
	wantConflict(t, testutil.Call(t, testHandler.DiscardIssueWorkflowDraft,
		w.request("DELETE", "/draft?base_draft_version="+url.QueryEscape(stale), nil)), "workflow_draft_changed")
	wantConflict(t, testutil.Call(t, testHandler.PublishIssueWorkflowDraft,
		w.request("POST", "/draft/publish", map[string]any{"draft_version": stale})), "workflow_draft_changed")
	// A client that sends no stamp still saves over its own draft.
	testutil.Call(t, testHandler.SaveIssueWorkflowDraft, w.request("PUT", "/draft", doc("Factory: second edit"))).
		Want(http.StatusOK).JSON(&saved)

	// Two people publish the same draft: one does.
	publish := func() *http.Request {
		return w.request("POST", "/draft/publish", map[string]any{"draft_version": saved.Draft.UpdatedAt})
	}
	if got := race(testHandler.PublishIssueWorkflowDraft, publish(), publish()); !slices.Equal(got, []int{200, 409}) {
		t.Fatalf("two publishes = %v, want one 200 and one 409", got)
	}

	// Everything written from the version before the publish is now stale.
	wantConflict(t, w.save(doc("Factory: late draft"), ""), "workflow_changed")
	patch := func(name, version string) *http.Request {
		return w.request("PATCH", "", map[string]any{"name": name, "base_version": version})
	}
	wantConflict(t, testutil.Call(t, testHandler.UpdateIssueWorkflow, patch("Factory: late save", created.Version)), "workflow_changed")
	var published IssueWorkflowResponse
	testutil.Call(t, testHandler.GetIssueWorkflow, w.request("GET", "", nil)).Want(http.StatusOK).JSON(&published)
	if published.Name != "Factory: second edit" || published.Version == created.Version {
		t.Fatalf("published = %q %q", published.Name, published.Version)
	}
	if got := race(testHandler.UpdateIssueWorkflow, patch("Factory: C", published.Version), patch("Factory: D", published.Version)); !slices.Equal(got, []int{200, 409}) {
		t.Fatalf("two saves = %v, want one 200 and one 409", got)
	}

	// A draft made before a direct save cannot be published over it.
	testutil.Call(t, testHandler.GetIssueWorkflow, w.request("GET", "", nil)).Want(http.StatusOK).JSON(&current)
	next := doc("Factory: from the old version")
	next.BaseVersion = current.Version
	w.save(next, "").Want(http.StatusOK)
	testutil.Call(t, testHandler.UpdateIssueWorkflow, w.request("PATCH", "", map[string]any{"description": "changed"})).
		Want(http.StatusOK)
	wantConflict(t, testutil.Call(t, testHandler.PublishIssueWorkflowDraft,
		w.request("POST", "/draft/publish", map[string]any{})), "workflow_changed")
}

func TestFactoryTaskMovesBeforePublish(t *testing.T) {
	if testHandler == nil {
		t.Skip("handler test fixture not initialized (no DB?)")
	}
	created, projectID := createFactoryWorkflowForTest(t, "Factory: moving task", factoryStepsForTest())
	issueID := createFactoryIssueForTest(t, projectID, "on the move", "in_progress", nil)
	w := draftWriter{t, created.ID}
	steps := []IssueWorkflowStepPayload{}
	for _, s := range created.Steps {
		if s.StatusKey != "in_review" {
			steps = append(steps, s)
		}
	}
	w.save(FactoryDraftDocument{
		Name: created.Name, Steps: draftStepsForTest(steps), Lanes: created.Lanes, Zones: created.Zones,
		BaseVersion: created.Version,
	}, "").Want(http.StatusOK)

	// Nothing sits on the removed status when the plan is read; then one does.
	testutil.Call(t, testHandler.PublishIssueWorkflowDraft, w.request("POST", "/draft/publish", map[string]any{"dry_run": true})).
		Want(http.StatusOK)
	updateIssueForTest(t, issueID, map[string]any{"status": "in_review"}).Want(http.StatusOK)
	wantConflict(t, testutil.Call(t, testHandler.PublishIssueWorkflowDraft,
		w.request("POST", "/draft/publish", map[string]any{})), "workflow_status_mapping_required")
	testutil.Call(t, testHandler.PublishIssueWorkflowDraft, w.request("POST", "/draft/publish",
		map[string]any{"status_mapping": map[string]string{"in_review": "in_progress"}})).Want(http.StatusOK)
	if got := issueStatusForTest(t, issueID); got != "in_progress" {
		t.Errorf("status = %q, want in_progress", got)
	}
}

func TestFactoryRemovedLaneAndZone(t *testing.T) {
	if testHandler == nil {
		t.Skip("handler test fixture not initialized (no DB?)")
	}
	ctx := context.Background()
	created, projectID := createFactoryWorkflowForTest(t, "Factory: removed lane", factoryStepsForTest())
	issueID := createFactoryIssueForTest(t, projectID, "sorted", "in_progress", nil)
	testutil.Call(t, testHandler.SetIssueLane, factoryIssueRequest("PUT", issueID, "/lane", map[string]any{"lane_key": "bug"})).
		Want(http.StatusOK)

	var updated IssueWorkflowResponse
	w := draftWriter{t, created.ID}
	testutil.Call(t, testHandler.UpdateIssueWorkflow, w.request("PATCH", "", map[string]any{
		"steps": statusSteps("backlog", "in_progress", "in_review", "blocked"),
		"lanes": []map[string]any{{"key": "feature", "name": "Feature"}},
		"zones": []map[string]any{},
	})).Want(http.StatusOK).JSON(&updated)
	if len(updated.Lanes) != 1 || len(updated.Zones) != 0 || factoryStepByKey(t, updated, "in_review").ZoneKey != "" {
		t.Fatalf("updated = lanes %v zones %v", updated.Lanes, updated.Zones)
	}

	// The task's lane is gone: it takes the default one, which goes to review.
	issue, err := testHandler.Queries.GetIssue(ctx, parseUUID(issueID))
	if err != nil {
		t.Fatalf("GetIssue: %v", err)
	}
	def, _, err := testHandler.workflowDefinition(ctx, issue)
	if err != nil || def == nil {
		t.Fatalf("workflowDefinition: %v", err)
	}
	view := def.ForLane(issue.LaneKey.String, issue.Status)
	if got := view.BoardNext(issue.Status, func(key string) string { return key }); got != "in_review" {
		t.Errorf("next = %q, want in_review", got)
	}
	var page struct {
		Total int `json:"total"`
	}
	testutil.Call(t, testHandler.ListFactoryTasks, w.request("GET", "/tasks?lane_key=feature", nil)).
		Want(http.StatusOK).JSON(&page)
	if page.Total != 1 {
		t.Errorf("default lane total = %d, want 1", page.Total)
	}
}

func TestFactoryNoReturnsLimit(t *testing.T) {
	if testHandler == nil {
		t.Skip("handler test fixture not initialized (no DB?)")
	}
	ctx := context.Background()
	steps := factoryStepsForTest()
	steps[1]["max_returns"] = 0
	_, projectID := createFactoryWorkflowForTest(t, "Factory: no limit", steps)
	issueID := createFactoryIssueForTest(t, projectID, "round and round", "in_progress", nil)
	for range 4 {
		updateIssueForTest(t, issueID, map[string]any{"status": "in_review"}).Want(http.StatusOK)
		issue, err := testHandler.Queries.GetIssue(ctx, parseUUID(issueID))
		if err != nil {
			t.Fatalf("GetIssue: %v", err)
		}
		if _, moved, err := testHandler.moveByWorkflow(ctx, issue, "in_progress", "workflow_test"); err != nil || !moved {
			t.Fatalf("moveByWorkflow: moved %v, err %v", moved, err)
		}
	}
	if n := dbfx.Count(t, `SELECT count(*) FROM issue_workflow_state WHERE issue_id = $1 AND hold_reason <> ''`, issueID); n != 0 {
		t.Errorf("held %d times with no limit", n)
	}
}

func TestFactoryDraftCreatesNewStatusesAtPublish(t *testing.T) {
	if testHandler == nil {
		t.Skip("handler test fixture not initialized (no DB?)")
	}
	const name = "Factory QA pass"
	created, _ := createFactoryWorkflowForTest(t, "Factory: new status", factoryStepsForTest())
	// Cleanups run last first: the status goes after the workflow that names it.
	dbfx.Cleanup(t, `DELETE FROM issue_status WHERE workspace_id = $1 AND name = $2`, testWorkspaceID, name)
	w := draftWriter{t, created.ID}

	steps := draftStepsForTest(created.Steps)
	at := slices.IndexFunc(steps, func(s FactoryDraftStep) bool { return s.StatusKey == "in_review" })
	steps[at].Gate = issueworkflow.GateChecks
	steps[at].NextStatusKey = "new:1"
	steps = slices.Insert(steps, at+1, FactoryDraftStep{
		IssueWorkflowStepPayload: IssueWorkflowStepPayload{StatusKey: "new:1", Handler: IssueWorkflowHandlerPayload{Type: "none"}},
		NewStatus:                &NewWorkflowStatus{Name: name, Category: "started", Color: "#3b82f6", Icon: "bug"},
	})
	var saved IssueWorkflowResponse
	w.save(FactoryDraftDocument{
		Name: created.Name, Steps: steps, Lanes: created.Lanes, Zones: created.Zones, BaseVersion: created.Version,
	}, "").Want(http.StatusOK).JSON(&saved)
	if saved.Draft == nil || saved.Draft.Steps[at+1].NewStatus == nil || saved.Draft.Steps[at+1].NewStatus.Icon != "bug" {
		t.Fatalf("draft = %+v", saved.Draft)
	}
	count := `SELECT count(*) FROM issue_status WHERE workspace_id = $1 AND name = $2`
	if n := dbfx.Count(t, count, testWorkspaceID, name); n != 0 {
		t.Fatalf("saving a draft created %d statuses", n)
	}

	var published IssueWorkflowResponse
	testutil.Call(t, testHandler.PublishIssueWorkflowDraft, w.request("POST", "/draft/publish", map[string]any{})).
		Want(http.StatusOK).JSON(&published)
	var key string
	dbfx.QueryRow(t, `SELECT key FROM issue_status WHERE workspace_id = $1 AND name = $2`, testWorkspaceID, name).Scan(&key)
	factoryStepByKey(t, published, key)
	if got := factoryStepByKey(t, published, "in_review").NextStatusKey; got != key {
		t.Errorf("next of review = %q, want %q", got, key)
	}
}

// What was tried beyond the criteria is kept apart from them: an app that only
// knows criteria never shows a case as one.
func TestIssueCasesStayApartFromTheCriteria(t *testing.T) {
	if testHandler == nil {
		t.Skip("database not available")
	}
	_, projectID := createFactoryWorkflowForTest(t, "Factory: cases", factoryStepsForTest())
	issueID := createFactoryIssueForTest(t, projectID, "Cases", "in_progress", nil)
	type answer struct {
		Verdicts []issueVerdictResponse `json:"verdicts"`
		Cases    []issueVerdictResponse `json:"cases"`
	}
	set := func(line map[string]any) *testutil.Response {
		return testutil.Call(t, testHandler.SetIssueVerdicts, factoryIssueRequest("PUT", issueID, "/verdicts", map[string]any{"verdicts": []map[string]any{line}}))
	}
	var got answer
	set(map[string]any{"criterion": "Two exports at once", "result": "running"}).Want(http.StatusOK)
	set(map[string]any{"criterion": "Two exports at once", "kind": "case", "result": "unknown"}).Want(http.StatusOK)
	set(map[string]any{"criterion": "The button moves", "kind": "annoyance"}).Want(http.StatusOK)
	set(map[string]any{"criterion": "Two exports at once", "kind": "case", "result": "fail", "blocking": true, "note": "empty file"}).
		Want(http.StatusOK).JSON(&got)
	if len(got.Verdicts) != 1 || got.Verdicts[0].Result != "running" || got.Verdicts[0].Kind != "criterion" {
		t.Fatalf("criteria = %+v, want the one being checked", got.Verdicts)
	}
	if len(got.Cases) != 2 || !got.Cases[0].Blocking || got.Cases[0].Note != "empty file" || got.Cases[0].StatusKey != "in_progress" ||
		got.Cases[1].Kind != "annoyance" {
		t.Fatalf("cases = %+v", got.Cases)
	}
	// Tried again and fixed, it no longer blocks.
	set(map[string]any{"criterion": "Two exports at once", "kind": "case", "result": "pass"}).Want(http.StatusOK).JSON(&got)
	if got.Cases[0].Blocking {
		t.Fatalf("case = %+v, want it to stop blocking", got.Cases[0])
	}
	for _, line := range []map[string]any{
		{"criterion": "x", "kind": "idea", "result": "pass"},
		{"criterion": "x", "kind": "case", "result": "pass", "blocking": true},
		{"criterion": "x", "result": "fail", "blocking": true},
		{"criterion": "x", "kind": "case"},
	} {
		set(line).Want(http.StatusBadRequest)
	}
}
