package handler

import (
	"net/http"
	"strings"
	"sync"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/multica-ai/multica/server/internal/dossier"
	"github.com/multica-ai/multica/server/internal/issueworkflow"
	"github.com/multica-ai/multica/server/internal/testutil"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
)

func dossierRequest(t *testing.T, user, method, issueID, suffix string, body any) *testutil.Response {
	t.Helper()
	r := newRequestAs(user, method, "/api/issues/"+issueID+"/dossier"+suffix+"?workspace_id="+testWorkspaceID, body)
	r = withURLParams(r, "id", issueID)
	switch {
	case suffix == "":
		return testutil.Call(t, testHandler.GetIssueDossier, r)
	case suffix == "/start":
		return testutil.Call(t, testHandler.SetIssueDossierStart, r)
	case strings.HasSuffix(suffix, "/versions"):
		return testutil.Call(t, testHandler.ListIssueDossierVersions, withURLParams(r, "key", strings.Split(suffix, "/")[2]))
	}
	return testutil.Call(t, testHandler.WriteIssueDossierSection, withURLParams(r, "key", strings.Split(suffix, "/")[2]))
}

func readDossier(t *testing.T, issueID string) dossierResponse {
	t.Helper()
	var out dossierResponse
	dossierRequest(t, testUserID, "GET", issueID, "", nil).Want(http.StatusOK).JSON(&out)
	return out
}

func sectionOf(t *testing.T, d dossierResponse, key string) dossierSectionResponse {
	t.Helper()
	for _, s := range d.Sections {
		if s.Key == key {
			return s
		}
	}
	t.Fatalf("no section %q in %+v", key, d.Sections)
	return dossierSectionResponse{}
}

func startingWorkflowForTest(t *testing.T, name string) (IssueWorkflowResponse, string) {
	t.Helper()
	created, projectID := createFactoryWorkflowForTest(t, name, factoryStepsForTest())
	testutil.Call(t, testHandler.UpdateIssueWorkflow, withURLParam(workflowRequest("PATCH", "/api/issue-workflows/"+created.ID, map[string]any{
		"starting_points": []map[string]any{{
			"key": "idee", "name": "Idée", "lane_key": "bug",
			"fields": []map[string]any{
				{"key": "pitch", "label": "En une phrase"}, {"key": "appetit", "label": "Appétit"}, {"key": "qui", "label": "Pour qui", "required": true},
			},
			"sections": []map[string]any{{"key": "pitch", "title": "Pitch"}, {"key": "liens", "title": "Liens", "kind": "sources"}},
		}, {
			"key": "controle", "name": "Contrôle",
			"sections": []map[string]any{{"key": "constats", "title": "Constats", "kind": "findings"}, {"key": "liens", "title": "Autres liens", "kind": "sources"}},
			"audit":    map[string]any{"areas": []map[string]any{{"key": "a", "name": "Un"}, {"key": "b", "name": "Deux"}}},
		}},
	}), "id", created.ID)).Want(http.StatusOK)
	return created, projectID
}

func createStarted(t *testing.T, body map[string]any, want int) IssueResponse {
	t.Helper()
	var out IssueResponse
	res := testutil.Call(t, testHandler.CreateIssue, newRequest("POST", "/api/issues?workspace_id="+testWorkspaceID, body)).Want(want)
	if want < 300 {
		res.JSON(&out)
		t.Cleanup(func() { testPool.Exec(t.Context(), `DELETE FROM issue WHERE id = $1`, out.ID) })
	}
	return out
}

