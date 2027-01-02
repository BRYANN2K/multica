package handler

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"

	"github.com/jackc/pgx/v5"
	"github.com/multica-ai/multica/server/internal/testutil"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
)

// handoffStudio is one studio of a test pipeline: its own names, its own agent
// on the first step, and the status a passed task takes.
type handoffStudio struct {
	workflow IssueWorkflowResponse
	agentID  string
	working  string
	// handed is empty when a passed task stays where it is.
	handed string
}

type studioLineFixture struct {
	projectID string
	pipeline  IssueWorkflowResponse
	studios   []handoffStudio
}

// Names of a workspace that shares nothing with the product's own words.
var handoffStudioNames = []string{"Überlegung", "Zeichenraum", "工房", "Essai à blanc", "Muelle", "Полигон", "실험실"}

// newStudioLine is a project with a pipeline of n studios. Every second
// studio ends a passed task on a status of its own, the others on done, and the
// last one names none.
func newStudioLine(t *testing.T, n int) studioLineFixture {
	t.Helper()
	if testHandler == nil {
		t.Skip("handler test fixture not initialized (no DB?)")
	}
	seedTestCatalog(t)
	suffix := workflowTestSuffix()
	suffix = suffix[len(suffix)-10:]
	fx := studioLineFixture{projectID: createWorkflowTestProject(t, "Werkstatt "+suffix)}
	var statuses []string
	t.Cleanup(func() {
		testPool.Exec(context.Background(), `DELETE FROM issue_status WHERE workspace_id = $1 AND key = ANY($2)`, testWorkspaceID, statuses)
	})
	t.Cleanup(func() {
		ctx := context.Background()
		testPool.Exec(ctx, `DELETE FROM issue_handoff WHERE target_issue_id IN (SELECT id FROM issue WHERE project_id = $1)`, fx.projectID)
	})
	var children []IssueWorkflowResponse
	for i := range n {
		name := fmt.Sprintf("%s %d %s", handoffStudioNames[i%len(handoffStudioNames)], i, suffix)
		studio := handoffStudio{agentID: createHandlerTestAgent(t, "Werker "+name, nil)}
		steps := []map[string]any{
			{"status_key": "backlog"},
			{"status_key": "todo", "handler": map[string]any{"type": "agent", "id": studio.agentID}, "instructions": "Fang an."},
			{"new_status": map[string]any{"name": "Arbeit " + name, "category": "started"}},
			{"new_status": map[string]any{"name": "Fertig " + name, "category": []string{"started", "done"}[(i/2)%2]}},
		}
		created := createTestWorkflowSteps(t, name, steps)
		for _, s := range created.Steps {
			switch s.StatusKey {
			case "backlog", "todo", "done", "cancelled", "blocked":
			default:
				if studio.working == "" {
					studio.working = s.StatusKey
				} else {
					studio.handed = s.StatusKey
				}
				statuses = append(statuses, s.StatusKey)
			}
		}
		switch {
		case i == n-1 && n > 1:
			studio.handed = ""
		case i%2 == 0:
		default:
			studio.handed = "done"
		}
		patch := map[string]any{
			"handed_status_key": studio.handed,
			"contract_fields":   []map[string]any{{"key": "wette", "name": "Wette", "source": "screens"}, {"key": "frist", "name": "締め切り"}},
		}
		testutil.Call(t, testHandler.UpdateIssueWorkflow, withURLParam(workflowRequest("PATCH", "/api/issue-workflows/"+created.ID, patch), "id", created.ID)).
			Want(http.StatusOK).JSON(&studio.workflow)
		fx.studios = append(fx.studios, studio)
		children = append(children, studio.workflow)
	}
	// The order of the pipeline is the fixture's own.
	fx.pipeline = createTestPipeline(t, children...)
	setPipeline(t, fx.projectID, fx.pipeline.ID).Want(http.StatusOK)
	return fx
}

// task creates a task in a studio, assigned to nobody so that nothing runs.
func (fx studioLineFixture) task(t *testing.T, studio int, title string, extra map[string]any) string {
	t.Helper()
	body := map[string]any{
		"title": title, "project_id": fx.projectID, "workflow_id": fx.studios[studio].workflow.ID,
		"status": fx.studios[studio].working,
	}
	for k, v := range extra {
		body[k] = v
	}
	var issue IssueResponse
	testutil.Call(t, testHandler.CreateIssue, newRequest("POST", "/api/issues?workspace_id="+testWorkspaceID, body)).
		Want(http.StatusCreated).JSON(&issue)
	return issue.ID
}

