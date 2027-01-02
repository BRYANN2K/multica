package handler

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgtype"
	"github.com/multica-ai/multica/server/internal/testutil"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
)

// personFixture is a project with a pipeline of two studios. Tasks of the first
// one go work, look, ship; a person holds look. Its words are no product's.
type personFixture struct {
	projectID, agentID string
	flow, next         IssueWorkflowResponse
	work, look, ship   string
	repo               string
}

func newPersonFixture(t *testing.T) *personFixture {
	t.Helper()
	if testHandler == nil {
		t.Skip("handler test fixture not initialized (no DB?)")
	}
	seedTestCatalog(t)
	suffix := uniqueSuffix(t)
	fx := &personFixture{agentID: createHandlerTestAgent(t, "Näherin "+suffix, nil), repo: "schnitt-" + suffix}
	agent := map[string]any{"type": "agent", "id": fx.agentID}
	t.Cleanup(func() {
		testPool.Exec(context.Background(), `DELETE FROM issue_status WHERE workspace_id = $1 AND key = ANY($2)`, testWorkspaceID, []string{fx.work, fx.look, fx.ship})
	})
	fx.projectID = createWorkflowTestProject(t, "Atelier "+suffix)
	t.Cleanup(func() {
		ctx := context.Background()
		testPool.Exec(ctx, `DELETE FROM issue_handoff WHERE target_issue_id IN (SELECT id FROM issue WHERE project_id = $1)`, fx.projectID)
		testPool.Exec(ctx, `DELETE FROM github_pull_request WHERE repo_name = $1`, fx.repo)
	})
	fx.flow = createTestWorkflowSteps(t, "Schneiderei "+suffix, []map[string]any{
		{"status_key": "backlog"}, {"status_key": "todo"},
		{"new_status": map[string]any{"name": "Nähen " + suffix, "category": "started"}, "handler": agent, "instructions": "Nähe."},
		{"new_status": map[string]any{"name": "Anprobe " + suffix, "category": "started"}, "handler": map[string]any{"type": "member", "id": testUserID}},
		{"new_status": map[string]any{"name": "Versand " + suffix, "category": "started"}, "handler": agent, "instructions": "Packe."},
		{"status_key": "blocked"},
	})
	for _, s := range fx.flow.Steps {
		switch {
		case s.StatusKey == "backlog" || s.StatusKey == "todo" || s.StatusKey == "blocked" || s.StatusKey == "done" || s.StatusKey == "cancelled":
		case fx.work == "":
			fx.work = s.StatusKey
		case fx.look == "":
			fx.look = s.StatusKey
		default:
			fx.ship = s.StatusKey
		}
	}
	fx.next = createTestWorkflow(t, "Laden "+suffix, "backlog")
	pipeline := createTestPipeline(t, fx.flow, fx.next)
	setPipeline(t, fx.projectID, pipeline.ID).Want(http.StatusOK)
	return fx
}

// edit changes the first studio; step changes the named step of it.
func (fx *personFixture) edit(t *testing.T, body map[string]any, step string, change map[string]any) {
	t.Helper()
	if step != "" {
		raw, err := json.Marshal(fx.flow.Steps)
		if err != nil {
			t.Fatal(err)
		}
		var steps []map[string]any
		if err := json.Unmarshal(raw, &steps); err != nil {
			t.Fatal(err)
		}
		for _, s := range steps {
			if s["status_key"] == step {
				for k, v := range change {
					s[k] = v
				}
			}
		}
		body["steps"] = steps
	}
	var out IssueWorkflowResponse
	testutil.Call(t, testHandler.UpdateIssueWorkflow, withURLParam(workflowRequest("PATCH", "/api/issue-workflows/"+fx.flow.ID, body), "id", fx.flow.ID)).
		Want(http.StatusOK).JSON(&out)
	fx.flow = out
}

func (fx *personFixture) task(t *testing.T, status string, extra map[string]any) string {
	t.Helper()
	body := map[string]any{"workflow_id": fx.flow.ID}
	for k, v := range extra {
		body[k] = v
	}
	return createFactoryIssueForTest(t, fx.projectID, "Mantel "+uniqueSuffix(t), status, body)
}

func (fx *personFixture) identifier(t *testing.T, issueID string) string {
	t.Helper()
	var issue IssueResponse
	testutil.Call(t, testHandler.GetIssue, linkRequest(issueID, "", "GET", nil)).Want(http.StatusOK).JSON(&issue)
	return issue.Identifier
}

// by makes a request the agent's: its run works on onIssue, or on nothing.
func (fx *personFixture) by(t *testing.T, req *http.Request, onIssue string) *http.Request {
	t.Helper()
	req.Header.Set("X-Actor-Source", "task_token")
	req.Header.Set("X-Agent-ID", fx.agentID)
	req.Header.Set("X-Task-ID", createHandlerTestTaskForAgentOnIssue(t, fx.agentID, onIssue))
	return req
}

func (fx *personFixture) agentMoves(t *testing.T, issueID string, body map[string]any) *testutil.Response {
	t.Helper()
	return testutil.Call(t, testHandler.UpdateIssue, fx.by(t, withURLParam(newRequest("PUT", "/api/issues/"+issueID, body), "id", issueID), issueID))
}

func (fx *personFixture) wantRefused(t *testing.T, response *testutil.Response, step string) {
	t.Helper()
	var out struct {
		Code, Error, Step string
		StepName          string `json:"step_name"`
		WaitsFor          struct{ Type, ID, Name string }
		Waits             map[string]string `json:"waits_for"`
	}
	response.Want(http.StatusConflict).JSON(&out)
	if out.Code != "waits_for_person" || out.Step != step || out.StepName == "" || out.Waits["type"] != "member" || out.Waits["id"] != testUserID || out.Waits["name"] == "" {
		t.Fatalf("refusal = %+v", out)
	}
	for _, part := range []string{step, out.Waits["name"], "Do not try again"} {
		if !strings.Contains(out.Error, part) {
			t.Fatalf("%q does not say %q", out.Error, part)
		}
	}
}

func wantStatus(t *testing.T, issueID, want string) {
	t.Helper()
	if got := issueStatusForTest(t, issueID); got != want {
		t.Fatalf("status = %q, want %q", got, want)
	}
}