func TestCreateFromStartingPoint(t *testing.T) {
	if testHandler == nil {
		t.Skip("handler test fixture not initialized (no DB?)")
	}
	_, projectID := startingWorkflowForTest(t, "Dossier: create")
	body := func(extra map[string]any) map[string]any {
		out := map[string]any{"auto_title": true, "allow_duplicate": true, "project_id": projectID, "description": "Relancer un client",
			"start": map[string]any{"key": "idee", "answers": map[string]any{"pitch": "Une phrase", "appetit": "Deux jours", "qui": "Les ateliers"}}}
		for k, v := range extra {
			out[k] = v
		}
		return out
	}
	issue := createStarted(t, body(nil), http.StatusCreated)
	// Every workflow holds a todo step: it is the first one that is not parked.
	if issue.LaneKey == nil || *issue.LaneKey != "bug" || issue.Status != "todo" {
		t.Errorf("lane %v status %q", issue.LaneKey, issue.Status)
	}
	if issue.Title != "Relancer un client" {
		t.Errorf("title = %q", issue.Title)
	}
	d := readDossier(t, issue.ID)
	if d.StartKey != "idee" || d.Preamble != "Relancer un client\n\n**Appétit** Deux jours\n\n**Pour qui** Les ateliers" {
		t.Errorf("start %q preamble %q", d.StartKey, d.Preamble)
	}
	if got := sectionOf(t, d, "pitch"); got.Content != "Une phrase" || got.UpdatedByID == nil || *got.UpdatedByID != testUserID {
		t.Errorf("pitch = %+v", got)
	}
	if got := sectionOf(t, d, "liens"); got.Content != "" || got.Kind != "sources" || got.UpdatedByID != nil {
		t.Errorf("an empty section has no writer: %+v", got)
	}

	// Refusals write nothing.
	for name, extra := range map[string]map[string]any{
		"unknown start":  {"start": map[string]any{"key": "nope"}},
		"required field": {"start": map[string]any{"key": "idee"}},
		"unknown field":  {"start": map[string]any{"key": "idee", "answers": map[string]any{"qui": "x", "zz": "y"}}},
		"unknown lane":   {"lane_key": "nope"},
		"unknown area":   {"start": map[string]any{"key": "controle", "areas": []string{"zz"}}},
		"bad key":        {"request_key": "not-a-uuid"},
	} {
		t.Run(name, func(t *testing.T) { createStarted(t, body(extra), http.StatusBadRequest) })
	}

	// A start with nothing typed is named after it; a plain message keeps its words.
	audit := createStarted(t, map[string]any{"auto_title": true, "project_id": projectID, "allow_duplicate": true, "start": map[string]any{"key": "controle", "areas": []string{"b"}}}, http.StatusCreated)
	if audit.Title != "Contrôle" || strings.Join(readDossier(t, audit.ID).Areas, ",") != "b" {
		t.Errorf("audit %q %v", audit.Title, readDossier(t, audit.ID).Areas)
	}
	plain := createStarted(t, map[string]any{"auto_title": true, "project_id": projectID, "allow_duplicate": true, "description": "Juste écrire", "start": map[string]any{}}, http.StatusCreated)
	if plain.Description == nil || *plain.Description != "Juste écrire" || plain.LaneKey != nil {
		t.Errorf("plain = %+v", plain)
	}
}

func TestCreateTwiceWithOneKey(t *testing.T) {
	if testHandler == nil {
		t.Skip("handler test fixture not initialized (no DB?)")
	}
	_, projectID := startingWorkflowForTest(t, "Dossier: one key")
	body := map[string]any{"title": "Two clicks", "allow_duplicate": true, "project_id": projectID, "request_key": uuid.NewString(), "start": map[string]any{"key": "controle"}}
	ids := make([]string, 6)
	var wg sync.WaitGroup
	for i := range ids {
		wg.Add(1)
		go func() {
			defer wg.Done()
			var out IssueResponse
			res := testutil.Call(t, testHandler.CreateIssue, newRequest("POST", "/api/issues?workspace_id="+testWorkspaceID, body))
			if res.Code == http.StatusCreated || res.Code == http.StatusOK {
				res.JSON(&out)
			}
			ids[i] = out.ID
		}()
	}
	wg.Wait()
	for _, id := range ids {
		if id == "" || id != ids[0] {
			t.Fatalf("ids = %v", ids)
		}
	}
	var n int
	if err := testPool.QueryRow(t.Context(), `SELECT count(*) FROM issue WHERE project_id = $1`, projectID).Scan(&n); err != nil || n != 1 {
		t.Fatalf("%d issues, %v", n, err)
	}
	// The same key from someone else is another act.
	other := createWorkspaceMemberUser(t, "Dossier Other", "dossier-other@example.com")
	var theirs IssueResponse
	testutil.Call(t, testHandler.CreateIssue, newRequestAs(other, "POST", "/api/issues?workspace_id="+testWorkspaceID, body)).Want(http.StatusCreated).JSON(&theirs)
	if theirs.ID == ids[0] {
		t.Fatal("another person's key answered this task")
	}
}

