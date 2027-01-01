package handler

import (
	"context"
	"net/http"
	"sync"
	"testing"

	"github.com/multica-ai/multica/server/internal/testutil"
)

// afterMergeFixture is a project whose workflow sends merged tasks to "learn"
// and published ones to "online" (in_review) first, each handed to an agent.
type afterMergeFixture struct {
	workflow  IssueWorkflowResponse
	projectID string
	agentID   string
	learn     string
	repo      string
}

func newAfterMergeFixture(t *testing.T, name, releaseBranch string) afterMergeFixture {
	t.Helper()
	if testHandler == nil {
		t.Skip("handler test fixture not initialized (no DB?)")
	}
	fx := afterMergeFixture{agentID: createHandlerTestAgent(t, name, nil), repo: "after-merge-" + uniqueSuffix(t)}
	handler := map[string]any{"type": "agent", "id": fx.agentID}
	var created IssueWorkflowResponse
	testutil.Call(t, testHandler.CreateIssueWorkflow, workflowRequest("POST", "/api/issue-workflows", map[string]any{
		"name": name,
		"steps": []map[string]any{
			{"status_key": "backlog"},
			{"status_key": "in_progress"},
			{"status_key": "in_review", "handler": handler, "instructions": "Look at what is online."},
			{"new_status": map[string]any{"name": "Learn " + fx.repo, "category": "started"}, "handler": handler, "instructions": "Learn from it."},
			{"status_key": "blocked"},
		},
		"released_status_key": "in_review",
	})).Want(http.StatusCreated).JSON(&created)
	for _, s := range created.Steps {
		switch s.StatusKey {
		case "backlog", "todo", "in_progress", "in_review", "blocked", "done", "cancelled":
		default:
			fx.learn = s.StatusKey
		}
	}
	// A status the workflow creates is only known once it exists.
	testutil.Call(t, testHandler.UpdateIssueWorkflow, withURLParam(workflowRequest("PATCH", "/api/issue-workflows/"+created.ID,
		map[string]any{"merged_status_key": fx.learn}), "id", created.ID)).Want(http.StatusOK).JSON(&fx.workflow)
	fx.projectID = createWorkflowTestProject(t, name+" project")
	t.Cleanup(func() {
		ctx := context.Background()
		testPool.Exec(ctx, `UPDATE project SET workflow_id = NULL WHERE workflow_id = $1`, created.ID)
		testPool.Exec(ctx, `DELETE FROM issue_workflow WHERE id = $1`, created.ID)
		testPool.Exec(ctx, `DELETE FROM issue_status WHERE key = $1 AND workspace_id = $2`, fx.learn, testWorkspaceID)
		testPool.Exec(ctx, `DELETE FROM github_pull_request WHERE repo_name = $1`, fx.repo)
	})
	setProjectWorkflow(t, fx.projectID, map[string]any{"workflow_id": created.ID}).Want(http.StatusOK)
	ref := map[string]any{"url": "git@github.com:After-Merge/" + fx.repo + ".git"}
	if releaseBranch != "" {
		ref["release_branch"] = releaseBranch
	}
	testutil.Call(t, testHandler.CreateProjectResource, withURLParam(newRequest("POST", "/api/projects/"+fx.projectID+"/resources?workspace_id="+testWorkspaceID,
		map[string]any{"resource_type": "github_repo", "resource_ref": ref}), "id", fx.projectID)).Want(http.StatusCreated)
	// The dates below are fixed; the branch was named before them.
	dbfx.Exec(t, `UPDATE project_resource SET release_branch_since = $1 WHERE project_id = $2 AND release_branch_since IS NOT NULL`, openedAt, fx.projectID)
	return fx
}

func uniqueSuffix(t *testing.T) string {
	t.Helper()
	var id string
	dbfx.QueryRow(t, `SELECT substr(md5(random()::text), 1, 10)`).Scan(&id)
	return id
}

func (fx afterMergeFixture) task(t *testing.T, title, status string, extra map[string]any) (id, identifier string) {
	t.Helper()
	id = createFactoryIssueForTest(t, fx.projectID, title, status, extra)
	var issue IssueResponse
	testutil.Call(t, testHandler.GetIssue, factoryIssueRequest("GET", id, "", nil)).Want(http.StatusOK).JSON(&issue)
	return id, issue.Identifier
}