func linkRequest(issueID, suffix, method string, body any) *http.Request {
	return withURLParam(newRequest(method, "/api/issues/"+issueID+suffix+"?workspace_id="+testWorkspaceID, body), "id", issueID)
}

func passTask(t *testing.T, issueID string, body map[string]any) *testutil.Response {
	t.Helper()
	return testutil.Call(t, testHandler.PassIssue, linkRequest(issueID, "/handoffs", "POST", body))
}

func (fx studioLineFixture) pass(t *testing.T, issueID string, to int, extra map[string]any) handoffResult {
	t.Helper()
	body := map[string]any{"workflow_id": fx.studios[to].workflow.ID}
	for k, v := range extra {
		body[k] = v
	}
	var out handoffResult
	passTask(t, issueID, body).Want(http.StatusCreated).JSON(&out)
	return out
}

type handoffsRead struct {
	CameFrom []handoffLinkResponse `json:"came_from"`
	CameOut  []handoffLinkResponse `json:"came_out"`
	Path     []handoffPathNode     `json:"path"`
}

func readHandoffs(t *testing.T, issueID string) handoffsRead {
	t.Helper()
	var out handoffsRead
	testutil.Call(t, testHandler.ListIssueHandoffs, linkRequest(issueID, "/handoffs", "GET", nil)).Want(http.StatusOK).JSON(&out)
	return out
}

func pathOf(read handoffsRead) string {
	var out []string
	for _, n := range read.Path {
		out = append(out, n.Relation+":"+n.ID)
	}
	return strings.Join(out, " ")
}

func countLinkRows(t *testing.T, query string, args ...any) int {
	t.Helper()
	var n int
	dbfx.QueryRow(t, query, args...).Scan(&n)
	return n
}

func (fx studioLineFixture) counts(t *testing.T) string {
	t.Helper()
	var out string
	dbfx.QueryRow(t, `SELECT concat_ws(' ',
		(SELECT count(*) FROM issue WHERE project_id = $1),
		(SELECT count(*) FROM agent_task_queue q JOIN issue i ON i.id = q.issue_id WHERE i.project_id = $1),
		(SELECT count(*) FROM issue_handoff h JOIN issue i ON i.id = h.target_issue_id WHERE i.project_id = $1),
		(SELECT string_agg(status || ':' || revision::text, ',' ORDER BY id) FROM issue WHERE project_id = $1),
		(SELECT issue_counter FROM workspace WHERE id = $2))`, fx.projectID, testWorkspaceID).Scan(&out)
	return out
}

