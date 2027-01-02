package handler

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"testing"

	"github.com/multica-ai/multica/server/internal/testutil"
)

func askBackOf(t *testing.T, issueID string, body map[string]any) *testutil.Response {
	t.Helper()
	return testutil.Call(t, testHandler.AskBack, linkRequest(issueID, "/ask-back", "POST", body))
}

func isWaiting(t *testing.T, issueID string) bool {
	t.Helper()
	var blocked bool
	dbfx.QueryRow(t, `SELECT issue_has_open_blockers($1, $2)`, testWorkspaceID, issueID).Scan(&blocked)
	return blocked
}

func setStatus(t *testing.T, issueID, status string) {
	t.Helper()
	testutil.Call(t, testHandler.UpdateIssue, linkRequest(issueID, "", "PUT", map[string]any{"status": status})).Want(http.StatusOK)
}

func TestAskBackReopensTheTaskItCameFrom(t *testing.T) {
	fx := newStudioLine(t, 7)
	first := fx.studios[0]
	source := fx.task(t, 0, "Frage", map[string]any{"assignee_type": "agent", "assignee_id": first.agentID})
	later := fx.pass(t, source, 4, nil).Issue.ID
	dbfx.Exec(t, `UPDATE agent_task_queue SET status = 'completed', completed_at = now() WHERE issue_id = $1`, source)
	if s := issueStatusForTest(t, source); s != first.handed || isWaiting(t, later) {
		t.Fatalf("source = %q, later waits = %v", s, isWaiting(t, later))
	}

	var got askBackResult
	askBackOf(t, later, map[string]any{"question": "Welche Farbe?"}).Want(http.StatusCreated).JSON(&got)
	if got.Created || !got.Reopened || !got.Waiting || got.Issue.ID != source || got.Link.Kind != "question" ||
		got.Link.Question != "Welche Farbe?" || *got.Link.SourceIssueID != later {
		t.Fatalf("asked = %+v", got)
	}
	// It is open again where it was when it left, and the later one waits.
	if s := issueStatusForTest(t, source); s != first.working || !isWaiting(t, later) {
		t.Fatalf("source = %q, later waits = %v", s, isWaiting(t, later))
	}
	var comment string
	dbfx.QueryRow(t, `SELECT content FROM comment WHERE issue_id = $1 AND type = 'comment'`, source).Scan(&comment)
	if !strings.Contains(comment, "mention://agent/"+first.agentID) || !strings.Contains(comment, "Welche Farbe?") {
		t.Errorf("comment = %q", comment)
	}
	if c := countLinkRows(t, `SELECT count(*) FROM agent_task_queue WHERE issue_id = $1 AND agent_id = $2 AND status = 'queued'`, source, first.agentID); c != 1 {
		t.Errorf("runs to answer = %d", c)
	}

	// Asking the same again is the same act.
	var again askBackResult
	askBackOf(t, later, map[string]any{"question": "welche   farbe?"}).Want(http.StatusOK).JSON(&again)
	if again.Link.ID != got.Link.ID || again.Reopened || !again.Waiting {
		t.Fatalf("again = %+v", again)
	}
	if c := countLinkRows(t, `SELECT count(*) FROM comment WHERE issue_id = $1`, source); c != 1 {
		t.Errorf("comments = %d", c)
	}

	// Moving on again answers: the later one stops waiting, though the status
	// is not a finished one.
	setStatus(t, source, first.handed)
	if isWaiting(t, later) {
		t.Fatal("the later task still waits after the answer")
	}
	var next askBackResult
	askBackOf(t, later, map[string]any{"question": "Welche Farbe?"}).Want(http.StatusCreated).JSON(&next)
	if !next.Reopened || next.Link.ID == got.Link.ID || !isWaiting(t, later) {
		t.Fatalf("next = %+v", next)
	}
	// Both directions read it, and the path does not loop over it.
	read := readHandoffs(t, source)
	if len(read.CameFrom) != 2 || len(read.CameOut) != 1 || pathOf(read) != "self:"+source+" after:"+later {
		t.Errorf("read = %d / %d, path %q", len(read.CameFrom), len(read.CameOut), pathOf(read))
	}
}

func TestAskBackFurtherBackAndOpenTasks(t *testing.T) {
	fx := newStudioLine(t, 3)
	source := fx.task(t, 2, "Weit", nil)
	// The last studio moves nothing when it passes on.
	middle := fx.pass(t, source, 1, nil).Issue.ID
	last := fx.pass(t, middle, 0, nil).Issue.ID
	stranger := fx.task(t, 0, "Fremd", nil)

	var out map[string]any
	askBackOf(t, source, map[string]any{"question": "?"}).Want(http.StatusConflict).JSON(&out)
	if out["code"] != "nothing_to_go_back_to" {
		t.Errorf("code = %v", out["code"])
	}
	askBackOf(t, last, map[string]any{"question": "?", "issue_id": stranger}).Want(http.StatusBadRequest)
	askBackOf(t, last, map[string]any{"question": "  "}).Want(http.StatusBadRequest)

	// The first one is still open: it is asked where it is.
	var got askBackResult
	askBackOf(t, last, map[string]any{"question": "Warum?", "issue_id": source}).Want(http.StatusOK).JSON(&got)
	if got.Reopened || got.Created || got.Issue.ID != source || !got.Waiting || issueStatusForTest(t, source) != fx.studios[2].working {
		t.Fatalf("got = %+v at %s", got, issueStatusForTest(t, source))
	}
	if !isWaiting(t, last) || isWaiting(t, middle) {
		t.Errorf("waits: last = %v, middle = %v", isWaiting(t, last), isWaiting(t, middle))
	}
	setStatus(t, source, "done")
	if isWaiting(t, last) {
		t.Error("the asker still waits")
	}
}