// report is what a machine says of a pull request. base "" is a machine that
// does not know of bases.
func (fx afterMergeFixture) report(t *testing.T, number int, title, base, state, at string) {
	t.Helper()
	item := map[string]any{
		"repo_owner": "after-merge", "repo_name": fx.repo, "number": number, "title": title, "state": state,
		"created_at": "2026-12-20T18:00:00Z", "updated_at": at, "base_branch": base,
	}
	if state == "merged" {
		item["merged"], item["merged_at"] = true, at
	}
	req := withURLParam(newLocalPRDaemonRequest("POST", "/api/daemon/workspaces/"+testWorkspaceID+"/github/sync-prs",
		map[string]any{"pull_requests": []map[string]any{item}}, testWorkspaceID, "daemon-after-merge", testUserID), "workspaceId", testWorkspaceID)
	testutil.Call(t, testHandler.SyncDaemonGitHubPRs, req).Want(http.StatusOK)
}

func (fx afterMergeFixture) wantAt(t *testing.T, issueID, status string, runs int) {
	t.Helper()
	if got := issueStatusForTest(t, issueID); got != status {
		t.Fatalf("status = %q, want %q", got, status)
	}
	var n int
	dbfx.QueryRow(t, `SELECT count(*) FROM agent_task_queue WHERE issue_id = $1 AND agent_id = $2`, issueID, fx.agentID).Scan(&n)
	if n != runs {
		t.Fatalf("runs = %d, want %d", n, runs)
	}
}

func (fx afterMergeFixture) releases(t *testing.T, title string) []string {
	t.Helper()
	rows, err := testPool.Query(context.Background(), `SELECT id::text FROM issue WHERE project_id = $1 AND title = $2`, fx.projectID, title)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	ids := []string{}
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			t.Fatal(err)
		}
		ids = append(ids, id)
	}
	return ids
}

const (
	openedAt = "2026-12-20T18:00:00Z"
	mergedAt = "2026-12-20T20:00:00Z"
)

func TestAfterMergeEveryTaskLearns(t *testing.T) {
	fx := newAfterMergeFixture(t, "After merge: learn", "main")
	id, key := fx.task(t, "a feature", "in_progress", nil)
	fx.report(t, 1, key+": a feature", "dev", "open", openedAt)
	fx.wantAt(t, id, "in_progress", 0)
	fx.report(t, 1, key+": a feature", "dev", "merged", mergedAt)
	fx.wantAt(t, id, fx.learn, 1)
	// The same news again, and a later merge, leave it there.
	fx.report(t, 1, key+": a feature", "dev", "merged", mergedAt)
	fx.report(t, 2, key+": what was learned", "main", "merged", "2026-12-20T21:00:00Z")
	fx.wantAt(t, id, fx.learn, 1)
	if got := fx.releases(t, key+": a feature"); len(got) != 0 {
		t.Fatalf("a merge that publishes nothing created %v", got)
	}
}

func TestAfterMergeAPublishedTaskIsLookedAtFirst(t *testing.T) {
	fx := newAfterMergeFixture(t, "After merge: published", "main")
	id, key := fx.task(t, "a page", "in_progress", nil)
	// The base came while the pull request was open; the machine that reports
	// the merge does not know it.
	fx.report(t, 1, key+": a page", "main", "open", openedAt)
	fx.report(t, 1, key+": a page", "", "merged", mergedAt)
	fx.wantAt(t, id, "in_review", 1)
	if got := fx.releases(t, key+": a page"); len(got) != 0 {
		t.Fatalf("the task carries the release, yet %v was created", got)
	}
}

func TestAfterMergeAReleaseWithoutATaskGetsOne(t *testing.T) {
	fx := newAfterMergeFixture(t, "After merge: release", "main")
	// A task that already learned is named by the release, and stays.
	id, key := fx.task(t, "gone out", "in_progress", nil)
	fx.report(t, 1, key+": gone out", "dev", "merged", mergedAt)
	fx.wantAt(t, id, fx.learn, 1)

	title := "Release with " + key
	fx.report(t, 2, title, "main", "open", openedAt)
	if got := fx.releases(t, title); len(got) != 0 {
		t.Fatalf("an open pull request created %v", got)
	}
	// Several machines report the same merge at once.
	var wg sync.WaitGroup
	for range 4 {
		wg.Go(func() { fx.report(t, 2, title, "main", "merged", mergedAt) })
	}
	wg.Wait()
	got := fx.releases(t, title)
	if len(got) != 1 {
		t.Fatalf("release tasks = %v, want one", got)
	}
	fx.wantAt(t, got[0], "in_review", 1)
	fx.wantAt(t, id, fx.learn, 1)
	if list := listIssuePRsForTest(t, got[0]); len(list.PullRequests) != 1 || list.PullRequests[0].Number != 2 {
		t.Fatalf("the release task does not show its pull request: %+v", list.PullRequests)
	}
}