func TestPassTaskToAnotherStudio(t *testing.T) {
	for _, n := range []int{2, 7} {
		t.Run(fmt.Sprint(n), func(t *testing.T) {
			fx := newStudioLine(t, n)
			from, to := fx.studios[0], fx.studios[n-1]
			labelID := dbfx.Insert(t, "issue_label", testutil.Cols{"workspace_id": testWorkspaceID, "name": "Etikett " + workflowTestSuffix(), "color": "#123456"})
			source := fx.task(t, 0, "Ein Boot aus Papier", map[string]any{
				"description": "- **AC-1** Es schwimmt.\n- **AC-2** Es bleibt trocken.\n\n## Papier {#papier}\n\n> Objection 1 (open) **Ada**: wird nass\n\n> Objection 2 (settled) **Ada**: egal", "priority": "high", "label_ids": []string{labelID},
			})
			contract := map[string]any{
				"criteria":    []map[string]any{{"number": "AC-1", "text": "Es schwimmt.", "result": "pass"}, {"number": "AC-2", "text": "Es bleibt trocken."}},
				"decided":     []string{"Nur Papier."},
				"links":       []map[string]any{{"label": "Skizze", "url": "https://example.com/skizze"}},
				"fields":      map[string]string{"frist": "bald", "wette": "klein"},
				"not_checked": []string{"Bei Sturm."},
			}
			got := fx.pass(t, source, n-1, map[string]any{"contract": contract})
			if !got.Created || got.Issue.Status != "todo" || got.Issue.Title != "Ein Boot aus Papier" || got.Issue.Priority != "high" ||
				got.Issue.AssigneeID == nil || *got.Issue.AssigneeID != to.agentID {
				t.Fatalf("new task = %+v", got.Issue)
			}
			if got.Issue.Description == nil || !strings.Contains(*got.Issue.Description, "**AC-2**") {
				t.Errorf("the description did not come along: %v", got.Issue.Description)
			}
			if c := countLinkRows(t, `SELECT count(*) FROM issue_to_label WHERE issue_id = $1 AND label_id = $2`, got.Issue.ID, labelID); c != 1 {
				t.Errorf("labels copied = %d", c)
			}
			// The new task starts its step's handler as any new task does.
			if c := countLinkRows(t, `SELECT count(*) FROM agent_task_queue WHERE issue_id = $1 AND agent_id = $2`, got.Issue.ID, to.agentID); c != 1 {
				t.Errorf("runs of the first step = %d, want 1", c)
			}
			// The old task ends on the status its workflow names.
			if s := issueStatusForTest(t, source); s != from.handed {
				t.Errorf("source status = %q, want %q", s, from.handed)
			}

			link := got.Link
			if link.Kind != "passed" || link.SourceIssueID == nil || *link.SourceIssueID != source || link.TargetIssueID != got.Issue.ID ||
				link.ActorType != "member" || link.ActorID == nil || *link.ActorID != testUserID || link.CreatedAt == "" {
				t.Fatalf("link = %+v", link)
			}
			if link.FromStudio == nil || link.FromStudio.WorkflowID != from.workflow.ID || link.FromStudio.Name == "" || link.FromStudio.StepKey == "" ||
				link.ToStudio == nil || link.ToStudio.WorkflowID != to.workflow.ID || link.ToStudio.WorkflowName != to.workflow.Name {
				t.Errorf("studios = %+v -> %+v", link.FromStudio, link.ToStudio)
			}
			c := link.Contract
			if c == nil || c.SchemaVersion != 1 || len(c.Criteria) != 2 || c.Criteria[1].Number != "AC-2" || c.Criteria[0].Result != "pass" ||
				len(c.Decided) != 1 || len(c.NotChecked) != 1 || len(c.Links) != 1 ||
				len(c.Contested) != 1 || c.Contested[0] != (ContractObjection{Section: "Papier", By: "Ada", Text: "wird nass"}) {
				t.Fatalf("contract = %+v", c)
			}
			// Fields come in the workflow's order, with the names they had.
			if len(c.Fields) != 2 || c.Fields[0] != (ContractFieldValue{Key: "wette", Name: "Wette", Value: "klein"}) || c.Fields[1].Name != "締め切り" {
				t.Errorf("fields = %+v", c.Fields)
			}

			// A retry, the same act from another machine: the same task.
			var again handoffResult
			passTask(t, source, map[string]any{"workflow_id": to.workflow.ID, "title": "Andere Worte"}).Want(http.StatusOK).JSON(&again)
			if again.Created || again.Issue.ID != got.Issue.ID || again.Link.ID != got.Link.ID {
				t.Fatalf("retry = %+v", again)
			}

			fromSource, fromTarget := readHandoffs(t, source), readHandoffs(t, got.Issue.ID)
			if len(fromSource.CameOut) != 1 || len(fromSource.CameFrom) != 0 || len(fromTarget.CameFrom) != 1 || len(fromTarget.CameOut) != 0 {
				t.Fatalf("links = %+v / %+v", fromSource, fromTarget)
			}
			if pathOf(fromSource) != "self:"+source+" after:"+got.Issue.ID || pathOf(fromTarget) != "before:"+source+" self:"+got.Issue.ID {
				t.Errorf("paths = %q / %q", pathOf(fromSource), pathOf(fromTarget))
			}
			if w := fromTarget.Path[0].WorkflowID; w == nil || *w != from.workflow.ID {
				t.Errorf("path studio = %v", w)
			}
			// The contract is kept as it left: editing the source changes nothing.
			testutil.Call(t, testHandler.UpdateIssue, linkRequest(source, "", "PUT", map[string]any{"title": "Umbenannt"})).Want(http.StatusOK)
			if kept := readHandoffs(t, got.Issue.ID).CameFrom[0].Contract; kept.Criteria[0].Text != "Es schwimmt." {
				t.Errorf("contract changed: %+v", kept)
			}

			// Criteria keep their numbers from one studio to the next, and the
			// path runs through all of them.
			if n > 2 {
				next := fx.pass(t, got.Issue.ID, 1, nil)
				if c := next.Link.Contract; len(c.Criteria) != 2 || c.Criteria[0].Number != "AC-1" || c.Criteria[1].Number != "AC-2" {
					t.Fatalf("inherited criteria = %+v", c)
				}
				// The last studio names no status: the task stays where it was.
				if s := issueStatusForTest(t, got.Issue.ID); s != "todo" {
					t.Errorf("a studio without a handed status moved its task to %q", s)
				}
				want := "before:" + source + " self:" + got.Issue.ID + " after:" + next.Issue.ID
				if p := pathOf(readHandoffs(t, got.Issue.ID)); p != want {
					t.Errorf("path = %q, want %q", p, want)
				}
				if p := pathOf(readHandoffs(t, next.Issue.ID)); p != "before:"+source+" before:"+got.Issue.ID+" self:"+next.Issue.ID {
					t.Errorf("path of the last = %q", p)
				}
			}
		})
	}
}

