package handler

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/multica-ai/multica/server/internal/testutil"
)

// roadFixture is a project whose versions follow a studio of their own. Its
// branches, steps and roads are named like nothing the product knows.
type roadFixture struct {
	projectID string
	agentID   string
	versions  IssueWorkflowResponse
	// proof and shown are the steps of the second and the last branch.
	proof, shown string
	repo         string
	resourceID   string
}

const roadOwner = "papierfabrik"

func (fx roadFixture) roads() []map[string]any {
	return []map[string]any{
		{"key": "weit", "name": "Der lange Weg", "advised": true, "branches": []map[string]any{
			{"branch": "becken"}, {"branch": "trocken/halle", "step": fx.proof}, {"branch": "schaufenster", "step": fx.shown},
		}},
		{"key": "kurz", "branches": []map[string]any{{"branch": "becken"}, {"branch": "trocken/halle", "step": fx.proof}}},
	}
}

func newRoadFixture(t *testing.T, roads func(roadFixture) []map[string]any) roadFixture {
	t.Helper()
	if testHandler == nil {
		t.Skip("handler test fixture not initialized (no DB?)")
	}
	seedTestCatalog(t)
	suffix := uniqueSuffix(t)
	fx := roadFixture{agentID: createHandlerTestAgent(t, "Schaufensterwache "+suffix, nil)}
	t.Cleanup(func() {
		testPool.Exec(context.Background(), `DELETE FROM issue_status WHERE workspace_id = $1 AND key IN ($2, $3)`, testWorkspaceID, fx.proof, fx.shown)
	})
	fx.projectID = createWorkflowTestProject(t, "Papierfabrik "+suffix)
	t.Cleanup(func() {
		ctx := context.Background()
		for _, query := range []string{
			`DELETE FROM issue_handoff WHERE target_issue_id IN (SELECT id FROM issue WHERE project_id = $1)`,
			`DELETE FROM version_arrival WHERE project_id = $1`, `DELETE FROM project_version WHERE project_id = $1`,
		} {
			testPool.Exec(ctx, query, fx.projectID)
		}
		testPool.Exec(ctx, `DELETE FROM github_pull_request WHERE repo_owner = $1 AND repo_name LIKE $2`, roadOwner, "%"+suffix)
	})
	fx.versions = createTestWorkflowSteps(t, "Auslieferung "+suffix, []map[string]any{
		{"status_key": "todo"},
		{"new_status": map[string]any{"name": "Trocknet " + suffix, "category": "started"}},
		{"new_status": map[string]any{"name": "Hängt aus " + suffix, "category": "started"},
			"handler": map[string]any{"type": "agent", "id": fx.agentID}, "instructions": "Sieh nach."},
	})
	for _, s := range fx.versions.Steps {
		switch s.StatusKey {
		case "backlog", "todo", "done", "cancelled", "blocked":
		default:
			if fx.proof == "" {
				fx.proof = s.StatusKey
			} else {
				fx.shown = s.StatusKey
			}
		}
	}
	pipeline := createTestPipeline(t, fx.versions)
	setPipeline(t, fx.projectID, pipeline.ID).Want(http.StatusOK)
	fx.delivery(t, map[string]any{"version_workflow_id": fx.versions.ID}).Want(http.StatusOK)
	fx.repo = "bogen-" + suffix
	if roads == nil {
		roads = roadFixture.roads
	}
	fx.resourceID = fx.addRepo(t, fx.repo, roads(fx))
	return fx
}

func (fx roadFixture) delivery(t *testing.T, body map[string]any) *testutil.Response {
	t.Helper()
	return testutil.Call(t, testHandler.SetProjectDelivery,
		withURLParam(workflowRequest("PUT", "/api/projects/"+fx.projectID+"/delivery", body), "id", fx.projectID))
}

func (fx roadFixture) addRepo(t *testing.T, repo string, roads []map[string]any) string {
	t.Helper()
	ref := map[string]any{"url": "git@github.com:" + roadOwner + "/" + repo + ".git"}
	if roads != nil {
		ref["release_roads"] = roads
	}
	var out struct {
		ID string `json:"id"`
	}
	testutil.Call(t, testHandler.CreateProjectResource, withURLParam(workflowRequest("POST", "/api/projects/"+fx.projectID+"/resources",
		map[string]any{"resource_type": "github_repo", "resource_ref": ref}), "id", fx.projectID)).Want(http.StatusCreated).JSON(&out)
	// The merges below have fixed dates; the roads were named before them.
	dbfx.Exec(t, `UPDATE project_resource SET release_roads_since = $1, release_branch_since = $1 WHERE id = $2`, openedAt, out.ID)
	return out.ID
}

// merge is a merged pull request as a machine reports it, minute after the
// roads were named.
type merge struct {
	repo       string
	number     int
	title      string
	head, base string
	minute     int
	body       string
}