func TestPersonStepHoldsAnAgentsUpdate(t *testing.T) {
	fx := newPersonFixture(t)
	id := fx.task(t, fx.work, nil)
	for _, target := range []string{fx.ship, "done"} {
		fx.wantRefused(t, fx.agentMoves(t, id, map[string]any{"status": target}), fx.look)
		// The same with a description beside it, which another path writes.
		fx.wantRefused(t, fx.agentMoves(t, id, map[string]any{"status": target, "description": "Saum"}), fx.look)
	}
	wantStatus(t, id, fx.work)
	// An agent whose run is elsewhere, such as a squad's leader, or that has
	// none on the task, is an agent all the same.
	move := func(status string) *http.Request {
		return withURLParam(newRequest("PUT", "/api/issues/"+id, map[string]any{"status": status}), "id", id)
	}
	fx.wantRefused(t, testutil.Call(t, testHandler.UpdateIssue, fx.by(t, move("done"), fx.task(t, fx.work, nil))), fx.look)
	fx.wantRefused(t, testutil.Call(t, testHandler.UpdateIssue, fx.by(t, move("done"), "")), fx.look)

	// Up to the person, and no further.
	fx.agentMoves(t, id, map[string]any{"status": fx.look}).Want(http.StatusOK)
	if _, kind, who := issueStatusAndAssignee(t, id); kind != "member" || who != testUserID {
		t.Fatalf("the step is given to %s %s", kind, who)
	}
	for _, target := range []string{fx.ship, "done", "blocked"} {
		fx.wantRefused(t, fx.agentMoves(t, id, map[string]any{"status": target}), fx.look)
	}
	// Other fields stay free, and so does the way back.
	fx.agentMoves(t, id, map[string]any{"priority": "high", "status": fx.look}).Want(http.StatusOK)
	fx.agentMoves(t, id, map[string]any{"status": fx.work}).Want(http.StatusOK)
	fx.agentMoves(t, id, map[string]any{"status": fx.look}).Want(http.StatusOK)

	// The person lets it go; the agent may take it on.
	updateIssueForTest(t, id, map[string]any{"status": fx.ship}).Want(http.StatusOK)
	fx.agentMoves(t, id, map[string]any{"status": "blocked"}).Want(http.StatusOK)
	fx.agentMoves(t, id, map[string]any{"status": fx.ship}).Want(http.StatusOK)
	// Once it went back, it has to go through the person again.
	fx.agentMoves(t, id, map[string]any{"status": fx.work}).Want(http.StatusOK)
	fx.wantRefused(t, fx.agentMoves(t, id, map[string]any{"status": fx.ship}), fx.look)
	// Blocked is no way around it.
	fx.agentMoves(t, id, map[string]any{"status": "blocked"}).Want(http.StatusOK)
	fx.wantRefused(t, fx.agentMoves(t, id, map[string]any{"status": fx.ship}), fx.look)
	fx.agentMoves(t, id, map[string]any{"status": "cancelled"}).Want(http.StatusOK)
	fx.wantRefused(t, fx.agentMoves(t, id, map[string]any{"status": "done"}), fx.look)

	// People keep their rights: over the step, and off it.
	updateIssueForTest(t, id, map[string]any{"status": "done"}).Want(http.StatusOK)
	other := fx.task(t, fx.look, nil)
	updateIssueForTest(t, other, map[string]any{"status": "blocked"}).Want(http.StatusOK)
}

func TestPersonStepHoldsABatch(t *testing.T) {
	fx := newPersonFixture(t)
	held, free := fx.task(t, fx.work, nil), fx.task(t, fx.ship, nil)
	waiting := fx.task(t, fx.look, nil)
	var labels map[string]any
	batch := func(updates map[string]any, dry bool) *http.Request {
		return workflowRequest("POST", "/api/issues/batch-update", map[string]any{
			"issue_ids": []string{held, free, waiting}, "updates": updates, "labels": labels, "dry_run": dry,
		})
	}
	var label struct{ ID string }
	dbfx.QueryRow(t, `INSERT INTO issue_label (workspace_id, name, color) VALUES ($1, $2, '#112233') RETURNING id::text`, testWorkspaceID, "Futter "+fx.repo).Scan(&label.ID)
	t.Cleanup(func() { testPool.Exec(context.Background(), `DELETE FROM issue_label WHERE id = $1`, label.ID) })
	// A batch writes in three ways: fields, a description, and with labels.
	for i, updates := range []map[string]any{{"status": "done"}, {"status": "done", "description": "Saum"}, {"status": "done"}} {
		if i == 2 {
			labels = map[string]any{"add": []string{label.ID}}
		}
		dbfx.Exec(t, `UPDATE issue SET status = $2 WHERE id = $1`, free, fx.ship)
		for _, dry := range []bool{true, false} {
			var out struct {
				Results []struct {
					IssueID string `json:"issue_id"`
					Outcome string `json:"outcome"`
					Code    string `json:"code"`
				} `json:"results"`
			}
			res := testutil.Call(t, testHandler.BatchUpdateIssues, fx.by(t, batch(updates, dry), ""))
			res.Want(http.StatusOK).JSON(&out)
			refused := map[string]bool{}
			for _, r := range out.Results {
				if r.Code == "waits_for_person" {
					refused[r.IssueID] = true
				}
			}
			if len(refused) != 2 || !refused[held] || !refused[waiting] {
				t.Fatalf("batch %v (dry %v) refused %v of %+v", updates, dry, refused, out.Results)
			}
		}
		wantStatus(t, held, fx.work)
		wantStatus(t, waiting, fx.look)
		wantStatus(t, free, "done")
	}
	testutil.Call(t, testHandler.BatchUpdateIssues, batch(map[string]any{"status": "done"}, false)).Want(http.StatusOK)
	wantStatus(t, held, "done")
	wantStatus(t, waiting, "done")
}