func TestAskBackOpensANewTaskWhenTheOldOneCannotBeReopened(t *testing.T) {
	for name, spoil := range map[string]func(t *testing.T, fx studioLineFixture, source string){
		"forbidden by the project": func(t *testing.T, fx studioLineFixture, _ string) {
			dbfx.Exec(t, `UPDATE project SET reopen_forbidden = true WHERE id = $1`, fx.projectID)
		},
		"given up": func(t *testing.T, _ studioLineFixture, source string) { setStatus(t, source, "cancelled") },
		"deleted": func(t *testing.T, _ studioLineFixture, source string) {
			testutil.Call(t, testHandler.DeleteIssue, linkRequest(source, "", "DELETE", nil)).Want(http.StatusNoContent)
		},
	} {
		t.Run(name, func(t *testing.T) {
			fx := newStudioLine(t, 2)
			source := fx.task(t, 0, "Von früher", nil)
			later := fx.pass(t, source, 1, nil).Issue.ID
			spoil(t, fx, source)
			before := countLinkRows(t, `SELECT count(*) FROM comment WHERE issue_id = $1`, source)

			var got askBackResult
			askBackOf(t, later, map[string]any{"question": "Und nun?"}).Want(http.StatusCreated).JSON(&got)
			if !got.Created || got.Reopened || !got.Waiting || got.Issue.ID == source || got.Issue.Status != "todo" {
				t.Fatalf("got = %+v", got)
			}
			if *got.Link.ToStudio != (studioRef{WorkflowID: fx.studios[0].workflow.ID, StepKey: got.Link.ToStudio.StepKey, Name: got.Link.ToStudio.Name, WorkflowName: fx.studios[0].workflow.Name}) {
				t.Errorf("studio = %+v", got.Link.ToStudio)
			}
			if got.Issue.Description == nil || !strings.HasPrefix(*got.Issue.Description, "Und nun?") {
				t.Errorf("description = %v", got.Issue.Description)
			}
			if !isWaiting(t, later) || countLinkRows(t, `SELECT count(*) FROM comment WHERE issue_id = $1`, source) != before {
				t.Errorf("waits = %v", isWaiting(t, later))
			}
			var again askBackResult
			askBackOf(t, later, map[string]any{"question": "Und nun?"}).Want(http.StatusOK).JSON(&again)
			if again.Created || again.Issue.ID != got.Issue.ID {
				t.Fatalf("again = %+v", again)
			}
			setStatus(t, got.Issue.ID, fx.studios[0].handed)
			if isWaiting(t, later) {
				t.Error("the asker still waits")
			}
		})
	}
}

func TestAskBackTwoAtOnceAndFailureHalfway(t *testing.T) {
	fx := newStudioLine(t, 2)
	source := fx.task(t, 0, "Gleichzeitig", nil)
	later := fx.pass(t, source, 1, nil).Issue.ID

	failHandoffInsert(t, later)
	before := fx.counts(t)
	askBackOf(t, later, map[string]any{"question": "Kaputt?"}).Want(http.StatusInternalServerError)
	if after := fx.counts(t); after != before || isWaiting(t, later) || countLinkRows(t, `SELECT count(*) FROM comment WHERE issue_id = $1`, source) != 0 {
		t.Fatalf("something was written: %s -> %s", before, after)
	}
	dbfx.Exec(t, `DROP TRIGGER test_handoff_fault_`+strings.ReplaceAll(later, "-", "")+` ON issue_handoff`)

	const n = 6
	var wg sync.WaitGroup
	codes, links := make([]int, n), make([]string, n)
	for i := range n {
		wg.Go(func() {
			rec := httptest.NewRecorder()
			testHandler.AskBack(rec, linkRequest(later, "/ask-back", "POST", map[string]any{"question": "Einmal?"}))
			var out askBackResult
			_ = json.Unmarshal(rec.Body.Bytes(), &out)
			codes[i], links[i] = rec.Code, out.Link.ID
		})
	}
	wg.Wait()
	slices.Sort(codes)
	if codes[n-1] != http.StatusCreated || codes[n-2] != http.StatusOK {
		t.Fatalf("codes = %v", codes)
	}
	if !slices.Equal(links, slices.Repeat([]string{links[0]}, n)) {
		t.Errorf("links = %v", links)
	}
	if c := countLinkRows(t, `SELECT count(*) FROM comment WHERE issue_id = $1`, source); c != 1 {
		t.Errorf("comments = %d", c)
	}
}