func minuteAt(minute int) string {
	start, _ := time.Parse(time.RFC3339, openedAt)
	return start.Add(time.Duration(minute) * time.Minute).Format(time.RFC3339)
}

func (fx roadFixture) request(merges ...merge) *http.Request {
	items := make([]map[string]any, len(merges))
	for i, m := range merges {
		if m.repo == "" {
			m.repo = fx.repo
		}
		items[i] = map[string]any{
			"repo_owner": roadOwner, "repo_name": m.repo, "number": m.number, "title": m.title, "state": "merged", "merged": true,
			"html_url":   "https://example.com/" + strconv.Itoa(m.number),
			"created_at": "2026-12-19T18:00:00Z", "updated_at": minuteAt(m.minute), "merged_at": minuteAt(m.minute),
			"branch": m.head, "base_branch": m.base, "body": m.body,
		}
	}
	return withURLParam(newLocalPRDaemonRequest("POST", "/api/daemon/workspaces/"+testWorkspaceID+"/github/sync-prs",
		map[string]any{"pull_requests": items}, testWorkspaceID, "daemon-roads", testUserID), "workspaceId", testWorkspaceID)
}

func (fx roadFixture) merge(t *testing.T, merges ...merge) {
	t.Helper()
	for _, m := range merges {
		testutil.Call(t, testHandler.SyncDaemonGitHubPRs, fx.request(m)).Want(http.StatusOK)
	}
}

func (fx roadFixture) task(t *testing.T, title string) (id, identifier string) {
	t.Helper()
	id = createFactoryIssueForTest(t, fx.projectID, title, "todo", nil)
	var issue IssueResponse
	testutil.Call(t, testHandler.GetIssue, linkRequest(id, "", "GET", nil)).Want(http.StatusOK).JSON(&issue)
	return id, issue.Identifier
}

func (fx roadFixture) read(t *testing.T) projectVersionsResponse {
	t.Helper()
	var out projectVersionsResponse
	testutil.Call(t, testHandler.GetProjectVersions, withURLParam(workflowRequest("GET", "/api/projects/"+fx.projectID+"/versions", nil), "id", fx.projectID)).
		Want(http.StatusOK).JSON(&out)
	return out
}

func (fx roadFixture) prepare(t *testing.T, body map[string]any) *testutil.Response {
	t.Helper()
	return testutil.Call(t, testHandler.PrepareVersion,
		withURLParam(workflowRequest("POST", "/api/projects/"+fx.projectID+"/versions", body), "id", fx.projectID))
}

func (fx roadFixture) written(t *testing.T) string {
	t.Helper()
	var out string
	dbfx.QueryRow(t, `SELECT concat_ws(' ',
		(SELECT count(*) FROM issue WHERE project_id = $1),
		(SELECT count(*) FROM project_version WHERE project_id = $1),
		(SELECT count(*) FROM version_arrival WHERE project_id = $1),
		(SELECT count(*) FROM issue_handoff h JOIN issue i ON i.id = h.target_issue_id WHERE i.project_id = $1),
		(SELECT string_agg(status || ':' || revision::text, ',' ORDER BY id) FROM issue WHERE project_id = $1))`, fx.projectID).Scan(&out)
	return out
}

func pullNumbers(pulls []VersionPull) string {
	out := make([]string, len(pulls))
	for i, pr := range pulls {
		out[i] = strconv.Itoa(int(pr.Number))
	}
	return strings.Join(out, ",")
}

func arrivalsOf(arrivals []versionArrivalResponse) string {
	out := make([]string, len(arrivals))
	for i, a := range arrivals {
		out[i] = fmt.Sprintf("%s#%d", a.Branch, a.PRNumber)
		if len(a.SkippedBranches) > 0 {
			out[i] += "!" + strings.Join(a.SkippedBranches, "+")
		}
		if a.RevertedByNumber != nil {
			out[i] += "~" + strconv.Itoa(int(*a.RevertedByNumber))
		}
	}
	return strings.Join(out, " ")
}