func TestPersonStepHoldsPassingATaskOn(t *testing.T) {
	fx := newPersonFixture(t)
	pass := func(id string) *http.Request {
		return linkRequest(id, "/handoffs", "POST", map[string]any{"workflow_id": fx.next.ID})
	}
	count := func() int {
		return countLinkRows(t, `SELECT count(*) FROM issue WHERE project_id = $1`, fx.projectID)
	}
	// With a step for passed tasks and without one.
	for _, handed := range []string{"", fx.ship, "done"} {
		fx.edit(t, map[string]any{"handed_status_key": handed}, "", nil)
		id, waiting := fx.task(t, fx.work, nil), fx.task(t, fx.look, nil)
		before := count()
		fx.wantRefused(t, testutil.Call(t, testHandler.PassIssue, fx.by(t, pass(id), id)), fx.look)
		fx.wantRefused(t, testutil.Call(t, testHandler.PassIssue, fx.by(t, pass(waiting), waiting)), fx.look)
		if after := count(); after != before {
			t.Fatalf("handed %q: a refused pass made %d tasks", handed, after-before)
		}
		wantStatus(t, id, fx.work)
		// A person may, and so may an agent once the person let it go.
		testutil.Call(t, testHandler.PassIssue, pass(id)).Want(http.StatusCreated)
		updateIssueForTest(t, waiting, map[string]any{"status": fx.ship}).Want(http.StatusOK)
		testutil.Call(t, testHandler.PassIssue, fx.by(t, pass(waiting), waiting)).Want(http.StatusCreated)
		// Asking for it again gives the same task, whoever asks.
		testutil.Call(t, testHandler.PassIssue, fx.by(t, pass(id), id)).Want(http.StatusOK)
	}
	// Passing it may be what puts it in front of the person.
	fx.edit(t, map[string]any{"handed_status_key": fx.look}, "", nil)
	id := fx.task(t, fx.work, nil)
	testutil.Call(t, testHandler.PassIssue, fx.by(t, pass(id), id)).Want(http.StatusCreated)
	wantStatus(t, id, fx.look)
}

func TestPersonStepNeverStopsAQuestionOrAFinding(t *testing.T) {
	fx := newPersonFixture(t)
	for handed, want := range map[string]string{
		// Finished past the person, the task opens where it was.
		"done": fx.ship,
		// Passed on, it waits before the person: the question opens it there,
		// not past them.
		fx.work: fx.look,
	} {
		fx.edit(t, map[string]any{"handed_status_key": handed}, "", nil)
		first := fx.task(t, fx.ship, nil)
		var passed handoffResult
		testutil.Call(t, testHandler.PassIssue, linkRequest(first, "/handoffs", "POST", map[string]any{"workflow_id": fx.next.ID})).
			Want(http.StatusCreated).JSON(&passed)
		wantStatus(t, first, handed)
		later := passed.Issue.ID
		testutil.Call(t, testHandler.AskBack, fx.by(t, linkRequest(later, "/ask-back", "POST", map[string]any{"question": "Welcher Knopf?"}), later)).
			Want(http.StatusCreated)
		wantStatus(t, first, want)
	}

	waiting := fx.task(t, fx.look, nil)
	testutil.Call(t, testHandler.CreateIssueFindings, fx.by(t, linkRequest(waiting, "/findings", "POST", map[string]any{
		"findings": []map[string]any{{"key": "naht", "workflow_id": fx.next.ID, "title": "Naht offen"}},
	}), waiting)).Want(http.StatusCreated)
	wantStatus(t, waiting, fx.look)
}

func TestPersonStepFollowsTheTasksLaneAndTheSetting(t *testing.T) {
	fx := newPersonFixture(t)
	fx.edit(t, map[string]any{"lanes": []map[string]any{{"key": "gala", "name": "Gala"}, {"key": "alltag", "name": "Alltag"}}},
		fx.look, map[string]any{"lane_keys": []string{"gala"}})
	short, long, unsorted := fx.task(t, fx.work, nil), fx.task(t, fx.work, nil), fx.task(t, fx.work, nil)
	dbfx.Exec(t, `UPDATE issue SET lane_key = 'alltag' WHERE id = $1`, short)
	dbfx.Exec(t, `UPDATE issue SET lane_key = 'gala' WHERE id = $1`, long)
	fx.agentMoves(t, short, map[string]any{"status": "done"}).Want(http.StatusOK)
	fx.wantRefused(t, fx.agentMoves(t, long, map[string]any{"status": fx.ship}), fx.look)
	fx.wantRefused(t, fx.agentMoves(t, unsorted, map[string]any{"status": fx.ship}), fx.look)

	// A step only for tasks sent there lets the others by, and still waits.
	fx.edit(t, map[string]any{}, fx.look, map[string]any{"optional": true})
	if !factoryStepByKey(t, fx.flow, fx.look).Optional {
		t.Fatal("the setting is not returned")
	}
	// An older client that saves the steps without the field keeps it.
	fx.edit(t, map[string]any{}, fx.look, map[string]any{"optional": nil})
	if !factoryStepByKey(t, fx.flow, fx.look).Optional {
		t.Fatal("an older client cleared the setting")
	}
	fx.agentMoves(t, long, map[string]any{"status": fx.ship}).Want(http.StatusOK)
	fx.agentMoves(t, unsorted, map[string]any{"status": fx.look}).Want(http.StatusOK)
	fx.wantRefused(t, fx.agentMoves(t, unsorted, map[string]any{"status": fx.ship}), fx.look)
}

func TestPersonStepDraftKeepsTheSetting(t *testing.T) {
	fx := newPersonFixture(t)
	yes, no := true, false
	publish := func(optional *bool) bool {
		t.Helper()
		doc := FactoryDraftDocument{Name: fx.flow.Name, Steps: draftStepsForTest(fx.flow.Steps), BaseVersion: fx.flow.Version}
		for i := range doc.Steps {
			if doc.Steps[i].StatusKey == fx.look {
				doc.Steps[i].Optional = optional
			}
			doc.Steps[i].StepFactory.Optional = false
		}
		at := func(method, suffix string, body any) *http.Request {
			return withURLParam(workflowRequest(method, "/api/issue-workflows/"+fx.flow.ID+suffix, body), "id", fx.flow.ID)
		}
		testutil.Call(t, testHandler.SaveIssueWorkflowDraft, at("PUT", "/draft", doc)).Want(http.StatusOK)
		var out IssueWorkflowResponse
		testutil.Call(t, testHandler.PublishIssueWorkflowDraft, at("POST", "/draft/publish", map[string]any{})).Want(http.StatusOK).JSON(&out)
		fx.flow = out
		return factoryStepByKey(t, fx.flow, fx.look).Optional
	}
	for i, tc := range []struct {
		given *bool
		want  bool
	}{{nil, false}, {&yes, true}, {nil, true}, {&no, false}} {
		if got := publish(tc.given); got != tc.want {
			t.Fatalf("draft %d: optional = %v, want %v", i, got, tc.want)
		}
	}
}