func TestPassTaskTwoAtOnceGiveOneTask(t *testing.T) {
	fx := newStudioLine(t, 2)
	source := fx.task(t, 0, "Doppelklick", nil)
	const n = 8
	var wg sync.WaitGroup
	codes, ids := make([]int, n), make([]string, n)
	for i := range n {
		wg.Go(func() {
			rec := httptest.NewRecorder()
			testHandler.PassIssue(rec, linkRequest(source, "/handoffs", "POST", map[string]any{"workflow_id": fx.studios[1].workflow.ID}))
			var out handoffResult
			_ = json.Unmarshal(rec.Body.Bytes(), &out)
			codes[i], ids[i] = rec.Code, out.Issue.ID
		})
	}
	wg.Wait()
	slices.Sort(codes)
	if codes[n-1] != http.StatusCreated || codes[n-2] != http.StatusOK {
		t.Fatalf("codes = %v, want one 201 and the rest 200", codes)
	}
	for _, id := range ids {
		if id != ids[0] || id == "" {
			t.Fatalf("tasks = %v, want one", ids)
		}
	}
	if c := countLinkRows(t, `SELECT count(*) FROM issue WHERE project_id = $1`, fx.projectID); c != 2 {
		t.Errorf("issues = %d, want 2", c)
	}
	if c := countLinkRows(t, `SELECT count(*) FROM agent_task_queue WHERE issue_id = $1`, ids[0]); c != 1 {
		t.Errorf("runs = %d, want 1", c)
	}
}

func execDDL(t *testing.T, sql string) {
	t.Helper()
	if err := testutil.ExecDDL(t.Context(), testPool, sql); err != nil {
		t.Fatal(err)
	}
}

// failHandoffInsert makes writing a link from source fail, after the task and
// the move were written in the same transaction.
func failHandoffInsert(t *testing.T, sourceID string) {
	t.Helper()
	name := "test_handoff_fault_" + strings.ReplaceAll(sourceID, "-", "")
	dbfx.Exec(t, fmt.Sprintf(`CREATE FUNCTION %s() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected fault'; END $$`, name))
	t.Cleanup(func() { testPool.Exec(context.Background(), "DROP FUNCTION IF EXISTS "+name+"() CASCADE") })
	execDDL(t, fmt.Sprintf(`CREATE TRIGGER %s BEFORE INSERT ON issue_handoff FOR EACH ROW
		WHEN (NEW.source_issue_id = '%s'::uuid) EXECUTE FUNCTION %s()`, name, sourceID, name))
}

func TestPassTaskFailureHalfwayWritesNothing(t *testing.T) {
	fx := newStudioLine(t, 2)
	source := fx.task(t, 0, "Halbwegs", nil)
	failHandoffInsert(t, source)
	before := fx.counts(t)
	passTask(t, source, map[string]any{"workflow_id": fx.studios[1].workflow.ID}).Want(http.StatusInternalServerError)
	if after := fx.counts(t); after != before {
		t.Fatalf("something was written: %s -> %s", before, after)
	}
	if s := issueStatusForTest(t, source); s != fx.studios[0].working {
		t.Errorf("source moved to %q", s)
	}
}