func TestVersionGoesDownItsRoad(t *testing.T) {
	fx := newRoadFixture(t, nil)
	a, aKey := fx.task(t, "Papier schöpfen")
	b, bKey := fx.task(t, "Papier färben")
	fx.merge(t,
		merge{number: 1, title: "Schöpfen " + aKey, head: "f/1", base: "becken", minute: 1},
		merge{number: 2, title: "Aufräumen", head: "f/2", base: "becken", minute: 2},
	)

	// How far the first branch is ahead can be read; that creates nothing.
	before := fx.written(t)
	read := fx.read(t)
	if len(read.Repositories) != 1 || len(read.Versions) != 0 || read.Repositories[0].OpenVersion != nil || fx.written(t) != before {
		t.Fatalf("read = %+v, written %s -> %s", read, before, fx.written(t))
	}
	waiting := read.Repositories[0].Waiting
	if len(waiting) != 2 || waiting[0].From != "becken" || waiting[0].To != "schaufenster" || waiting[1].To != "trocken/halle" ||
		pullNumbers(waiting[0].PullRequests) != "1,2" || len(waiting[0].Tasks) != 1 || waiting[0].Tasks[0].ID != a {
		t.Fatalf("waiting = %+v", waiting)
	}

	// Prepared on the advised road, in the studio the project chose.
	var got prepareVersionResponse
	fx.prepare(t, map[string]any{"title": "Bogen eins"}).Want(http.StatusCreated).JSON(&got)
	version := got.Issue.ID
	if !got.Created || got.Issue.Title != "Bogen eins" || got.Issue.Status != "todo" || got.Issue.WorkflowID == nil || *got.Issue.WorkflowID != fx.versions.ID ||
		got.Version.Road.Key != "weit" || got.Version.Origin != "prepared" {
		t.Fatalf("prepared = %+v", got)
	}
	if len(got.Version.Tasks) != 1 || got.Version.Tasks[0].Issue.ID != a || !slices.Equal(got.Version.Tasks[0].PullRequests, []int32{1}) ||
		pullNumbers(got.Version.OtherPullRequests) != "2" {
		t.Fatalf("takes = %+v", got.Version)
	}
	// Twice is once; another road waits for this one.
	var again prepareVersionResponse
	fx.prepare(t, nil).Want(http.StatusOK).JSON(&again)
	if again.Created || again.Issue.ID != version {
		t.Fatalf("again = %+v", again)
	}
	var open map[string]any
	fx.prepare(t, map[string]any{"road_key": "kurz"}).Want(http.StatusConflict).JSON(&open)
	if open["code"] != "version_open" || open["version"] == nil {
		t.Fatalf("other road = %v", open)
	}

	// Work that gathers before it leaves comes along.
	fx.merge(t, merge{number: 3, title: "Färben " + bKey, head: "f/3", base: "becken", minute: 3})
	if v := fx.read(t).Versions[0]; pullNumbers(v.PullRequests) != "1,2,3" || len(v.Tasks) != 2 {
		t.Fatalf("refreshed = %+v", v)
	}

	// Each arrival moves the version's task, never the tasks in it, even when
	// the promotion names them.
	carried := func() string {
		var out string
		dbfx.QueryRow(t, `SELECT string_agg(status || ':' || revision::text, ',' ORDER BY id) FROM issue WHERE id = ANY($1::uuid[])`, []string{a, b}).Scan(&out)
		return out
	}
	tasks := carried()
	promotion := merge{number: 4, title: "Bogen", body: "Closes " + aKey + ", " + bKey, head: "becken", base: "trocken/halle", minute: 4}
	fx.merge(t, promotion)
	if s := issueStatusForTest(t, version); s != fx.proof {
		t.Fatalf("version at %q, want %q", s, fx.proof)
	}
	if strings.Split(tasks, ":")[0] != strings.Split(carried(), ":")[0] || !slices.Equal(statusesOf(tasks), statusesOf(carried())) {
		t.Errorf("the tasks moved: %s -> %s", tasks, carried())
	}
	// Seen again, from another machine or after someone moved the task back.
	setStatus(t, version, "todo")
	fx.merge(t, promotion)
	if v := fx.read(t).Versions[0]; arrivalsOf(v.Arrivals) != "trocken/halle#4" || issueStatusForTest(t, version) != "todo" {
		t.Fatalf("arrivals = %s at %s", arrivalsOf(v.Arrivals), issueStatusForTest(t, version))
	}

	// Work merged after it left is for the next one.
	fx.merge(t,
		merge{number: 5, title: "Später", head: "f/5", base: "becken", minute: 5},
		merge{number: 6, title: "Aushang", head: "trocken/halle", base: "schaufenster", minute: 6},
	)
	read = fx.read(t)
	v := read.Versions[0]
	if arrivalsOf(v.Arrivals) != "trocken/halle#4 schaufenster#6" || pullNumbers(v.PullRequests) != "1,2,3" || v.ReleasedAt == nil ||
		issueStatusForTest(t, version) != fx.shown || read.Repositories[0].OpenVersion != nil {
		t.Fatalf("released = %+v at %s", v, issueStatusForTest(t, version))
	}
	if got := pullNumbers(read.Repositories[0].Waiting[0].PullRequests); got != "5" {
		t.Errorf("waiting after the version = %s, want 5", got)
	}
	// The step of the last branch hands over, and starts its run once.
	if n := countLinkRows(t, `SELECT count(*) FROM agent_task_queue WHERE issue_id = $1 AND agent_id = $2`, version, fx.agentID); n != 1 {
		t.Errorf("runs of the last step = %d, want 1", n)
	}

	// Both ways: the version says what it takes, the task which version took it.
	var of struct {
		Version    *versionResponse  `json:"version"`
		IncludedIn []handoffIssueRef `json:"included_in"`
	}
	testutil.Call(t, testHandler.GetIssueVersion, linkRequest(a, "/version", "GET", nil)).Want(http.StatusOK).JSON(&of)
	if of.Version != nil || len(of.IncludedIn) != 1 || of.IncludedIn[0].ID != version {
		t.Errorf("task's versions = %+v", of)
	}
	testutil.Call(t, testHandler.GetIssueVersion, linkRequest(version, "/version", "GET", nil)).Want(http.StatusOK).JSON(&of)
	if of.Version == nil || len(of.Version.Tasks) != 2 {
		t.Errorf("version = %+v", of.Version)
	}
	if p := pathOf(readHandoffs(t, a)); p != "self:"+a+" after:"+version {
		t.Errorf("path = %q", p)
	}
}