func TestPersonStepHoldsATaskInItsProject(t *testing.T) {
	fx := newPersonFixture(t)
	elsewhere := createWorkflowTestProject(t, "Lager "+fx.repo)
	id := fx.task(t, fx.look, nil)
	for _, to := range []any{elsewhere, nil} {
		fx.wantRefused(t, fx.agentMoves(t, id, map[string]any{"project_id": to}), fx.look)
		fx.wantRefused(t, fx.agentMoves(t, id, map[string]any{"project_id": to, "status": "done"}), fx.look)
	}
	updateIssueForTest(t, id, map[string]any{"project_id": elsewhere}).Want(http.StatusOK)
}

// Without a workflow that names a person nothing changes for an agent.
func TestPersonStepLeavesOrdinaryTasksAlone(t *testing.T) {
	fx := newPersonFixture(t)
	plain := createWorkflowTestProject(t, "Ohne Ablauf "+fx.repo)
	for name, project := range map[string]any{"in a project": plain, "in none": nil} {
		id := createFactoryIssueForTest(t, plain, name, "todo", map[string]any{"project_id": project})
		for _, status := range []string{"in_progress", "blocked", "in_review", "done", "todo", "done"} {
			fx.agentMoves(t, id, map[string]any{"status": status}).Want(http.StatusOK)
		}
	}
}

// The row may have moved between the check and the write: what counts is where
// the task stands when the write has it.
func TestPersonStepIsCheckedOnTheLockedRow(t *testing.T) {
	fx := newPersonFixture(t)
	ctx := context.WithValue(context.Background(), wakeupActorKey{}, wakeupActor{kind: "agent", id: fx.agentID})
	raw := map[string]json.RawMessage{"status": json.RawMessage(`"done"`)}
	writes := map[string]func(db.Issue, db.UpdateIssueParams) error{
		"fields": func(i db.Issue, p db.UpdateIssueParams) error {
			_, _, err := testHandler.updateIssueWithStatusGuard(ctx, i.WorkspaceID, "done", p, raw, false)
			return err
		},
		"with a description": func(i db.Issue, p db.UpdateIssueParams) error {
			_, _, _, err := testHandler.updateIssueAtomically(ctx, i.WorkspaceID, p, raw, nil, nil, nil, nil, nil, "done", false)
			return err
		},
		"batch": func(i db.Issue, p db.UpdateIssueParams) error {
			_, err := testHandler.writeBatchIssue(ctx, i.WorkspaceID, i, &p, raw, false, "done", nil, nil)
			return err
		},
	}
	for name, write := range writes {
		id := fx.task(t, fx.ship, nil)
		seen, err := testHandler.Queries.GetIssue(ctx, parseUUID(id))
		if err != nil {
			t.Fatal(err)
		}
		params := moveParams(seen, "done")
		params.ExpectedRevision = pgtype.Int8{}
		if _, err := testHandler.applyIssueWorkflow(ctx, seen, &params, true, false, false, nil); err != nil {
			t.Fatalf("%s: the first check refused: %v", name, err)
		}
		updateIssueForTest(t, id, map[string]any{"status": fx.work}).Want(http.StatusOK)
		if err := write(seen, params); err == nil || !strings.Contains(err.Error(), fx.look) {
			t.Errorf("%s: the write went through: %v", name, err)
		}
		wantStatus(t, id, fx.work)
	}
}

func TestPersonStepTwoMovesAtOnce(t *testing.T) {
	fx := newPersonFixture(t)
	for range 4 {
		id := fx.task(t, fx.ship, nil)
		// A person sends it back while the agent finishes it: either the agent
		// was first and the person reopened it, or the agent is refused.
		person := withURLParam(newRequest("PUT", "/api/issues/"+id, map[string]any{"status": fx.work}), "id", id)
		agent := fx.by(t, withURLParam(newRequest("PUT", "/api/issues/"+id, map[string]any{"status": "done"}), "id", id), id)
		codes := race(testHandler.UpdateIssue, person, agent)
		if codes[0] != http.StatusOK || (codes[1] != http.StatusOK && codes[1] != http.StatusConflict) {
			t.Fatalf("codes = %v", codes)
		}
		wantStatus(t, id, fx.work)
	}
}

// merges reports a merged pull request for the task. byRun is the run that made
// the merge, when the machine knows of one.
func (fx *personFixture) merges(t *testing.T, number int, title, base, byRun string, marked bool) {
	t.Helper()
	item := map[string]any{
		"repo_owner": "atelier", "repo_name": fx.repo, "number": number, "title": title, "base_branch": base,
		"state": "merged", "merged": true, "created_at": openedAt, "updated_at": mergedAt, "merged_at": mergedAt,
	}
	if marked {
		item["merged_by_run"] = true
	}
	body := map[string]any{"pull_requests": []map[string]any{item}}
	if byRun != "" {
		body["task_id"] = byRun
	}
	testutil.Call(t, testHandler.SyncDaemonGitHubPRs, withURLParam(newLocalPRDaemonRequest("POST", "/api/daemon/workspaces/"+testWorkspaceID+"/github/sync-prs",
		body, testWorkspaceID, "daemon-atelier", testUserID), "workspaceId", testWorkspaceID)).Want(http.StatusOK)
}

func (fx *personFixture) notices(t *testing.T, issueID string) int {
	t.Helper()
	return dbfx.Count(t, `SELECT count(*) FROM comment WHERE issue_id = $1 AND notice->>'code' = 'merged_before_person'`, issueID)
}

func TestPersonStepKeepsWhatAnAgentMerged(t *testing.T) {
	fx := newPersonFixture(t)
	number := 0
	// The step is the workflow's own, then the workspace's setting.
	for _, mergedStep := range []string{fx.ship, ""} {
		fx.edit(t, map[string]any{"merged_status_key": mergedStep}, "", nil)
		target := mergedStep
		if target == "" {
			target = "done"
		}
		for _, from := range []string{fx.work, fx.look} {
			id := fx.task(t, from, nil)
			run := createHandlerTestTaskForAgentOnIssue(t, fx.agentID, id)
			number++
			fx.merges(t, number, fx.identifier(t, id)+" Kragen", "becken", run, true)
			wantStatus(t, id, fx.look)
			if fx.notices(t, id) != 1 {
				t.Fatalf("from %s to %s: %d notices", from, target, fx.notices(t, id))
			}
			wantNotice(t, id, "merged_before_person")
			if n := dbfx.Count(t, `SELECT count(*) FROM github_pull_request WHERE repo_name = $1 AND pr_number = $2 AND state = 'merged'`, fx.repo, number); n != 1 {
				t.Fatal("the merge is not recorded")
			}
			// The same news again changes nothing.
			fx.merges(t, number, fx.identifier(t, id)+" Kragen", "becken", run, true)
			wantStatus(t, id, fx.look)
			if fx.notices(t, id) != 1 {
				t.Fatal("told twice")
			}
		}
		// Past the person, the merge does what it does today.
		id := fx.task(t, fx.ship, nil)
		number++
		fx.merges(t, number, fx.identifier(t, id)+" Kragen", "becken", createHandlerTestTaskForAgentOnIssue(t, fx.agentID, id), true)
		wantStatus(t, id, target)
		// So does one whose author nobody knows: an older machine, a run that
		// only touched the pull request, a run of nobody here, a webhook.
		for _, who := range []struct {
			run    string
			marked bool
		}{{"", false}, {"", true}, {createHandlerTestTaskForAgentOnIssue(t, fx.agentID, id), false}, {"00000000-0000-4000-8000-000000000001", true}} {
			id := fx.task(t, fx.work, nil)
			number++
			fx.merges(t, number, fx.identifier(t, id)+" Kragen", "becken", who.run, who.marked)
			wantStatus(t, id, target)
			if fx.notices(t, id) != 0 {
				t.Fatalf("%+v: told of an unknown author", who)
			}
		}
	}
}