func TestPassTaskRefusals(t *testing.T) {
	fx := newStudioLine(t, 2)
	source := fx.task(t, 0, "Abgelehnt", nil)
	other := createTestWorkflow(t, "Anderswo "+workflowTestSuffix(), "in_progress")
	before := fx.counts(t)
	for name, tc := range map[string]struct {
		body map[string]any
		code string
		want int
	}{
		"same studio":   {map[string]any{"workflow_id": fx.studios[0].workflow.ID}, "same_studio", http.StatusConflict},
		"not a studio":  {map[string]any{"workflow_id": other.ID}, "not_a_studio", http.StatusBadRequest},
		"unknown field": {map[string]any{"contract": map[string]any{"fields": map[string]string{"nope": "x"}}}, "unknown_contract_field", http.StatusBadRequest},
		"number twice": {map[string]any{"contract": map[string]any{"criteria": []map[string]any{
			{"number": "1", "text": "eins"}, {"number": "1", "text": "zwei"}}}}, "invalid_contract", http.StatusBadRequest},
		"no number":   {map[string]any{"contract": map[string]any{"criteria": []map[string]any{{"text": "eins"}}}}, "invalid_contract", http.StatusBadRequest},
		"script link": {map[string]any{"contract": map[string]any{"links": []map[string]any{{"url": "javascript:alert(1)"}}}}, "invalid_contract", http.StatusBadRequest},
		"lane":        {map[string]any{"lane_key": "nowhere"}, "unknown_lane", http.StatusBadRequest},
	} {
		if tc.body["workflow_id"] == nil {
			tc.body["workflow_id"] = fx.studios[1].workflow.ID
		}
		var out map[string]any
		passTask(t, source, tc.body).Want(tc.want).JSON(&out)
		if out["code"] != tc.code {
			t.Errorf("%s: code = %v (%v), want %s", name, out["code"], out["error"], tc.code)
		}
	}
	plain := createWorkflowTestProject(t, "Ohne Kette "+workflowTestSuffix())
	lone := createFactoryIssueForTest(t, plain, "Allein", "todo", nil)
	var out map[string]any
	passTask(t, lone, map[string]any{"workflow_id": fx.studios[1].workflow.ID}).Want(http.StatusConflict).JSON(&out)
	if out["code"] != "no_pipeline" {
		t.Errorf("code = %v", out["code"])
	}

	// A criterion that came with a number keeps it.
	got := fx.pass(t, source, 1, map[string]any{"contract": map[string]any{"criteria": []map[string]any{{"number": "7-1", "text": "Bleibt stehen"}}}})
	passTask(t, got.Issue.ID, map[string]any{"workflow_id": fx.studios[0].workflow.ID, "contract": map[string]any{
		"criteria": []map[string]any{{"number": "7-2", "text": "bleibt   STEHEN"}},
	}}).Want(http.StatusBadRequest).JSON(&out)
	if out["code"] != "criterion_renumbered" {
		t.Errorf("code = %v", out["code"])
	}
	if c := countLinkRows(t, `SELECT count(*) FROM issue WHERE project_id = $1`, fx.projectID); c != 2 {
		t.Errorf("issues = %d after refusals (before: %s)", c, before)
	}
}