func statusesOf(rows string) []string {
	out := strings.Split(rows, ",")
	for i := range out {
		out[i], _, _ = strings.Cut(out[i], ":")
	}
	return out
}

func TestVersionNobodyPreparedIsMadeOnce(t *testing.T) {
	fx := newRoadFixture(t, nil)
	fx.merge(t, merge{number: 1, title: "Schöpfen", head: "f/1", base: "becken", minute: 1})
	var wg sync.WaitGroup
	for range 6 {
		wg.Go(func() {
			testHandler.SyncDaemonGitHubPRs(httptest.NewRecorder(), fx.request(merge{number: 2, title: "Alles hinaus", head: "becken", base: "schaufenster", minute: 2}))
		})
	}
	wg.Wait()
	read := fx.read(t)
	if len(read.Versions) != 1 {
		t.Fatalf("versions = %+v", read.Versions)
	}
	v := read.Versions[0]
	// The middle branch of this road was not optional: the jump is written down.
	if v.Origin != "arrival" || v.ReleasedAt == nil || arrivalsOf(v.Arrivals) != "schaufenster#2!trocken/halle" || pullNumbers(v.PullRequests) != "1" ||
		v.Issue.Title != "Alles hinaus" || v.Issue.Status != fx.shown {
		t.Fatalf("version = %+v %+v", v, v.Issue)
	}
	if n := countLinkRows(t, `SELECT count(*) FROM agent_task_queue WHERE issue_id = $1`, v.Issue.ID); n != 1 {
		t.Errorf("runs = %d, want 1", n)
	}
}

func TestVersionPreparedTwiceAtOnceIsOne(t *testing.T) {
	fx := newRoadFixture(t, nil)
	fx.prepare(t, nil).Want(http.StatusConflict)
	fx.merge(t, merge{number: 1, title: "Schöpfen", head: "f/1", base: "becken", minute: 1})
	const n = 6
	codes, ids := make([]int, n), make([]string, n)
	var wg sync.WaitGroup
	for i := range n {
		wg.Go(func() {
			rec := httptest.NewRecorder()
			testHandler.PrepareVersion(rec, withURLParam(workflowRequest("POST", "/api/projects/"+fx.projectID+"/versions", map[string]any{}), "id", fx.projectID))
			var out prepareVersionResponse
			_ = json.Unmarshal(rec.Body.Bytes(), &out)
			codes[i], ids[i] = rec.Code, out.Issue.ID
		})
	}
	wg.Wait()
	slices.Sort(codes)
	if codes[n-1] != http.StatusCreated || codes[n-2] != http.StatusOK || len(slices.Compact(ids)) != 1 {
		t.Fatalf("codes = %v, tasks = %v", codes, ids)
	}
	if c := countLinkRows(t, `SELECT count(*) FROM issue WHERE project_id = $1`, fx.projectID); c != 1 {
		t.Errorf("issues = %d, want 1", c)
	}
}

func TestVersionFailureHalfwayWritesNothing(t *testing.T) {
	fx := newRoadFixture(t, nil)
	fx.merge(t, merge{number: 1, title: "Schöpfen", head: "f/1", base: "becken", minute: 1})
	fx.prepare(t, nil).Want(http.StatusCreated)
	name := "test_arrival_fault_" + strings.ReplaceAll(fx.projectID, "-", "")
	dbfx.Exec(t, fmt.Sprintf(`CREATE FUNCTION %s() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected fault'; END $$`, name))
	t.Cleanup(func() { testPool.Exec(context.Background(), "DROP FUNCTION IF EXISTS "+name+"() CASCADE") })
	execDDL(t, fmt.Sprintf(`CREATE TRIGGER %s BEFORE INSERT ON version_arrival FOR EACH ROW WHEN (NEW.project_id = '%s'::uuid) EXECUTE FUNCTION %s()`, name, fx.projectID, name))
	before := fx.written(t)
	// The open version's arrival, and a change that would make its own.
	fx.merge(t,
		merge{number: 2, title: "Bogen", head: "becken", base: "trocken/halle", minute: 2},
		merge{number: 3, title: "Riss geflickt", head: "fix/3", base: "schaufenster", minute: 3},
	)
	if after := fx.written(t); after != before {
		t.Fatalf("written: %s -> %s", before, after)
	}
	// Heard of again, the version gets the stop it reached, once. A change that
	// went straight online is not told twice.
	testPool.Exec(context.Background(), "DROP FUNCTION "+name+"() CASCADE")
	dbfx.Exec(t, `UPDATE project_version SET created_at = $1 WHERE project_id = $2`, minuteAt(1), fx.projectID)
	again := []merge{
		{number: 2, title: "Bogen", head: "becken", base: "trocken/halle", minute: 2},
		{number: 3, title: "Riss geflickt", head: "fix/3", base: "schaufenster", minute: 3},
	}
	fx.merge(t, again...)
	read := fx.read(t)
	if len(read.Versions) != 1 || arrivalsOf(read.Versions[0].Arrivals) != "trocken/halle#2" {
		t.Fatalf("versions = %+v", read.Versions)
	}
	once := fx.written(t)
	fx.merge(t, again...)
	if after := fx.written(t); after != once {
		t.Errorf("written again: %s -> %s", once, after)
	}
}