func TestAfterMergeOldMergesAreHistory(t *testing.T) {
	fx := newAfterMergeFixture(t, "After merge: history", "main")
	// A machine lists what was merged: one from before the branch was named,
	// the last release, and the one it replaced.
	fx.report(t, 1, "before", "main", "merged", "2026-12-19T20:00:00Z")
	fx.report(t, 3, "the last release", "main", "merged", "2026-12-20T22:00:00Z")
	fx.report(t, 2, "the one before it", "main", "merged", mergedAt)
	for title, want := range map[string]int{"before": 0, "the last release": 1, "the one before it": 0} {
		if got := fx.releases(t, title); len(got) != want {
			t.Errorf("%q created %d tasks, want %d", title, len(got), want)
		}
	}
}

func TestAfterMergeNamingTheBranchStartsTheClock(t *testing.T) {
	fx := newAfterMergeFixture(t, "After merge: clock", "main")
	since := func() (set bool, recent bool) {
		dbfx.QueryRow(t, `SELECT release_branch_since IS NOT NULL, COALESCE(release_branch_since > now() - interval '1 hour', false)
			FROM project_resource WHERE project_id = $1`, fx.projectID).Scan(&set, &recent)
		return
	}
	dbfx.Exec(t, `UPDATE project_resource SET resource_ref = resource_ref || '{"ref":"dev"}' WHERE project_id = $1`, fx.projectID)
	if set, recent := since(); !set || recent {
		t.Fatalf("another change of the repository restarted the clock: set=%v recent=%v", set, recent)
	}
	dbfx.Exec(t, `UPDATE project_resource SET resource_ref = resource_ref || '{"release_branch":"live"}' WHERE project_id = $1`, fx.projectID)
	if set, recent := since(); !set || !recent {
		t.Fatalf("a new branch kept the old clock: set=%v recent=%v", set, recent)
	}
	dbfx.Exec(t, `UPDATE project_resource SET resource_ref = resource_ref - 'release_branch' WHERE project_id = $1`, fx.projectID)
	if set, _ := since(); set {
		t.Fatal("no branch, yet a clock")
	}
}

func TestAfterMergeReleasesTheTasksBehindIt(t *testing.T) {
	fx := newAfterMergeFixture(t, "After merge: behind", "main")
	first, key := fx.task(t, "first", "in_progress", nil)
	second, _ := fx.task(t, "second", "in_progress", map[string]any{"blocked_by": []string{first}})
	waits := func(want bool) {
		t.Helper()
		var blocked bool
		dbfx.QueryRow(t, `SELECT issue_has_open_blockers($1, $2)`, testWorkspaceID, second).Scan(&blocked)
		if blocked != want {
			t.Fatalf("waits = %v, want %v", blocked, want)
		}
		var closed bool
		dbfx.QueryRow(t, `SELECT issue_holds_nobody($1, id, status) FROM issue WHERE id = $2`, testWorkspaceID, first).Scan(&closed)
		if closed == want {
			t.Fatalf("the blocker shows closed = %v", closed)
		}
	}
	waits(true)
	fx.report(t, 1, key+": first", "dev", "merged", mergedAt)
	fx.wantAt(t, first, fx.learn, 1)
	waits(false)
	// Sent back to work, it holds the others again.
	dbfx.Exec(t, `UPDATE issue SET status = 'in_progress' WHERE id = $1`, first)
	waits(true)
}

func TestAfterMergeWithoutAReleaseBranchNothingIsPublished(t *testing.T) {
	fx := newAfterMergeFixture(t, "After merge: no release", "")
	id, key := fx.task(t, "a tool", "in_progress", nil)
	fx.report(t, 1, key+": a tool", "main", "merged", mergedAt)
	fx.wantAt(t, id, fx.learn, 1)
	fx.report(t, 2, "chore: bump", "main", "merged", mergedAt)
	if got := fx.releases(t, "chore: bump"); len(got) != 0 {
		t.Fatalf("created %v", got)
	}
}