func TestPassTaskRights(t *testing.T) {
	fx := newStudioLine(t, 2)
	source := fx.task(t, 0, "Rechte", nil)
	outsider := dbfx.User(t, "Fremde", "fremde-"+workflowTestSuffix()+"@example.com")
	dbfx.Member(t, testWorkspaceID, outsider, "member")

	// The first step of the target hands to an agent only its owner may start.
	dbfx.Exec(t, `UPDATE agent SET permission_mode = 'private', visibility = 'private', owner_id = $2 WHERE id = $1`, fx.studios[1].agentID, outsider)
	dbfx.Exec(t, `DELETE FROM agent_invocation_target WHERE agent_id = $1`, fx.studios[1].agentID)
	before := fx.counts(t)
	var out map[string]any
	passTask(t, source, map[string]any{"workflow_id": fx.studios[1].workflow.ID}).Want(http.StatusForbidden).JSON(&out)
	if out["code"] != "assignee_not_allowed" || fx.counts(t) != before {
		t.Fatalf("code = %v, written: %s -> %s", out["code"], before, fx.counts(t))
	}

	// A private project is not there for someone outside it.
	dbfx.Exec(t, `UPDATE project SET visibility = 'private' WHERE id = $1`, fx.projectID)
	req := withURLParam(newRequestAs(outsider, "POST", "/api/issues/"+source+"/handoffs?workspace_id="+testWorkspaceID,
		map[string]any{"workflow_id": fx.studios[1].workflow.ID}), "id", source)
	testutil.Call(t, testHandler.PassIssue, req).Want(http.StatusNotFound)
	if fx.counts(t) != before {
		t.Fatalf("written: %s -> %s", before, fx.counts(t))
	}
}

func TestPassTaskByAnAgentKeepsItsRunRules(t *testing.T) {
	fx := newStudioLine(t, 2)
	source := fx.task(t, 0, "Vom Agenten", nil)
	agentID := fx.studios[0].agentID
	run := createHandlerTestTaskForAgentOnIssue(t, agentID, source)
	dbfx.Exec(t, `UPDATE agent_task_queue SET workflow_step = 'todo' WHERE id = $1`, run)
	asAgent := func() *http.Request {
		req := linkRequest(source, "/handoffs", "POST", map[string]any{"workflow_id": fx.studios[1].workflow.ID})
		req.Header.Set("X-Agent-ID", agentID)
		req.Header.Set("X-Task-ID", run)
		return req
	}
	// Someone moved the task since the run started: moving it is refused, and
	// nothing is created.
	before := fx.counts(t)
	var out map[string]any
	testutil.Call(t, testHandler.PassIssue, asAgent()).Want(http.StatusConflict).JSON(&out)
	if out["code"] != "workflow_step_moved" || fx.counts(t) != before {
		t.Fatalf("code = %v, written: %s -> %s", out["code"], before, fx.counts(t))
	}
	dbfx.Exec(t, `UPDATE agent_task_queue SET workflow_step = $2 WHERE id = $1`, run, fx.studios[0].working)
	var got handoffResult
	testutil.Call(t, testHandler.PassIssue, asAgent()).Want(http.StatusCreated).JSON(&got)
	var origin, originID, creator string
	dbfx.QueryRow(t, `SELECT origin_type, origin_id::text, creator_id::text FROM issue WHERE id = $1`, got.Issue.ID).Scan(&origin, &originID, &creator)
	if got.Link.ActorType != "agent" || creator != agentID || origin != "agent_create" || originID != run {
		t.Errorf("actor = %s, creator = %s, origin = %s %s", got.Link.ActorType, creator, origin, originID)
	}
}

func TestPassTaskDeletedAndArchivedEnds(t *testing.T) {
	fx := newStudioLine(t, 2)
	to := fx.studios[1]
	source := fx.task(t, 0, "Enden", nil)
	first := fx.pass(t, source, 1, nil)

	// A cancelled task releases the key, and so does a deleted one.
	testutil.Call(t, testHandler.UpdateIssue, linkRequest(first.Issue.ID, "", "PUT", map[string]any{"status": "cancelled"})).Want(http.StatusOK)
	second := fx.pass(t, source, 1, nil)
	testutil.Call(t, testHandler.DeleteIssue, linkRequest(second.Issue.ID, "", "DELETE", nil)).Want(http.StatusNoContent)
	if c := countLinkRows(t, `SELECT count(*) FROM issue_handoff WHERE target_issue_id = $1`, second.Issue.ID); c != 0 {
		t.Errorf("links of a deleted task = %d", c)
	}
	third := fx.pass(t, source, 1, map[string]any{"contract": map[string]any{"decided": []string{"bleibt"}}})
	if third.Issue.ID == second.Issue.ID || third.Issue.ID == first.Issue.ID {
		t.Fatalf("no new task: %s", third.Issue.ID)
	}

	// The source goes: what the new task received stays.
	testutil.Call(t, testHandler.DeleteIssue, linkRequest(source, "", "DELETE", nil)).Want(http.StatusNoContent)
	read := readHandoffs(t, third.Issue.ID)
	if len(read.CameFrom) != 1 || read.CameFrom[0].Source != nil || read.CameFrom[0].SourceIssueID != nil ||
		read.CameFrom[0].Contract.Decided[0] != "bleibt" || read.CameFrom[0].FromStudio == nil {
		t.Fatalf("came from = %+v", read.CameFrom)
	}
	if pathOf(read) != "self:"+third.Issue.ID {
		t.Errorf("path = %q", pathOf(read))
	}

	// An archived project takes no new task, and the old one does not move.
	kept := fx.task(t, 0, "Archiv", nil)
	dbfx.Exec(t, `UPDATE project SET archived_at = now() WHERE id = $1`, fx.projectID)
	before := fx.counts(t)
	var out map[string]any
	passTask(t, kept, map[string]any{"workflow_id": to.workflow.ID}).Want(http.StatusConflict).JSON(&out)
	if out["code"] != "project_archived" || fx.counts(t) != before {
		t.Fatalf("code = %v, written: %s -> %s", out["code"], before, fx.counts(t))
	}
}