// Where the GitHub App is installed a run merges with the App's token, and the
// forge says so.
func TestPersonStepKeepsWhatTheAppsOwnAccountMerged(t *testing.T) {
	fx := newPersonFixture(t)
	t.Setenv("GITHUB_APP_ID", "")
	t.Setenv("GITHUB_APP_BOT_USER_ID", "")
	t.Setenv("GITHUB_APP_SLUG", "atelier-helfer")
	ctx := context.Background()
	for i, tc := range []struct{ login, want string }{
		{"Atelier-Helfer[bot]", fx.look}, {"atelier-helfer", "done"}, {"anderer-dienst[bot]", "done"}, {"", "done"},
	} {
		id := fx.task(t, fx.work, nil)
		raw, err := json.Marshal(map[string]any{
			"action": "closed",
			"pull_request": map[string]any{
				"number": i + 1, "title": fx.identifier(t, id) + " Ärmel", "html_url": "https://example.com/" + tc.login, "state": "closed", "merged": true,
				"merged_at": mergedAt, "closed_at": mergedAt, "created_at": openedAt, "updated_at": mergedAt,
				"head": map[string]any{"ref": "ärmel", "sha": "abc"}, "base": map[string]any{"ref": "becken"},
				"merged_by": map[string]any{"login": tc.login},
			},
			"repository":   map[string]any{"name": fx.repo, "owner": map[string]any{"login": "atelier"}},
			"installation": map[string]any{"id": 30990777},
		})
		if err != nil {
			t.Fatal(err)
		}
		var payload ghPullRequestPayload
		if err := json.Unmarshal(raw, &payload); err != nil {
			t.Fatal(err)
		}
		testHandler.mirrorPullRequestForWorkspace(ctx, parseUUID(testWorkspaceID), 30990777, &payload, prLinkPolicy{unrestricted: true})
		wantStatus(t, id, tc.want)
		if told := fx.notices(t, id) == 1; told != (tc.want == fx.look) {
			t.Errorf("merged by %q: told = %v", tc.login, told)
		}
	}
}

func TestPersonStepWhenAnAgentLinksAMergedPullRequest(t *testing.T) {
	fx := newPersonFixture(t)
	fx.merges(t, 1, "Kragen", "becken", "", false)
	fx.merges(t, 2, "Saum", "becken", "", false)
	link := func(id string, number int) *http.Request {
		return linkRequest(id, "/pull-requests", "POST", map[string]any{"url": fmt.Sprintf("https://github.com/atelier/%s/pull/%d", fx.repo, number)})
	}
	byAgent, byPerson := fx.task(t, fx.work, nil), fx.task(t, fx.work, nil)
	testutil.Call(t, testHandler.LinkIssuePullRequest, fx.by(t, link(byAgent, 1), byAgent)).Want(http.StatusOK)
	wantStatus(t, byAgent, fx.look)
	wantNotice(t, byAgent, "merged_before_person")
	testutil.Call(t, testHandler.LinkIssuePullRequest, link(byPerson, 2)).Want(http.StatusOK)
	wantStatus(t, byPerson, "done")
}

// A version is a task like another: a promotion an agent merged does not take
// it past the person who opens the last branch.
func TestPersonStepHoldsAVersion(t *testing.T) {
	for name, tc := range map[string]struct {
		prepared, marked bool
		want             int
	}{
		"prepared, an agent merged": {true, true, 1},
		"made by the merge itself":  {false, true, 1},
		"nobody knows who merged":   {true, false, 2},
	} {
		t.Run(name, func(t *testing.T) {
			fx := newRoadFixture(t, nil)
			testutil.Call(t, testHandler.SetIssueWorkflowHandoff, withURLParams(workflowRequest("PUT", "/api/issue-workflows/"+fx.versions.ID+"/handoffs/"+fx.proof,
				map[string]any{"handler": map[string]any{"type": "member", "id": testUserID}}), "id", fx.versions.ID, "status", fx.proof)).Want(http.StatusOK)
			fx.merge(t, merge{number: 1, title: "Eins", head: "f/1", base: "becken", minute: 1})
			if tc.prepared {
				fx.prepare(t, nil).Want(http.StatusCreated)
			}
			// Straight to the last branch, over the one a person holds.
			req := fx.request(merge{number: 2, title: "Hinaus", head: "becken", base: "schaufenster", minute: 2})
			if tc.marked {
				var body map[string]any
				if err := json.NewDecoder(req.Body).Decode(&body); err != nil {
					t.Fatal(err)
				}
				body["pull_requests"].([]any)[0].(map[string]any)["merged_by_run"] = true
				body["task_id"] = createHandlerTestTaskForAgentOnIssue(t, fx.agentID, "")
				req = withURLParam(newLocalPRDaemonRequest("POST", "/api/daemon/workspaces/"+testWorkspaceID+"/github/sync-prs",
					body, testWorkspaceID, "daemon-roads", testUserID), "workspaceId", testWorkspaceID)
			}
			testutil.Call(t, testHandler.SyncDaemonGitHubPRs, req).Want(http.StatusOK)
			read := fx.read(t)
			if len(read.Versions) != 1 || read.Versions[0].ReleasedAt == nil || arrivalsOf(read.Versions[0].Arrivals) != "schaufenster#2!trocken/halle" {
				t.Fatalf("the arrival is not recorded: %+v", read.Versions)
			}
			want := []string{"", fx.proof, fx.shown}[tc.want]
			if got := read.Versions[0].Issue.Status; got != want {
				t.Fatalf("the version is on %s, want %s", got, want)
			}
			if tc.marked {
				wantNotice(t, read.Versions[0].Issue.ID, "merged_before_person")
			}
		})
	}
}