func TestAfterMergeASliceLeavesItToItsParent(t *testing.T) {
	fx := newAfterMergeFixture(t, "After merge: slices", "main")
	parent, parentKey := fx.task(t, "the lot", "in_progress", nil)
	child, childKey := fx.task(t, "a slice", "in_progress", map[string]any{"parent_issue_id": parent})
	fx.report(t, 1, parentKey+" "+childKey+": the lot", "dev", "merged", mergedAt)
	fx.wantAt(t, parent, fx.learn, 1)
	fx.wantAt(t, child, "done", 0)
}

func TestAfterMergeSwitchedOffForATask(t *testing.T) {
	fx := newAfterMergeFixture(t, "After merge: by hand", "main")
	id, key := fx.task(t, "by hand", "in_progress", nil)
	testutil.Call(t, testHandler.SetIssuePRAutoComplete, factoryIssueRequest("PUT", id, "/pr-auto-complete", map[string]any{"disabled": true})).Want(http.StatusOK)
	fx.report(t, 1, key+": by hand", "main", "merged", mergedAt)
	fx.wantAt(t, id, "in_progress", 0)
	if got := fx.releases(t, key+": by hand"); len(got) != 0 {
		t.Fatalf("someone follows this release by hand, yet %v was created", got)
	}
}

func TestAfterMergeKeysAreChecked(t *testing.T) {
	fx := newAfterMergeFixture(t, "After merge: keys", "main")
	patch := func(body map[string]any) *testutil.Response {
		return testutil.Call(t, testHandler.UpdateIssueWorkflow, withURLParam(workflowRequest("PATCH", "/api/issue-workflows/"+fx.workflow.ID, body), "id", fx.workflow.ID))
	}
	patch(map[string]any{"merged_status_key": "nowhere"}).Want(http.StatusBadRequest)
	patch(map[string]any{"merged_status_key": "todo"}).Want(http.StatusBadRequest)
	var kept IssueWorkflowResponse
	patch(map[string]any{"description": "an older client"}).Want(http.StatusOK).JSON(&kept)
	if kept.MergedStatusKey != fx.learn || kept.ReleasedStatusKey != "in_review" {
		t.Fatalf("lost: %+v", kept.AfterMerge)
	}
	var cleared IssueWorkflowResponse
	patch(map[string]any{"merged_status_key": "", "released_status_key": ""}).Want(http.StatusOK).JSON(&cleared)
	id, key := fx.task(t, "as before", "in_progress", nil)
	fx.report(t, 1, key+": as before", "main", "merged", mergedAt)
	fx.wantAt(t, id, "done", 0)
}

func TestAfterMergeFollowsAStatusTheDraftCreates(t *testing.T) {
	fx := newAfterMergeFixture(t, "After merge: draft", "main")
	draft := draftWriter{t: t, id: fx.workflow.ID}
	name := "Retro " + fx.repo
	steps := draftStepsForTest(fx.workflow.Steps)
	for i := range steps {
		if steps[i].StatusKey == fx.learn {
			steps[i].StatusKey, steps[i].NewStatus = "new:1", &NewWorkflowStatus{Name: name}
		}
	}
	doc := FactoryDraftDocument{Name: fx.workflow.Name, Steps: steps, BaseVersion: fx.workflow.Version}
	doc.MergedStatusKey, doc.ReleasedStatusKey = "new:1", "in_review"
	draft.save(doc, "").Want(http.StatusOK)
	var published IssueWorkflowResponse
	testutil.Call(t, testHandler.PublishIssueWorkflowDraft, draft.request("POST", "/draft/publish", map[string]any{})).Want(http.StatusOK).JSON(&published)
	t.Cleanup(func() {
		testPool.Exec(context.Background(), `DELETE FROM issue_status WHERE name = $1 AND workspace_id = $2`, name, testWorkspaceID)
	})
	if published.MergedStatusKey == "" || published.MergedStatusKey == "new:1" || published.MergedStatusKey == fx.learn {
		t.Fatalf("merged_status_key = %q, want the key of the new status", published.MergedStatusKey)
	}
	factoryStepByKey(t, published, published.MergedStatusKey)
}