// A client that does not know of the new workflow fields keeps them, saving
// the workflow or publishing a draft of it.
func TestPassingFieldsSurviveAnOlderClient(t *testing.T) {
	fx := newStudioLine(t, 2)
	studio := fx.studios[0]
	url := "/api/issue-workflows/" + studio.workflow.ID
	check := func(wf IssueWorkflowResponse) {
		t.Helper()
		if wf.HandedStatusKey != studio.handed || len(wf.ContractFields) != 2 || wf.ContractFields[0].Source != "screens" {
			t.Fatalf("handed = %q, fields = %+v", wf.HandedStatusKey, wf.ContractFields)
		}
	}
	var updated IssueWorkflowResponse
	testutil.Call(t, testHandler.UpdateIssueWorkflow, withURLParam(workflowRequest("PATCH", url, map[string]any{
		"name": studio.workflow.Name + " neu",
	}), "id", studio.workflow.ID)).Want(http.StatusOK).JSON(&updated)
	check(updated)
	steps := []map[string]any{}
	for _, s := range updated.Steps {
		steps = append(steps, map[string]any{"status_key": s.StatusKey, "handler": s.Handler, "instructions": s.Instructions})
	}
	testutil.Call(t, testHandler.SaveIssueWorkflowDraft, withURLParam(workflowRequest("PUT", url+"/draft", map[string]any{
		"name": updated.Name, "description": "", "steps": steps,
	}), "id", studio.workflow.ID)).Want(http.StatusOK)
	testutil.Call(t, testHandler.PublishIssueWorkflowDraft, withURLParam(workflowRequest("POST", url+"/draft/publish", nil), "id", studio.workflow.ID)).
		Want(http.StatusOK).JSON(&updated)
	check(updated)

	for _, bad := range []string{"todo", "backlog", "blocked", "nowhere"} {
		testutil.Call(t, testHandler.UpdateIssueWorkflow, withURLParam(workflowRequest("PATCH", url, map[string]any{
			"handed_status_key": bad,
		}), "id", studio.workflow.ID)).Want(http.StatusBadRequest)
	}
	var cleared IssueWorkflowResponse
	testutil.Call(t, testHandler.UpdateIssueWorkflow, withURLParam(workflowRequest("PATCH", url, map[string]any{
		"handed_status_key": "", "contract_fields": []any{},
	}), "id", studio.workflow.ID)).Want(http.StatusOK).JSON(&cleared)
	if cleared.HandedStatusKey != "" || len(cleared.ContractFields) != 0 {
		t.Errorf("not cleared: %+v", cleared.Passing)
	}
}

// countingDB counts the reads of task paths.
type countingDB struct {
	db.DBTX
	paths atomic.Int32
}

func (c *countingDB) Query(ctx context.Context, query string, args ...any) (pgx.Rows, error) {
	if strings.Contains(query, "name: ListIssueHandoffPaths") {
		c.paths.Add(1)
	}
	return c.DBTX.Query(ctx, query, args...)
}