// A release nobody has a task for gets one, on the person's step first.
func TestPersonStepHoldsANewRelease(t *testing.T) {
	fx := newPersonFixture(t)
	setProjectWorkflow(t, fx.projectID, map[string]any{"workflow_id": fx.flow.ID}).Want(http.StatusOK)
	fx.edit(t, map[string]any{"released_status_key": fx.ship}, "", nil)
	testutil.Call(t, testHandler.CreateProjectResource, withURLParam(workflowRequest("POST", "/api/projects/"+fx.projectID+"/resources", map[string]any{
		"resource_type": "github_repo", "resource_ref": map[string]any{"url": "git@github.com:atelier/" + fx.repo + ".git", "release_branch": "fenster"},
	}), "id", fx.projectID)).Want(http.StatusCreated)
	dbfx.Exec(t, `UPDATE project_resource SET release_branch_since = $1 WHERE project_id = $2`, openedAt, fx.projectID)
	fx.merges(t, 1, "Kollektion", "fenster", createHandlerTestTaskForAgentOnIssue(t, fx.agentID, ""), true)
	var id, status string
	dbfx.QueryRow(t, `SELECT id::text, status FROM issue WHERE project_id = $1 AND title = 'Kollektion'`, fx.projectID).Scan(&id, &status)
	if status != fx.look {
		t.Fatalf("the release is on %s, want %s", status, fx.look)
	}
	wantNotice(t, id, "merged_before_person")

	// A task kept on the step carries its release: no second one is made.
	task := fx.task(t, fx.work, nil)
	fx.merges(t, 2, fx.identifier(t, task)+" Hut", "fenster", createHandlerTestTaskForAgentOnIssue(t, fx.agentID, task), true)
	wantStatus(t, task, fx.look)
	if n := countLinkRows(t, `SELECT count(*) FROM issue WHERE project_id = $1 AND title LIKE '%Hut'`, fx.projectID); n != 0 {
		t.Fatalf("%d tasks for a release that has one", n)
	}
	// One that was given up carries nothing.
	gone := fx.task(t, fx.work, nil)
	updateIssueForTest(t, gone, map[string]any{"status": "cancelled"}).Want(http.StatusOK)
	fx.merges(t, 3, fx.identifier(t, gone)+" Schal", "fenster", createHandlerTestTaskForAgentOnIssue(t, fx.agentID, gone), true)
	wantStatus(t, gone, "cancelled")
	if n := countLinkRows(t, `SELECT count(*) FROM issue WHERE project_id = $1 AND title LIKE '%Schal'`, fx.projectID); n != 1 {
		t.Fatalf("%d tasks for the release of a task given up, want 1", n)
	}
}

func TestPersonStepHoldsAManagedRun(t *testing.T) {
	fx := newPersonFixture(t)
	setColumn := func(key string) {
		testutil.Call(t, testHandler.UpdateIssueWorkflow, withURLParam(workflowRequest("PATCH", "/api/issue-workflows/"+fx.flow.ID, map[string]any{
			"steps": []map[string]any{{"status_key": "backlog"}, {"status_key": "todo"}, {"status_key": key, "handler": map[string]any{"type": "member", "id": testUserID}},
				{"status_key": "in_progress"}, {"status_key": "blocked"}},
		}), "id", fx.flow.ID)).Want(http.StatusOK)
	}
	setColumn(fx.look)
	runtimeID := dbfx.Runtime(t, "managed "+fx.repo, testutil.Cols{"provider": "qoder_cloud"})
	agentID := dbfx.Agent(t, "managed "+fx.repo, runtimeID)
	id := fx.task(t, "todo", nil)
	dbfx.Exec(t, `UPDATE issue SET assignee_type = 'agent', assignee_id = $2 WHERE id = $1`, id, agentID)
	task := dbfx.Task(t, agentID, testutil.Cols{"issue_id": id, "runtime_id": runtimeID, "status": "dispatched", "dispatched_at": testutil.Raw("now()")})
	if _, err := testHandler.TaskService.StartTask(context.Background(), parseUUID(task)); err != nil {
		t.Fatal(err)
	}
	wantStatus(t, id, "todo")
}

// lanes gives the first studio three lanes: two with the person's step and one
// without.
func (fx *personFixture) lanes(t *testing.T) {
	t.Helper()
	fx.edit(t, map[string]any{"lanes": []map[string]any{{"key": "gala", "name": "Gala"}, {"key": "alltag", "name": "日常"}, {"key": "fest", "name": "Праздник"}}},
		fx.look, map[string]any{"lane_keys": []string{"gala", "fest"}})
}

func laneRequest(id string, lane any) *http.Request {
	return linkRequest(id, "/lane", "PUT", map[string]any{"lane_key": lane})
}

func wantLane(t *testing.T, id, want string) {
	t.Helper()
	var lane string
	if err := testPool.QueryRow(context.Background(), `SELECT COALESCE(lane_key, '') FROM issue WHERE id = $1`, id).Scan(&lane); err != nil {
		t.Fatal(err)
	}
	if lane != want {
		t.Fatalf("lane = %q, want %q", lane, want)
	}
}

func TestPersonStepHoldsATasksLane(t *testing.T) {
	fx := newPersonFixture(t)
	fx.lanes(t)
	sorts := func(id string, lane any) *testutil.Response {
		return testutil.Call(t, testHandler.SetIssueLane, fx.by(t, laneRequest(id, lane), id))
	}
	for _, status := range []string{"todo", fx.work, fx.look} {
		id := fx.task(t, status, nil)
		sorts(id, "gala").Want(http.StatusOK)
		sorts(id, "fest").Want(http.StatusOK)
		fx.wantRefused(t, sorts(id, "alltag"), fx.look)
		fx.wantRefused(t, sorts(id, nil), fx.look)
		wantLane(t, id, "fest")
		sorts(id, "fest").Want(http.StatusOK)
		sorts(id, "nirgends").Want(http.StatusBadRequest)

		// A person sorts as they like, and the agent may add the step again.
		testutil.Call(t, testHandler.SetIssueLane, laneRequest(id, "alltag")).Want(http.StatusOK)
		sorts(id, "gala").Want(http.StatusOK)
		testutil.Call(t, testHandler.SetIssueLane, laneRequest(id, nil)).Want(http.StatusOK)
		sorts(id, "alltag").Want(http.StatusOK)
	}
	// Past the step nothing is left to drop.
	past := fx.task(t, fx.ship, nil)
	sorts(past, "gala").Want(http.StatusOK)
	sorts(past, "alltag").Want(http.StatusOK)
	// Blocking changes nothing of where it stands.
	blocked := fx.task(t, fx.work, nil)
	sorts(blocked, "gala").Want(http.StatusOK)
	fx.agentMoves(t, blocked, map[string]any{"status": "blocked"}).Want(http.StatusOK)
	fx.wantRefused(t, sorts(blocked, "alltag"), fx.look)
	// A step only for tasks sent there is not ahead of the others.
	fx.edit(t, map[string]any{}, fx.look, map[string]any{"optional": true})
	sorts(blocked, "alltag").Want(http.StatusOK)
}