func TestDossierSectionWrites(t *testing.T) {
	if testHandler == nil {
		t.Skip("handler test fixture not initialized (no DB?)")
	}
	_, projectID := startingWorkflowForTest(t, "Dossier: writes")
	issue := createStarted(t, map[string]any{"title": "Writes", "project_id": projectID, "description": "Ask", "start": map[string]any{"key": "idee", "answers": map[string]any{"qui": "x"}}}, http.StatusCreated)
	member := createWorkspaceMemberUser(t, "Dossier Writer", "dossier-writer@example.com")

	// Two people and another section at once: both sections are written.
	var wg sync.WaitGroup
	codes := make([]int, 3)
	for i, write := range []struct{ user, key, content string }{
		{testUserID, "pitch", "mine"}, {member, "pitch", "theirs"}, {member, "liens", "- https://example.com"},
	} {
		wg.Add(1)
		go func() {
			defer wg.Done()
			codes[i] = dossierRequest(t, write.user, "PUT", issue.ID, "/sections/"+write.key, map[string]any{"content": write.content, "base": ""}).Code
		}()
	}
	wg.Wait()
	if codes[2] != http.StatusOK || codes[0]+codes[1] != http.StatusOK+http.StatusConflict {
		t.Fatalf("codes = %v", codes)
	}
	d := readDossier(t, issue.ID)
	pitch := sectionOf(t, d, "pitch")
	if (pitch.Content != "mine" && pitch.Content != "theirs") || sectionOf(t, d, "liens").Content != "- https://example.com" {
		t.Fatalf("%+v", d.Sections)
	}

	// Who was behind gets what is there, and can write over it.
	var refused struct{ Code, Content, Version string }
	dossierRequest(t, testUserID, "PUT", issue.ID, "/sections/pitch", map[string]any{"content": "blind"}).Want(http.StatusConflict).JSON(&refused)
	if refused.Code != "section_changed" || refused.Content != pitch.Content || refused.Version != pitch.Version {
		t.Fatalf("%+v", refused)
	}
	dossierRequest(t, member, "PUT", issue.ID, "/sections/pitch", map[string]any{"content": "over it", "base_version": refused.Version}).Want(http.StatusOK)
	dossierRequest(t, testUserID, "PUT", issue.ID, "/sections/pitch", map[string]any{"mode": "append", "content": "more"}).Want(http.StatusOK)

	// Bad content and unknown sections change nothing.
	before := readDossier(t, issue.ID).Revision
	dossierRequest(t, testUserID, "PUT", issue.ID, "/sections/nope", map[string]any{"content": "x"}).Want(http.StatusNotFound)
	dossierRequest(t, testUserID, "PUT", issue.ID, "/sections/pitch", map[string]any{"mode": "append", "content": "## Other {#other}"}).Want(http.StatusBadRequest)
	dossierRequest(t, testUserID, "PUT", issue.ID, "/sections/pitch", map[string]any{"mode": "append", "content": strings.Repeat("x", 900_000)}).Want(http.StatusRequestEntityTooLarge)
	if got := readDossier(t, issue.ID).Revision; got != before {
		t.Fatalf("a refused write moved the revision %d to %d", before, got)
	}
	dossierRequest(t, testUserID, "PUT", issue.ID, "/sections/extra", map[string]any{"content": "- x", "title": "Extra", "kind": "list"}).Want(http.StatusOK)

	// History: each text of the section, with its writer, newest first.
	var history struct {
		Versions []dossierVersion `json:"versions"`
	}
	dossierRequest(t, testUserID, "GET", issue.ID, "/sections/pitch/versions", nil).Want(http.StatusOK).JSON(&history)
	if len(history.Versions) < 4 || history.Versions[0].Content != "over it\n\nmore" || *history.Versions[0].UpdatedByID != testUserID ||
		history.Versions[1].Content != "over it" || *history.Versions[1].UpdatedByID != member {
		t.Fatalf("versions = %+v", history.Versions)
	}

	// Typing by one writer past the revisions kept leaves the other's last words.
	for range issueDescriptionRevisionsKept + 5 {
		dossierRequest(t, testUserID, "PUT", issue.ID, "/sections/extra", map[string]any{"mode": "append", "content": "- y"}).Want(http.StatusOK)
	}
	dossierRequest(t, testUserID, "GET", issue.ID, "/sections/pitch/versions", nil).Want(http.StatusOK).JSON(&history)
	found := false
	for _, v := range history.Versions {
		found = found || v.Content == "over it"
	}
	if !found {
		t.Fatalf("the earlier version by someone else was pruned: %+v", history.Versions)
	}
}