func TestVersionHotfixAndReverts(t *testing.T) {
	fx := newRoadFixture(t, nil)
	revert := func(number int) string {
		return fmt.Sprintf("Reverts %s/%s#%d", roadOwner, strings.ToUpper(fx.repo), number)
	}
	a, aKey := fx.task(t, "Riss")
	fx.merge(t,
		merge{number: 1, title: "Eins", head: "f/1", base: "becken", minute: 1},
		merge{number: 2, title: "Zwei", head: "f/2", base: "becken", minute: 2},
		// Undone before it left, and a change undone and then given back.
		merge{number: 3, title: "Zwei zurück", head: "r/2", base: "becken", minute: 3, body: revert(2)},
		merge{number: 4, title: "Vier", head: "f/4", base: "becken", minute: 4},
		merge{number: 5, title: "Vier zurück", head: "r/4", base: "becken", minute: 5, body: revert(4)},
		merge{number: 6, title: "Doch vier", head: "r/5", base: "becken", minute: 6, body: revert(5)},
	)
	waiting := func() string {
		w := fx.read(t).Repositories[0].Waiting[0]
		return pullNumbers(w.PullRequests) + "|" + pullNumbers(w.Reverted)
	}
	if got := waiting(); got != "1,4|2" {
		t.Fatalf("waiting = %s, want 1,4|2", got)
	}

	// A hotfix goes straight to the last branch: a version of its own, that
	// takes nothing of what waits and says what it jumped over.
	fx.merge(t, merge{number: 7, title: "Riss geflickt", body: "See " + aKey, head: "fix/7", base: "schaufenster", minute: 7})
	read := fx.read(t)
	if len(read.Versions) != 1 {
		t.Fatalf("versions = %+v", read.Versions)
	}
	v := read.Versions[0]
	if v.Origin != "hotfix" || v.ReleasedAt == nil || arrivalsOf(v.Arrivals) != "schaufenster#7!trocken/halle" || pullNumbers(v.PullRequests) != "7" || v.Issue.Status != fx.shown {
		t.Fatalf("hotfix = %+v", v)
	}
	if got := waiting(); got != "1,4|2" {
		t.Errorf("waiting after the hotfix = %s", got)
	}
	_ = a
	// Bringing it back to the first branch is no work of its own.
	fx.merge(t, merge{number: 8, title: "Zurückholen", head: "schaufenster", base: "becken", minute: 8})
	if got := waiting(); got != "1,4|2" {
		t.Errorf("waiting after bringing it back = %s", got)
	}

	// The version leaves, and is undone: what it took waits again.
	fx.merge(t, merge{number: 9, title: "Hinaus", head: "becken", base: "schaufenster", minute: 9})
	if got := waiting(); got != "|" {
		t.Fatalf("waiting after the version = %s", got)
	}
	fx.merge(t, merge{number: 10, title: "Hinaus zurück", head: "r/9", base: "schaufenster", minute: 10, body: revert(9)})
	if got := waiting(); got != "1,4|2" {
		t.Errorf("waiting after undoing the version = %s", got)
	}
	read = fx.read(t)
	if len(read.Versions) != 2 || arrivalsOf(read.Versions[0].Arrivals) != "schaufenster#9!trocken/halle~10" ||
		arrivalsOf(read.Repositories[0].OtherArrivals) != "schaufenster#10!trocken/halle" {
		t.Errorf("arrivals = %s / %s", arrivalsOf(read.Versions[0].Arrivals), arrivalsOf(read.Repositories[0].OtherArrivals))
	}
}

