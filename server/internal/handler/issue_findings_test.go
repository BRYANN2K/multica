package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"slices"
	"sync"
	"testing"

	"github.com/multica-ai/multica/server/internal/testutil"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
)

type findingsRead struct {
	Results []findingResultResponse `json:"results"`
}

func (r findingsRead) ids() []string {
	out := make([]string, len(r.Results))
	for i, result := range r.Results {
		out[i] = result.Issue.ID
	}
	return out
}

func sendFindings(t *testing.T, issueID string, body map[string]any) *testutil.Response {
	t.Helper()
	return testutil.Call(t, testHandler.CreateIssueFindings, linkRequest(issueID, "/findings", "POST", body))
}

func (fx studioLineFixture) finding(key string, studio int, title string) map[string]any {
	return map[string]any{"key": key, "workflow_id": fx.studios[studio].workflow.ID, "title": title}
}

func TestFindingsBecomeLinkedTasksOnce(t *testing.T) {
	fx := newStudioLine(t, 7)
	audit := fx.task(t, 0, "Rundgang", nil)
	revision := countLinkRows(t, `SELECT revision FROM issue WHERE id = $1`, audit)
	first := fx.finding("a/один", 3, "Das Dach leckt")
	first["priority"] = "urgent"
	first["contract"] = map[string]any{"criteria": []map[string]any{{"number": "1", "text": "Dicht"}}, "fields": map[string]string{"wette": "gross"}}
	// A finding can stay in the studio that audited.
	body := map[string]any{"findings": []map[string]any{first, fx.finding("b", 6, "Die Tür klemmt"), fx.finding("c", 0, "Noch hier")}}
	var got findingsRead
	sendFindings(t, audit, body).Want(http.StatusCreated).JSON(&got)
	if len(got.Results) != 3 {
		t.Fatalf("results = %+v", got.Results)
	}
	for i, studio := range []int{3, 6, 0} {
		result := got.Results[i]
		if !result.Created || result.Issue.Status != "todo" || result.Issue.AssigneeID == nil || *result.Issue.AssigneeID != fx.studios[studio].agentID {
			t.Errorf("finding %d = %+v", i, result.Issue)
		}
		if result.Link.Kind != "finding" || result.Link.ToStudio.WorkflowID != fx.studios[studio].workflow.ID || *result.Link.SourceIssueID != audit {
			t.Errorf("link %d = %+v", i, result.Link)
		}
		if c := countLinkRows(t, `SELECT count(*) FROM agent_task_queue WHERE issue_id = $1`, result.Issue.ID); c != 1 {
			t.Errorf("finding %d runs = %d", i, c)
		}
	}
	if got.Results[0].Issue.Priority != "urgent" || got.Results[0].Link.Contract.Criteria[0].Number != "1" || got.Results[0].Link.Contract.Fields[0].Name != "Wette" {
		t.Errorf("first = %+v", got.Results[0].Link.Contract)
	}
	// An audit reads; it moves nothing.
	if s := issueStatusForTest(t, audit); s != fx.studios[0].working || countLinkRows(t, `SELECT revision FROM issue WHERE id = $1`, audit) != revision {
		t.Errorf("the audit task changed: %s", s)
	}
	if read := readHandoffs(t, audit); len(read.CameOut) != 3 || len(read.Path) != 4 {
		t.Errorf("audit links = %d, path = %d", len(read.CameOut), len(read.Path))
	}

	// The same list again gives the same tasks; a longer one adds only the new.
	var again findingsRead
	sendFindings(t, audit, body).Want(http.StatusOK).JSON(&again)
	if !slices.Equal(again.ids(), got.ids()) || again.Results[0].Created {
		t.Fatalf("again = %v, want %v", again.ids(), got.ids())
	}
	body["findings"] = append(body["findings"].([]map[string]any), fx.finding("d", 1, "Neu"))
	var longer findingsRead
	sendFindings(t, audit, body).Want(http.StatusCreated).JSON(&longer)
	if !slices.Equal(longer.ids()[:3], got.ids()) || !longer.Results[3].Created {
		t.Fatalf("longer = %+v", longer.ids())
	}

	// A finished task holds its finding, unless only an open one should; a
	// cancelled one never does.
	testutil.Call(t, testHandler.UpdateIssue, linkRequest(got.Results[0].Issue.ID, "", "PUT", map[string]any{"status": "done"})).Want(http.StatusOK)
	testutil.Call(t, testHandler.UpdateIssue, linkRequest(got.Results[1].Issue.ID, "", "PUT", map[string]any{"status": "cancelled"})).Want(http.StatusOK)
	var held findingsRead
	sendFindings(t, audit, body).Want(http.StatusCreated).JSON(&held)
	if held.Results[0].Created || held.Results[0].Issue.ID != got.Results[0].Issue.ID || !held.Results[1].Created {
		t.Fatalf("held = %+v", held.Results)
	}
	body["while_open"] = true
	var open findingsRead
	sendFindings(t, audit, body).Want(http.StatusCreated).JSON(&open)
	if !open.Results[0].Created || open.Results[1].Created || open.Results[2].Created {
		t.Fatalf("while open = %+v", open.Results)
	}
}