func TestDossierStartAndFindings(t *testing.T) {
	if testHandler == nil {
		t.Skip("handler test fixture not initialized (no DB?)")
	}
	_, projectID := startingWorkflowForTest(t, "Dossier: change start")
	issue := createStarted(t, map[string]any{"title": "Change", "project_id": projectID, "description": "Ask", "start": map[string]any{"key": "idee", "answers": map[string]any{"qui": "x", "pitch": "kept"}}}, http.StatusCreated)
	var d dossierResponse
	dossierRequest(t, testUserID, "PUT", issue.ID, "/start", map[string]any{"key": "controle"}).Want(http.StatusOK).JSON(&d)
	if d.StartKey != "controle" || strings.Join(d.Areas, ",") != "a,b" || sectionOf(t, d, "pitch").Content != "kept" ||
		d.Sections[0].Key != "constats" || sectionOf(t, d, "liens").Title != "Autres liens" {
		t.Fatalf("%+v", d)
	}
	dossierRequest(t, testUserID, "PUT", issue.ID, "/start", map[string]any{"key": "nope"}).Want(http.StatusBadRequest)

	// Findings from two writers at once are both there, each with its id.
	var wg sync.WaitGroup
	for range 4 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			dossierRequest(t, testUserID, "PUT", issue.ID, "/sections/constats", map[string]any{"mode": "finding", "finding": map[string]any{"severity": "high", "title": "Found"}}).Want(http.StatusOK)
		}()
	}
	wg.Wait()
	body := sectionOf(t, readDossier(t, issue.ID), "constats").Content
	for _, id := range []string{"F1", "F2", "F3", "F4"} {
		if strings.Count(body, "| "+id+" |") != 1 {
			t.Fatalf("findings = %q", body)
		}
	}
	d = dossierResponse{}
	dossierRequest(t, testUserID, "PUT", issue.ID, "/start", map[string]any{"key": "idee"}).Want(http.StatusOK).JSON(&d)
	if len(d.Areas) != 0 || sectionOf(t, d, "constats").Content != body {
		t.Fatalf("%+v", d)
	}
}

func TestDossierBriefing(t *testing.T) {
	point := issueworkflow.StartingPoint{Key: "k", Name: "Vérifier", Sections: []issueworkflow.DossierSection{{Key: "trouve", Title: "Trouvé", Kind: "findings", Help: "Avec preuve"}},
		Audit: &issueworkflow.StartAudit{Areas: []issueworkflow.AuditArea{{Key: "x", Name: "Entrée"}, {Key: "y", Name: "Sortie"}}}}
	def := &issueworkflow.Definition{Steps: []issueworkflow.Step{{StatusKey: "s1", StepFactory: issueworkflow.StepFactory{View: dossierView}}, {StatusKey: "s2"}},
		Factory: issueworkflow.Factory{StartingPoints: []issueworkflow.StartingPoint{point}}}
	issue := describedIssue("Ask")
	issue.Status = "s2"
	if got := dossierBriefing(issue, def); got != "" {
		t.Errorf("a plain task was told of a dossier: %q", got)
	}
	issue.Status = "s1"
	if got := dossierBriefing(issue, def); !strings.Contains(got, "dossier start") || !strings.Contains(got, "`k`: Vérifier") {
		t.Errorf("%q", got)
	}
	laid, _ := dossier.Layout("Ask", []dossier.Section{{Key: "trouve", Title: "Trouvé", Kind: "findings"}})
	issue = describedIssue(laid)
	issue.Metadata = []byte(`{"dossier_start":"k","dossier_areas":"y"}`)
	got := dossierBriefing(issue, def)
	for _, want := range []string{"`trouve` (Trouvé) [empty]: Avec preuve", "look at: Sortie", "leave out: Entrée", "change no code"} {
		if !strings.Contains(got, want) {
			t.Errorf("missing %q in %q", want, got)
		}
	}
	// A task that names no area looks at all of them.
	issue.Metadata = []byte(`{"dossier_start":"k"}`)
	if got := dossierBriefing(issue, def); strings.Contains(got, "leave out") || strings.Count(got, "- look at: ") != 2 {
		t.Errorf("%q", got)
	}
	if got := dossierBriefing(issue, nil); !strings.Contains(got, "`trouve`") || strings.Contains(got, "audit") {
		t.Errorf("without its workflow: %q", got)
	}
}