func TestVersionMergesSeenLate(t *testing.T) {
	fx := newRoadFixture(t, func(fx roadFixture) []map[string]any {
		roads := fx.roads()[:1]
		roads[0]["branches"].([]map[string]any)[1]["optional"] = true
		return roads
	})
	fx.merge(t, merge{number: 1, title: "Eins", head: "f/1", base: "becken", minute: 1})
	var got prepareVersionResponse
	fx.prepare(t, nil).Want(http.StatusCreated).JSON(&got)
	// The last arrival is heard of before the one in the middle, which then
	// moves nothing back. Jumping an optional branch is nothing to note.
	fx.merge(t, merge{number: 4, title: "Aushang", head: "becken", base: "schaufenster", minute: 10})
	fx.merge(t, merge{number: 3, title: "Trocknen", head: "becken", base: "trocken/halle", minute: 5})
	if s := issueStatusForTest(t, got.Issue.ID); s != fx.shown {
		t.Fatalf("version at %q, want %q", s, fx.shown)
	}
	read := fx.read(t)
	if len(read.Versions) != 1 || !strings.Contains(arrivalsOf(read.Versions[0].Arrivals), "schaufenster#4") || strings.Contains(arrivalsOf(read.Versions[0].Arrivals), "!") {
		t.Fatalf("versions = %+v", read.Versions)
	}
	// Neither does it move the next version, when that one is open already.
	fx.merge(t, merge{number: 11, title: "Elf", head: "f/11", base: "becken", minute: 11})
	var next prepareVersionResponse
	fx.prepare(t, nil).Want(http.StatusCreated).JSON(&next)
	fx.merge(t, merge{number: 5, title: "Nochmal trocknen", head: "becken", base: "trocken/halle", minute: 6})
	if s := issueStatusForTest(t, next.Issue.ID); s != "todo" {
		t.Errorf("the next version moved to %q", s)
	}
	setStatus(t, next.Issue.ID, "cancelled")
	// A change that had come along, heard of after the version left.
	fx.merge(t, merge{number: 2, title: "Zwei", head: "f/2", base: "becken", minute: 2})
	if v := fx.read(t).Versions[1]; v.Issue.ID != got.Issue.ID || pullNumbers(v.PullRequests) != "1,2" || len(v.Arrivals) != 3 {
		t.Errorf("the version takes %s, want 1,2", pullNumbers(v.PullRequests))
	}
	// A merge from before the roads were named is history.
	before := fx.written(t)
	fx.merge(t, merge{number: 9, title: "Uralt", head: "becken", base: "schaufenster", minute: -60})
	if after := fx.written(t); after != before {
		t.Errorf("written: %s -> %s", before, after)
	}
}

// The first version after the roads are named starts at the last promotion
// known from before, also when only a hotfix was recorded since.
func TestVersionStartsAfterTheLastKnownPromotion(t *testing.T) {
	fx := newRoadFixture(t, nil)
	fx.merge(t,
		merge{number: 1, title: "Uralt", head: "f/1", base: "becken", minute: -90},
		merge{number: 2, title: "Früher", head: "becken", base: "schaufenster", minute: -60},
		merge{number: 3, title: "Flicken", head: "fix/3", base: "schaufenster", minute: 1},
		merge{number: 4, title: "Neu", head: "f/4", base: "becken", minute: 2},
	)
	if got := pullNumbers(fx.read(t).Repositories[0].Waiting[0].PullRequests); got != "4" {
		t.Errorf("waiting = %s, want 4", got)
	}
}

func TestVersionsOfTwoRepositories(t *testing.T) {
	// Two branches and seven, in one project.
	fx := newRoadFixture(t, func(fx roadFixture) []map[string]any {
		return []map[string]any{{"key": "direkt", "branches": []map[string]any{{"branch": "ébauche"}, {"branch": "公開", "step": fx.shown}}}}
	})
	branches := []map[string]any{{"branch": "s0"}}
	for i := 1; i < 7; i++ {
		branches = append(branches, map[string]any{"branch": fmt.Sprintf("s%d", i)})
	}
	branches[6]["step"] = fx.shown
	second := "zweite-" + strings.TrimPrefix(fx.repo, "bogen-")
	fx.addRepo(t, second, []map[string]any{{"key": "lang", "branches": branches}})
	fx.merge(t,
		merge{number: 1, title: "Eins", head: "f/1", base: "ébauche", minute: 1},
		merge{repo: second, number: 1, title: "Auch eins", head: "f/1", base: "s0", minute: 1},
	)
	var out map[string]any
	fx.prepare(t, nil).Want(http.StatusBadRequest).JSON(&out)
	if out["code"] != "repository_required" {
		t.Fatalf("code = %v", out["code"])
	}
	var one, two prepareVersionResponse
	fx.prepare(t, map[string]any{"repository": roadOwner + "/" + fx.repo}).Want(http.StatusCreated).JSON(&one)
	fx.prepare(t, map[string]any{"repository": strings.ToUpper(roadOwner + "/" + second)}).Want(http.StatusCreated).JSON(&two)
	for i := 1; i < 7; i++ {
		fx.merge(t, merge{repo: second, number: 1 + i, title: "Weiter", head: fmt.Sprintf("s%d", i-1), base: fmt.Sprintf("s%d", i), minute: 1 + i})
		want := "todo"
		if i == 6 {
			want = fx.shown
		}
		if s := issueStatusForTest(t, two.Issue.ID); s != want {
			t.Fatalf("after s%d the version is at %q, want %q", i, s, want)
		}
	}
	if s := issueStatusForTest(t, one.Issue.ID); s != "todo" {
		t.Errorf("the other repository's version moved to %q", s)
	}
	for _, v := range fx.read(t).Versions {
		if want := map[string]int{one.Issue.ID: 0, two.Issue.ID: 6}[v.Issue.ID]; len(v.Arrivals) != want {
			t.Errorf("%s has %d arrivals, want %d", v.Repository, len(v.Arrivals), want)
		}
	}
}