// A starting point brings its lane along, so it is held to the same rule.
func TestPersonStepHoldsATasksStartingPoint(t *testing.T) {
	fx := newPersonFixture(t)
	fx.lanes(t)
	point := func(key, lane string) map[string]any {
		return map[string]any{"key": key, "name": key, "lane_key": lane,
			"sections": []map[string]any{{"key": "notes-" + key, "title": "Notes " + key, "kind": "text"}}}
	}
	fx.edit(t, map[string]any{"starting_points": []map[string]any{
		point("anlass", "gala"), point("kurz", "alltag"), point("lang", "fest"), point("offen", ""),
	}}, "", nil)
	request := func(id, key string) *http.Request {
		return linkRequest(id, "/dossier/start", "PUT", map[string]any{"key": key})
	}
	begins := func(id, key string) *testutil.Response {
		return testutil.Call(t, testHandler.SetIssueDossierStart, fx.by(t, request(id, key), id))
	}
	written := func(id string) (text, meta string) {
		t.Helper()
		if err := testPool.QueryRow(context.Background(), `SELECT COALESCE(description, ''), metadata::text FROM issue WHERE id = $1`, id).Scan(&text, &meta); err != nil {
			t.Fatal(err)
		}
		return text, meta
	}

	id := fx.task(t, fx.work, nil)
	begins(id, "anlass").Want(http.StatusOK)
	wantLane(t, id, "gala")
	text, meta := written(id)
	fx.wantRefused(t, begins(id, "kurz"), fx.look)
	wantLane(t, id, "gala")
	if nowText, nowMeta := written(id); nowText != text || nowMeta != meta {
		t.Fatalf("a refused start wrote %q %s", nowText, nowMeta)
	}
	// The step stays ahead on the other lane, and a start without one keeps it.
	begins(id, "lang").Want(http.StatusOK)
	wantLane(t, id, "fest")
	begins(id, "offen").Want(http.StatusOK)
	wantLane(t, id, "fest")

	// A person begins as they like.
	testutil.Call(t, testHandler.SetIssueDossierStart, request(id, "kurz")).Want(http.StatusOK)
	wantLane(t, id, "alltag")
	if text, _ := written(id); !strings.Contains(text, "Notes kurz") {
		t.Fatalf("the person's start was not laid out: %q", text)
	}
}

// What counts for a lane too is where the task stands when the write has it.
func TestPersonStepLaneIsCheckedOnTheLockedRow(t *testing.T) {
	fx := newPersonFixture(t)
	fx.lanes(t)
	ctx := context.WithValue(context.Background(), wakeupActorKey{}, wakeupActor{kind: "agent", id: fx.agentID})
	id := fx.task(t, fx.ship, nil)
	dbfx.Exec(t, `UPDATE issue SET lane_key = 'gala' WHERE id = $1`, id)
	seen, err := testHandler.Queries.GetIssue(ctx, parseUUID(id))
	if err != nil {
		t.Fatal(err)
	}
	updateIssueForTest(t, id, map[string]any{"status": fx.work}).Want(http.StatusOK)
	if _, err := testHandler.setLane(ctx, seen, pgtype.Text{String: "alltag", Valid: true}); err == nil || !strings.Contains(err.Error(), fx.look) {
		t.Fatalf("the lane was written: %v", err)
	}
	wantLane(t, id, "gala")

	// An agent's lane and its move at once: never both past the person.
	for range 4 {
		id := fx.task(t, fx.work, nil)
		dbfx.Exec(t, `UPDATE issue SET lane_key = 'gala' WHERE id = $1`, id)
		lane := fx.by(t, laneRequest(id, "alltag"), id)
		move := fx.by(t, withURLParam(newRequest("PUT", "/api/issues/"+id, map[string]any{"status": fx.ship}), "id", id), id)
		codes := race(func(w http.ResponseWriter, r *http.Request) {
			if strings.HasSuffix(r.URL.Path, "/lane") {
				testHandler.SetIssueLane(w, r)
				return
			}
			testHandler.UpdateIssue(w, r)
		}, lane, move)
		if codes[0] != http.StatusConflict || codes[1] != http.StatusConflict {
			t.Fatalf("codes = %v", codes)
		}
		wantStatus(t, id, fx.work)
		wantLane(t, id, "gala")
	}
}

// shop is a project that follows the first studio itself, so a task that comes
// from elsewhere is under it.
func (fx *personFixture) shop(t *testing.T) string {
	t.Helper()
	id := createWorkflowTestProject(t, "Werkstatt "+fx.repo)
	dbfx.Exec(t, `UPDATE project SET workflow_id = $2 WHERE id = $1`, id, fx.flow.ID)
	return id
}

// wantBatchRefuses has an agent change two tasks at once, dry and for good: the
// one waits for the person, the other goes through.
func (fx *personFixture) wantBatchRefuses(t *testing.T, updates map[string]any, held, free string) {
	t.Helper()
	for _, dry := range []bool{true, false} {
		var out struct {
			Results []struct {
				IssueID string `json:"issue_id"`
				Outcome string `json:"outcome"`
				Code    string `json:"code"`
			} `json:"results"`
		}
		testutil.Call(t, testHandler.BatchUpdateIssues, fx.by(t, workflowRequest("POST", "/api/issues/batch-update", map[string]any{
			"issue_ids": []string{held, free}, "updates": updates, "dry_run": dry,
		}), "")).Want(http.StatusOK).JSON(&out)
		for _, r := range out.Results {
			if (r.Code == "waits_for_person") != (r.IssueID == held) || (r.Outcome == "skipped") != (r.IssueID == held) {
				t.Fatalf("batch (dry %v) = %+v", dry, out.Results)
			}
		}
		if len(out.Results) != 2 {
			t.Fatalf("batch (dry %v) = %+v", dry, out.Results)
		}
	}
}

