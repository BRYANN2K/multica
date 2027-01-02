package handler

import (
	"net/http"
	"strings"
	"sync"
	"testing"

	"github.com/multica-ai/multica/server/internal/testutil"
)

// A dossier leaves its studio through the links between tasks: what it says
// travels whole, and an audit makes tasks only when somebody asks for them.
func TestDossierLeavesItsStudio(t *testing.T) {
	fx := newStudioLine(t, 7)
	first := fx.studios[0].workflow
	testutil.Call(t, testHandler.UpdateIssueWorkflow, withURLParam(workflowRequest("PATCH", "/api/issue-workflows/"+first.ID, map[string]any{
		"starting_points": []map[string]any{{
			"key": "einfall", "name": "Einfall",
			"sections": []map[string]any{{"key": "wette", "title": "賭け"}, {"key": "regeln", "title": "Regeln", "kind": "criteria"}},
		}, {
			"key": "rundgang", "name": "Rundgang",
			"sections": []map[string]any{{"key": "funde", "title": "Funde", "kind": "findings"}},
			"audit":    map[string]any{"areas": []map[string]any{{"key": "tor", "name": "Tor"}}},
		}},
	}), "id", first.ID)).Want(http.StatusOK)

	idea := fx.task(t, 0, "Lager", map[string]any{"start": map[string]any{"key": "einfall"}})
	for key, content := range map[string]string{"wette": "Zwei Tage", "regeln": "- **R-1** Nichts geht verloren"} {
		base := sectionOf(t, readDossier(t, idea), key).Version
		dossierRequest(t, testUserID, "PUT", idea, "/sections/"+key, map[string]any{"content": content, "base_version": base}).Want(http.StatusOK)
	}
	contract := map[string]any{
		"criteria": []map[string]any{{"number": "R-1", "text": "Nichts geht verloren"}},
		"fields":   map[string]any{"wette": "Zwei Tage"},
	}
	for _, to := range []int{1, 6} {
		// Two clicks at once make one task.
		var wg sync.WaitGroup
		made := make([]handoffResult, 2)
		for i := range made {
			wg.Add(1)
			go func() {
				defer wg.Done()
				passTask(t, idea, map[string]any{"workflow_id": fx.studios[to].workflow.ID, "contract": contract}).JSON(&made[i])
			}()
		}
		wg.Wait()
		if made[0].Issue.ID == "" || made[0].Issue.ID != made[1].Issue.ID || made[0].Created == made[1].Created {
			t.Fatalf("passed to %d: %+v", to, made)
		}
		d := readDossier(t, made[0].Issue.ID)
		if sectionOf(t, d, "wette").Content != "Zwei Tage" || !strings.Contains(sectionOf(t, d, "regeln").Content, "R-1") {
			t.Fatalf("the dossier did not travel: %+v", d.Sections)
		}
		if f := made[0].Link.Contract.Fields; len(f) != 1 || f[0].Name != "Wette" || f[0].Value != "Zwei Tage" {
			t.Fatalf("fields = %+v", f)
		}
	}
	if out := readHandoffs(t, idea).CameOut; len(out) != 2 {
		t.Fatalf("came out = %+v", out)
	}

	audit := fx.task(t, 0, "Rundgang", map[string]any{"start": map[string]any{"key": "rundgang"}})
	before := countLinkRows(t, `SELECT count(*) FROM issue WHERE project_id = $1`, fx.projectID)
	for _, title := range []string{"Loch im Zaun", "Licht fehlt"} {
		dossierRequest(t, testUserID, "PUT", audit, "/sections/funde", map[string]any{"mode": "finding", "finding": map[string]any{"severity": "high", "title": title}}).Want(http.StatusOK)
	}
	if now := countLinkRows(t, `SELECT count(*) FROM issue WHERE project_id = $1`, fx.projectID); now != before {
		t.Fatalf("writing findings made %d tasks", now-before)
	}
	kept := map[string]any{"findings": []map[string]any{{"key": "F1", "workflow_id": fx.studios[3].workflow.ID, "title": "Loch im Zaun"}}}
	for _, want := range []int{http.StatusCreated, http.StatusOK} {
		sendFindings(t, audit, kept).Want(want)
	}
	if now := countLinkRows(t, `SELECT count(*) FROM issue WHERE project_id = $1`, fx.projectID); now != before+1 {
		t.Fatalf("one kept finding made %d tasks", now-before)
	}
}