func TestVersionSettingsAreChecked(t *testing.T) {
	fx := newRoadFixture(t, nil)
	put := func(ref map[string]any) *testutil.Response {
		ref["url"] = "git@github.com:" + roadOwner + "/" + fx.repo + ".git"
		req := workflowRequest("PUT", "/api/projects/"+fx.projectID+"/resources/"+fx.resourceID, map[string]any{"resource_ref": ref})
		return testutil.Call(t, testHandler.UpdateProjectResource, withURLParams(req, "id", fx.projectID, "resourceId", fx.resourceID))
	}
	stored := func() (ref githubRepoRef) {
		var raw []byte
		dbfx.QueryRow(t, `SELECT resource_ref FROM project_resource WHERE id = $1`, fx.resourceID).Scan(&raw)
		_ = json.Unmarshal(raw, &ref)
		return ref
	}
	// An older client does not know of roads and does not lose them; the
	// branch the release line reads says the same.
	put(map[string]any{"default_branch_hint": "becken"}).Want(http.StatusOK)
	if ref := stored(); len(ref.ReleaseRoads) != 2 || ref.ReleaseBranch != "schaufenster" {
		t.Fatalf("stored = %+v", ref)
	}
	road := func(branches ...map[string]any) map[string]any {
		return map[string]any{"release_roads": []map[string]any{{"key": "w", "branches": branches}}}
	}
	for name, ref := range map[string]map[string]any{
		"a branch that ends no road": {"release_branch": "becken"},
		"one branch":                 road(map[string]any{"branch": "x"}),
		"the same branch twice":      road(map[string]any{"branch": "x"}, map[string]any{"branch": "x"}),
		"a step of no workflow":      road(map[string]any{"branch": "x"}, map[string]any{"branch": "y", "step": "gibt_es_nicht"}),
		"an optional end":            road(map[string]any{"branch": "x"}, map[string]any{"branch": "y", "optional": true}),
		"a step where work gathers":  road(map[string]any{"branch": "x", "step": fx.proof}, map[string]any{"branch": "y"}),
	} {
		if code := put(ref).Want(http.StatusBadRequest); code == nil || len(stored().ReleaseRoads) != 2 {
			t.Errorf("%s was written", name)
		}
	}
	put(map[string]any{"release_roads": []any{}}).Want(http.StatusOK)
	if ref := stored(); len(ref.ReleaseRoads) != 0 {
		t.Errorf("roads not removed: %+v", ref)
	}

	// The studio of versions is one of the project's.
	var out map[string]any
	stranger := createTestWorkflowSteps(t, "Fremd "+fx.repo, statusSteps("todo"))
	fx.delivery(t, map[string]any{"version_workflow_id": stranger.ID}).Want(http.StatusBadRequest).JSON(&out)
	if out["code"] != "workflow_not_allowed" {
		t.Errorf("code = %v", out["code"])
	}
	var project ProjectResponse
	fx.delivery(t, map[string]any{"reopen_forbidden": true}).Want(http.StatusOK).JSON(&project)
	if !project.ReopenForbidden || project.VersionWorkflowID == nil || *project.VersionWorkflowID != fx.versions.ID {
		t.Errorf("a field left out was not kept: %+v", project)
	}
}

func TestVersionRights(t *testing.T) {
	fx := newRoadFixture(t, nil)
	fx.merge(t, merge{number: 1, title: "Eins", head: "f/1", base: "becken", minute: 1})
	outsider := dbfx.User(t, "Fremde", "fremde-"+workflowTestSuffix()+"@example.com")
	dbfx.Member(t, testWorkspaceID, outsider, "member")
	call := func(handler http.HandlerFunc, method, suffix string, body any) *testutil.Response {
		req := asUser(workflowRequest(method, "/api/projects/"+fx.projectID+suffix, body), outsider)
		return testutil.Call(t, handler, withURLParam(req, "id", fx.projectID))
	}
	// The settings are for whoever may change the project's workflow.
	call(testHandler.SetProjectDelivery, "PUT", "/delivery", map[string]any{"reopen_forbidden": true}).Want(http.StatusForbidden)
	dbfx.Exec(t, `UPDATE project SET visibility = 'private' WHERE id = $1`, fx.projectID)
	before := fx.written(t)
	call(testHandler.GetProjectVersions, "GET", "/versions", nil).Want(http.StatusNotFound)
	call(testHandler.PrepareVersion, "POST", "/versions", map[string]any{}).Want(http.StatusNotFound)
	if after := fx.written(t); after != before {
		t.Errorf("written: %s -> %s", before, after)
	}
}