func TestFindingsTwoAtOnceAndAllOrNothing(t *testing.T) {
	fx := newStudioLine(t, 2)
	audit := fx.task(t, 0, "Zweimal", nil)
	body := map[string]any{"findings": []map[string]any{fx.finding("x", 1, "X"), fx.finding("y", 1, "Y"), fx.finding("z", 0, "Z")}}
	const n = 6
	var wg sync.WaitGroup
	codes, ids := make([]int, n), make([][]string, n)
	for i := range n {
		wg.Go(func() {
			rec := httptest.NewRecorder()
			testHandler.CreateIssueFindings(rec, linkRequest(audit, "/findings", "POST", body))
			var out findingsRead
			_ = json.Unmarshal(rec.Body.Bytes(), &out)
			codes[i], ids[i] = rec.Code, out.ids()
		})
	}
	wg.Wait()
	slices.Sort(codes)
	if codes[n-1] != http.StatusCreated || codes[n-2] != http.StatusOK {
		t.Fatalf("codes = %v", codes)
	}
	for _, got := range ids {
		if len(got) != 3 || !slices.Equal(got, ids[0]) {
			t.Fatalf("tasks = %v", ids)
		}
	}
	if c := countLinkRows(t, `SELECT count(*) FROM issue WHERE project_id = $1`, fx.projectID); c != 4 {
		t.Errorf("issues = %d, want 4", c)
	}

	// One bad finding, and none is created.
	before := fx.counts(t)
	for name, tc := range map[string]struct {
		bad  map[string]any
		code string
	}{
		"studio":  {map[string]any{"key": "bad", "workflow_id": fx.pipeline.ID, "title": "Nein"}, "not_a_studio"},
		"title":   {map[string]any{"key": "bad", "workflow_id": fx.studios[1].workflow.ID, "title": " "}, "invalid_title"},
		"key":     {fx.finding("one", 1, "Doppelt"), "invalid_findings"},
		"no key":  {fx.finding("", 1, "Ohne"), "invalid_findings"},
		"nowhere": {map[string]any{"key": "bad", "title": "Nein"}, "not_a_studio"},
	} {
		var out map[string]any
		sendFindings(t, audit, map[string]any{"findings": []map[string]any{fx.finding("one", 1, "Gut"), tc.bad}}).
			Want(http.StatusBadRequest).JSON(&out)
		if out["code"] != tc.code || fx.counts(t) != before {
			t.Errorf("%s: code = %v, written: %s -> %s", name, out["code"], before, fx.counts(t))
		}
	}
	// A failure after the tasks were written undoes them all.
	failHandoffInsert(t, audit)
	sendFindings(t, audit, map[string]any{"findings": []map[string]any{fx.finding("p", 1, "P"), fx.finding("q", 1, "Q")}}).
		Want(http.StatusInternalServerError)
	if after := fx.counts(t); after != before {
		t.Fatalf("something was written: %s -> %s", before, after)
	}
}

// An automation hands its findings in without a source task, through the same
// function.
func TestCreateFindingTasksWithoutASourceTask(t *testing.T) {
	fx := newStudioLine(t, 2)
	project, err := testHandler.Queries.GetProjectInWorkspace(context.Background(), db.GetProjectInWorkspaceParams{
		ID: parseUUID(fx.projectID), WorkspaceID: parseUUID(testWorkspaceID),
	})
	if err != nil {
		t.Fatal(err)
	}
	batch := FindingBatch{
		Project: project, Scope: "wache-1", Actor: linkActor{Type: "member", ID: parseUUID(testUserID), Originator: testUserID},
		WhileOpen: true, Findings: []FindingInput{{Key: "k", WorkflowID: fx.studios[1].workflow.ID, Title: "Von selbst"}},
	}
	first, err := testHandler.CreateFindingTasks(context.Background(), batch)
	if err != nil || !first[0].Created {
		t.Fatalf("first = %+v, %v", first, err)
	}
	second, err := testHandler.CreateFindingTasks(context.Background(), batch)
	if err != nil || second[0].Created || second[0].Link.TargetIssueID != first[0].Link.TargetIssueID {
		t.Fatalf("second = %+v, %v", second, err)
	}
	if read := readHandoffs(t, uuidToString(first[0].Link.TargetIssueID)); read.CameFrom[0].Source != nil || read.CameFrom[0].FromStudio != nil {
		t.Errorf("came from = %+v", read.CameFrom)
	}
	batch.Scope = ""
	if _, err := testHandler.CreateFindingTasks(context.Background(), batch); err == nil {
		t.Error("keys without a scope were taken")
	}
}