// An agent is told how to write each kind, or the clients could not read it.
func TestEveryKindSaysHowItIsWritten(t *testing.T) {
	for _, kind := range issueworkflow.SectionKinds {
		if kind != "text" && kindNotes[kind] == "" {
			t.Errorf("no note for %q", kind)
		}
	}
	laid, err := dossier.Layout("Ask", []dossier.Section{{Key: "flux", Title: "Flux", Kind: "diagram"}, {Key: "lu", Title: "Lu", Kind: "code"}})
	if err != nil {
		t.Fatal(err)
	}
	got := dossierBriefing(describedIssue(laid), nil)
	for _, want := range []string{"-> Title; Other title", "(exists) what it does"} {
		if !strings.Contains(got, want) {
			t.Errorf("missing %q in %q", want, got)
		}
	}
}

func describedIssue(description string) db.Issue {
	return db.Issue{Description: pgtype.Text{String: description, Valid: true}}
}

// Who objects is who calls, a person is never held, and an agent that rewrites
// a section cannot make an objection go away.
func TestDossierObjections(t *testing.T) {
	fx := newPersonFixture(t)
	id := fx.task(t, fx.work, map[string]any{"description": "Ask\n\n## Idee {#idee}\n\nWorte\n\n## Wege {#wege .options}\n\n### A\n\n### B"})
	path := "/sections/idee"
	asAgent := func(body map[string]any) *testutil.Response {
		r := withURLParams(linkRequest(id, "/dossier"+path, "PUT", body), "id", id, "key", "idee")
		return testutil.Call(t, testHandler.WriteIssueDossierSection, fx.by(t, r, id))
	}
	var out struct {
		Section   dossierSectionResponse
		Objection int
	}
	asAgent(map[string]any{"mode": "objection", "content": "hilft *nicht*", "name": "Jemand", "by": "Jemand", "author": "Jemand"}).Want(http.StatusOK).JSON(&out)
	var agentName, userName string
	dbfx.QueryRow(t, `SELECT name FROM agent WHERE id = $1`, fx.agentID).Scan(&agentName)
	dbfx.QueryRow(t, `SELECT name FROM "user" WHERE id = $1`, testUserID).Scan(&userName)
	objections, rest := dossier.Objections(out.Section.Content)
	if out.Objection != 1 || len(objections) != 1 || objections[0].By != agentName || objections[0].Text != "hilft *nicht*" || rest != "Worte" {
		t.Fatalf("%+v %q", out, rest)
	}
	dossierRequest(t, testUserID, "PUT", id, path, map[string]any{"mode": "objection", "content": "zu teuer"}).Want(http.StatusOK).JSON(&out)
	if objections, _ = dossier.Objections(out.Section.Content); out.Objection != 2 || objections[1].By != userName {
		t.Fatalf("%+v", objections)
	}

	// Without its lines: put back for an agent, gone for a person.
	asAgent(map[string]any{"content": "Neue Worte", "base_version": out.Section.Version}).Want(http.StatusOK).JSON(&out)
	if objections, rest = dossier.Objections(out.Section.Content); len(objections) != 2 || rest != "Neue Worte" {
		t.Fatalf("an agent wrote over an objection: %q", out.Section.Content)
	}
	asAgent(map[string]any{"mode": "settle", "objection": 1}).Want(http.StatusOK).JSON(&out)

	// What a person objects to, an agent answers; no way of writing settles it.
	refused := func(r *testutil.Response) {
		t.Helper()
		var body struct{ Code, Section string }
		if r.Want(http.StatusConflict).JSON(&body); body.Code != codePersonObjection || body.Section != "idee" {
			t.Fatalf("%+v", body)
		}
	}
	whole := readDescription(t, id)
	settledByHand := strings.Replace(whole, "Objection 2 (open)", "Objection 2 (settled)", 1)
	refused(asAgent(map[string]any{"mode": "settle", "objection": 2}))
	refused(asAgent(map[string]any{"content": strings.Replace(out.Section.Content, "Objection 2 (open)", "Objection 2 (settled)", 1), "base_version": out.Section.Version}))
	for _, next := range []string{settledByHand, "Ask", strings.Replace(whole, "zu teuer", "gut so", 1)} {
		r := withURLParam(linkRequest(id, "", "PUT", map[string]any{"description": next}), "id", id)
		refused(testutil.Call(t, testHandler.UpdateIssue, fx.by(t, r, id)))
	}
	edit := withURLParam(linkRequest(id, "/description/edits", "POST", map[string]any{"edits": []map[string]any{{"old_text": "Objection 2 (open)", "new_text": "Objection 2 (settled)"}}}), "id", id)
	refused(testutil.Call(t, testHandler.EditIssueDescription, fx.by(t, edit, id)))
	if now := readDescription(t, id); now != whole {
		t.Fatalf("a refused write changed %q", now)
	}
	asAgent(map[string]any{"mode": "answer", "objection": 2, "content": "nur *einmal*"}).Want(http.StatusOK).JSON(&out)
	asAgent(map[string]any{"mode": "answer", "objection": 2, "content": "nur *einmal*"}).Want(http.StatusOK).JSON(&out)
	if objections, _ = dossier.Objections(out.Section.Content); objections[1].Settled || len(objections[1].Answers) != 1 || objections[1].Answers[0] != (dossier.ObjectionAnswer{By: agentName, Text: "nur *einmal*"}) {
		t.Fatalf("%+v", objections)
	}
	asAgent(map[string]any{"mode": "answer", "objection": 7, "content": "x"}).Want(http.StatusNotFound)
	// The name in the line proves nothing, and neither does a history that is gone.
	asAgent(map[string]any{"mode": "objection", "content": "fehlt"}).Want(http.StatusOK).JSON(&out)
	third := out.Objection
	dbfx.Exec(t, `DELETE FROM issue_description_revision WHERE issue_id = $1 AND revision < (SELECT description_revision FROM issue WHERE id = $1)`, id)
	refused(asAgent(map[string]any{"mode": "settle", "objection": third}))
	dossierRequest(t, testUserID, "PUT", id, path, map[string]any{"mode": "settle", "objection": third}).Want(http.StatusOK)
	dossierRequest(t, testUserID, "PUT", id, path, map[string]any{"mode": "settle", "objection": 7}).Want(http.StatusNotFound)
	dossierRequest(t, testUserID, "PUT", id, path, map[string]any{"mode": "objection", "content": " "}).Want(http.StatusBadRequest)
	dossierRequest(t, testUserID, "PUT", id, "/sections/nichts", map[string]any{"mode": "objection", "title": "Nichts", "content": "x"}).Want(http.StatusNotFound)
	if open := contestedIn(readDescription(t, id)); len(open) != 1 || open[0] != (ContractObjection{Section: "Idee", By: userName, Text: "zu teuer"}) {
		t.Fatalf("contested = %+v", open)
	}
	dossierRequest(t, testUserID, "PUT", id, path, map[string]any{"content": "Nur Worte", "base_version": sectionOf(t, readDossier(t, id), "idee").Version}).Want(http.StatusOK).JSON(&out)
	if out.Section.Content != "Nur Worte" {
		t.Fatalf("a person was held: %q", out.Section.Content)
	}
}

func readDescription(t *testing.T, id string) string {
	t.Helper()
	var text string
	dbfx.QueryRow(t, `SELECT description FROM issue WHERE id = $1`, id).Scan(&text)
	return text
}

func TestDossierBriefingNamesWhatIsContested(t *testing.T) {
	got := dossierBriefing(describedIssue("Ask\n\n## Idee {#idee}\n\n> Objection 1 (open) **Ada**: nein\n\n> Objection 2 (settled) **Ada**: ja"), nil)
	for _, want := range []string{"(Idee) [empty] [contested: 1 open]", "dossier object", "dossier answer", "dossier settle"} {
		if !strings.Contains(got, want) {
			t.Errorf("missing %q in %q", want, got)
		}
	}
}