func TestVersionDeletedAndArchivedEnds(t *testing.T) {
	fx := newRoadFixture(t, nil)
	task, key := fx.task(t, "Eins")
	fx.merge(t, merge{number: 1, title: "Eins " + key, head: "f/1", base: "becken", minute: 1})
	var first, second prepareVersionResponse
	fx.prepare(t, nil).Want(http.StatusCreated).JSON(&first)
	// A deleted version leaves room for another, and a deleted task its place.
	testutil.Call(t, testHandler.DeleteIssue, linkRequest(first.Issue.ID, "", "DELETE", nil)).Want(http.StatusNoContent)
	fx.prepare(t, nil).Want(http.StatusCreated).JSON(&second)
	testutil.Call(t, testHandler.DeleteIssue, linkRequest(task, "", "DELETE", nil)).Want(http.StatusNoContent)
	if v := fx.read(t).Versions; len(v) != 1 || v[0].Issue.ID != second.Issue.ID || len(v[0].Tasks) != 0 || pullNumbers(v[0].PullRequests) != "1" {
		t.Fatalf("versions = %+v", v)
	}
	// Given up: the next arrival makes its own.
	setStatus(t, second.Issue.ID, "cancelled")
	fx.merge(t, merge{number: 2, title: "Bogen", head: "becken", base: "trocken/halle", minute: 2})
	if v := fx.read(t).Versions; len(v) != 2 || v[0].Origin != "arrival" || v[0].Issue.Status != fx.proof || issueStatusForTest(t, second.Issue.ID) != "cancelled" {
		t.Fatalf("versions = %+v", v)
	}
	// An archived project takes nothing more.
	dbfx.Exec(t, `UPDATE project SET archived_at = now() WHERE id = $1`, fx.projectID)
	before := fx.written(t)
	fx.prepare(t, nil).Want(http.StatusConflict)
	fx.merge(t, merge{number: 3, title: "Aushang", head: "trocken/halle", base: "schaufenster", minute: 3})
	if after := fx.written(t); after != before {
		t.Errorf("written: %s -> %s", before, after)
	}
	dbfx.Exec(t, `UPDATE project SET archived_at = NULL WHERE id = $1`, fx.projectID)
	testutil.Call(t, testHandler.DeleteProject, withURLParam(workflowRequest("DELETE", "/api/projects/"+fx.projectID, nil), "id", fx.projectID)).Want(http.StatusNoContent)
	if n := countLinkRows(t, `SELECT (SELECT count(*) FROM project_version WHERE project_id = $1) + (SELECT count(*) FROM version_arrival WHERE project_id = $1)`, fx.projectID); n != 0 {
		t.Errorf("rows of a deleted project = %d", n)
	}
}

// The card the release line makes for a promotion is the version's task: the
// two never stand side by side.
func TestVersionTakesTheReleaseLinesCard(t *testing.T) {
	fx := newRoadFixture(t, nil)
	card := createFactoryIssueForTest(t, fx.projectID, "Karte", "todo", map[string]any{"workflow_id": fx.versions.ID})
	metadata, _ := json.Marshal(map[string]string{"promotion": roadOwner + "/" + fx.repo + " becken trocken/halle"})
	dbfx.Exec(t, `UPDATE issue SET metadata = $2 WHERE id = $1`, card, metadata)
	fx.merge(t,
		merge{number: 1, title: "Eins", head: "f/1", base: "becken", minute: 1},
		merge{number: 2, title: "Bogen", head: "becken", base: "trocken/halle", minute: 2},
	)
	v := fx.read(t).Versions
	if len(v) != 1 || v[0].Issue.ID != card || v[0].Origin != "card" || arrivalsOf(v[0].Arrivals) != "trocken/halle#2" || issueStatusForTest(t, card) != fx.proof {
		t.Fatalf("versions = %+v at %s", v, issueStatusForTest(t, card))
	}
}

// A studio taken out of the pipeline does not lose the arrival.
func TestVersionWhoseStudioIsGone(t *testing.T) {
	fx := newRoadFixture(t, nil)
	dbfx.Exec(t, `UPDATE project SET pipeline_workflow_id = NULL WHERE id = $1`, fx.projectID)
	fx.merge(t, merge{number: 1, title: "Hinaus", head: "becken", base: "schaufenster", minute: 1})
	v := fx.read(t).Versions
	if len(v) != 1 || arrivalsOf(v[0].Arrivals) != "schaufenster#1!trocken/halle" || v[0].Issue.Status != "todo" {
		t.Fatalf("versions = %+v", v)
	}
}