// The lists of a studio carry each task's path, read once for the page.
func TestStudioListsCarryThePathInOneRead(t *testing.T) {
	fx := newStudioLine(t, 2)
	to := fx.studios[1].workflow.ID
	sources := map[string]string{}
	for i := range 3 {
		source := fx.task(t, 0, fmt.Sprintf("Blatt %d", i), nil)
		sources[fx.pass(t, source, 1, nil).Issue.ID] = source
	}
	alone := fx.task(t, 1, "Allein", nil)

	counter := &countingDB{DBTX: testPool}
	h := *testHandler
	h.Queries = db.New(counter)
	check := func(tasks []factoryTaskResponse) {
		t.Helper()
		if len(tasks) != 4 {
			t.Fatalf("tasks = %d, want 4", len(tasks))
		}
		for _, task := range tasks {
			if task.ID == alone {
				if task.Path == nil || len(task.Path) != 0 {
					t.Errorf("a task never passed has the path %+v", task.Path)
				}
				continue
			}
			if p := pathOf(handoffsRead{Path: task.Path}); p != "before:"+sources[task.ID]+" self:"+task.ID {
				t.Errorf("path = %q", p)
			}
		}
		if n := counter.paths.Swap(0); n != 1 {
			t.Errorf("paths were read %d times, want once", n)
		}
	}
	request := func(suffix string) *http.Request {
		return withURLParam(newRequest("GET", "/api/issue-workflows/"+to+suffix+"&workspace_id="+testWorkspaceID+"&project_id="+fx.projectID, nil), "id", to)
	}
	var page struct {
		Tasks []factoryTaskResponse `json:"tasks"`
	}
	testutil.Call(t, h.ListFactoryTasks, request("/tasks?limit=50")).Want(http.StatusOK).JSON(&page)
	check(page.Tasks)
	var live struct {
		Steps []factoryStepLiveResponse `json:"steps"`
	}
	testutil.Call(t, h.GetFactoryLive, request("/live?per_step=10")).Want(http.StatusOK).JSON(&live)
	var shown []factoryTaskResponse
	for _, step := range live.Steps {
		shown = append(shown, step.Tasks...)
	}
	check(shown)
}

func TestListPassedIssues(t *testing.T) {
	fx := newStudioLine(t, 3)
	first := fx.task(t, 0, "Ein Drachen", nil)
	second := fx.pass(t, first, 1, map[string]any{"title": "Ein anderer Name"}).Issue.ID
	third := fx.pass(t, second, 2, nil).Issue.ID
	alone := fx.task(t, 0, "Ein Drachen", map[string]any{"allow_duplicate": true})

	read := func(ids ...string) map[string]passedIssue {
		t.Helper()
		var out struct {
			Issues []passedIssue `json:"issues"`
		}
		testutil.Call(t, testHandler.ListPassedIssues, newRequest("GET", "/api/issues/passed?workspace_id="+testWorkspaceID+"&ids="+strings.Join(ids, ","), nil)).
			Want(http.StatusOK).JSON(&out)
		byID := map[string]passedIssue{}
		for _, issue := range out.Issues {
			byID[issue.ID] = issue
		}
		return byID
	}
	for _, asked := range []string{first, second, third} {
		got := read(asked, alone)
		if len(got) != 4 {
			t.Fatalf("asked %s: got %d issues, want the line of three and the one alone", asked, len(got))
		}
		if got[first].PassedFrom != nil || got[alone].PassedFrom != nil {
			t.Fatal("a task nobody passed on names a source")
		}
		if from := got[second].PassedFrom; from == nil || *from != first {
			t.Fatalf("second passed from %v, want %s", from, first)
		}
		if from := got[third].PassedFrom; from == nil || *from != second {
			t.Fatalf("third passed from %v, want %s", from, second)
		}
		if wf := got[third].WorkflowID; wf == nil || *wf != fx.studios[2].workflow.ID {
			t.Fatalf("third follows %v", wf)
		}
	}
	if got := read(); len(got) != 0 {
		t.Fatalf("asked for nothing, got %d", len(got))
	}
	testutil.Call(t, testHandler.ListPassedIssues, newRequest("GET", "/api/issues/passed?workspace_id="+testWorkspaceID+"&ids=x", nil)).Want(http.StatusBadRequest)
}