func TestPersonStepHoldsATaskBeforeItInItsProject(t *testing.T) {
	fx := newPersonFixture(t)
	elsewhere := createWorkflowTestProject(t, "Lager "+fx.repo)
	// Not begun, or on its first step: it may still be filed elsewhere.
	for _, status := range []string{"backlog", "todo", fx.work} {
		id := fx.task(t, status, nil)
		fx.agentMoves(t, id, map[string]any{"project_id": elsewhere}).Want(http.StatusOK)
	}
	// Begun, and back: the step is ahead again.
	back := fx.task(t, fx.ship, nil)
	fx.agentMoves(t, back, map[string]any{"status": "todo"}).Want(http.StatusOK)
	for _, to := range []any{elsewhere, nil} {
		fx.wantRefused(t, fx.agentMoves(t, back, map[string]any{"project_id": to}), fx.look)
		fx.wantRefused(t, fx.agentMoves(t, back, map[string]any{"project_id": to, "status": "done"}), fx.look)
	}
	free := fx.task(t, fx.ship, nil)
	fx.wantBatchRefuses(t, map[string]any{"project_id": elsewhere}, back, free)
	// The history of another project says nothing of this one.
	updateIssueForTest(t, back, map[string]any{"project_id": elsewhere}).Want(http.StatusOK)
	updateIssueForTest(t, back, map[string]any{"project_id": fx.shop(t)}).Want(http.StatusOK)
	fx.wantRefused(t, fx.agentMoves(t, back, map[string]any{"project_id": elsewhere}), fx.look)
	dbfx.Exec(t, `INSERT INTO activity_log (id, workspace_id, issue_id, actor_type, action) VALUES (gen_random_uuid(), $1, $2, 'member', 'project_changed')`, testWorkspaceID, back)
	fx.agentMoves(t, back, map[string]any{"project_id": elsewhere}).Want(http.StatusOK)
}

func TestPersonStepHoldsATaskThatEntersAProject(t *testing.T) {
	fx := newPersonFixture(t)
	shop := fx.shop(t)
	plain := createWorkflowTestProject(t, "Lager "+fx.repo)
	outside := func(status string) string {
		return createFactoryIssueForTest(t, plain, "Schal", status, nil)
	}
	done := outside("done")
	fx.wantRefused(t, fx.agentMoves(t, done, map[string]any{"project_id": shop}), fx.look)
	fx.wantRefused(t, fx.agentMoves(t, done, map[string]any{"project_id": shop, "title": "Schal, lang"}), fx.look)
	todo := outside("todo")
	fx.wantRefused(t, fx.agentMoves(t, todo, map[string]any{"project_id": shop, "status": fx.ship}), fx.look)
	wantStatus(t, todo, "todo")
	fx.agentMoves(t, todo, map[string]any{"project_id": shop, "status": fx.look}).Want(http.StatusOK)
	fx.agentMoves(t, outside("todo"), map[string]any{"project_id": shop}).Want(http.StatusOK)
	fx.wantBatchRefuses(t, map[string]any{"project_id": shop}, done, outside("todo"))

	// A person files a finished task where they like.
	updateIssueForTest(t, done, map[string]any{"project_id": shop}).Want(http.StatusOK)
	wantStatus(t, done, "done")
}

// An agent may create a task on a later step. Once a pull request makes it
// real work, that work goes through the person.
func TestPersonStepHoldsWorkAnAgentCreatesPastIt(t *testing.T) {
	fx := newPersonFixture(t)
	creates := func() string {
		t.Helper()
		var issue IssueResponse
		testutil.Call(t, testHandler.CreateIssue, fx.by(t, newRequest("POST", "/api/issues?workspace_id="+testWorkspaceID, map[string]any{
			"title": "Futter " + uniqueSuffix(t), "status": fx.ship, "project_id": fx.projectID, "workflow_id": fx.flow.ID,
		}), "")).Want(http.StatusCreated).JSON(&issue)
		t.Cleanup(func() {
			testPool.Exec(context.Background(), `DELETE FROM issue_step_passage WHERE issue_id = $1`, issue.ID)
			testPool.Exec(context.Background(), testutil.DeleteIssueByID, issue.ID)
		})
		return issue.ID
	}
	link := func(id string, number int) {
		t.Helper()
		testutil.Call(t, testHandler.LinkIssuePullRequest, fx.by(t, linkRequest(id, "/pull-requests", "POST",
			map[string]any{"url": fmt.Sprintf("https://github.com/atelier/%s/pull/%d", fx.repo, number)}), id)).Want(http.StatusOK)
	}
	fx.agentMoves(t, creates(), map[string]any{"status": "done"}).Want(http.StatusOK)

	fx.merges(t, 1, "Futter", "becken", "", false)
	merged := creates()
	link(merged, 1)
	wantStatus(t, merged, fx.look)
	wantNotice(t, merged, "merged_before_person")

	byHand := creates()
	dbfx.Exec(t, `INSERT INTO issue_pull_request (issue_id, pull_request_id) SELECT $1, pull_request_id FROM issue_pull_request WHERE issue_id = $2`, byHand, merged)
	fx.wantRefused(t, fx.agentMoves(t, byHand, map[string]any{"status": "done"}), fx.look)
	fx.agentMoves(t, byHand, map[string]any{"status": fx.look}).Want(http.StatusOK)
	updateIssueForTest(t, byHand, map[string]any{"status": fx.ship}).Want(http.StatusOK)
	fx.agentMoves(t, byHand, map[string]any{"status": "done"}).Want(http.StatusOK)

	// A person placed it further themselves.
	placed := creates()
	dbfx.Exec(t, `INSERT INTO issue_pull_request (issue_id, pull_request_id) SELECT $1, pull_request_id FROM issue_pull_request WHERE issue_id = $2`, placed, merged)
	dbfx.Exec(t, `INSERT INTO activity_log (id, workspace_id, issue_id, actor_type, action) VALUES (gen_random_uuid(), $1, $2, 'member', 'status_changed')`, testWorkspaceID, placed)
	fx.agentMoves(t, placed, map[string]any{"status": "done"}).Want(http.StatusOK)
}
