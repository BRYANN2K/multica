package handler

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/multica-ai/multica/server/internal/events"
	"github.com/multica-ai/multica/server/internal/middleware"
	"github.com/multica-ai/multica/server/internal/testutil"
	"github.com/multica-ai/multica/server/internal/util"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
	"github.com/multica-ai/multica/server/pkg/panelblocks"
	"github.com/multica-ai/multica/server/pkg/protocol"
)

// panelMember is a member of its own, so each test counts only its own views.
func panelMember(t *testing.T) string {
	t.Helper()
	userID := createWorkspaceMemberUser(t, "Ada", fmt.Sprintf("panel-%d@multica.test", time.Now().UnixNano()))
	t.Cleanup(func() {
		testPool.Exec(context.Background(), `DELETE FROM panel_view_revision WHERE view_id IN (SELECT id FROM panel_view WHERE owner_id = $1)`, userID)
		testPool.Exec(context.Background(), `DELETE FROM panel_view WHERE owner_id = $1`, userID)
	})
	return userID
}

// panelRequest is a request as the workspace middleware leaves it.
func panelRequest(userID, method, path string, body any) *http.Request {
	req := newRequestAs(userID, method, path, body)
	return req.WithContext(middleware.SetMemberContext(req.Context(), testWorkspaceID, db.Member{
		UserID: util.MustParseUUID(userID), WorkspaceID: util.MustParseUUID(testWorkspaceID), Role: "member",
	}))
}

func panelRun(req *http.Request, agentID, taskID string) *http.Request {
	req.Header.Set("X-Actor-Source", "task_token")
	req.Header.Set("X-Agent-ID", agentID)
	req.Header.Set("X-Task-ID", taskID)
	return req
}

func panelList(t *testing.T, req *http.Request) []PanelViewResponse {
	t.Helper()
	var views []PanelViewResponse
	testutil.Call(t, testHandler.ListPanelViews, req).Want(http.StatusOK).JSON(&views)
	return views
}

func panelCreate(t *testing.T, req *http.Request, status int) PanelViewResponse {
	t.Helper()
	var view PanelViewResponse
	testutil.Call(t, testHandler.CreatePanelView, req).Want(status).JSON(&view)
	return view
}

// writtenBy checks who made what a view shows now.
func writtenBy(t *testing.T, view PanelViewResponse, byType, byID string) {
	t.Helper()
	if view.ChangedByType != byType || view.ChangedByID != byID {
		t.Fatalf("changed by %s %s, want %s %s", view.ChangedByType, view.ChangedByID, byType, byID)
	}
}

// onView runs a handler that names a view in its path.
func onView(t *testing.T, handler http.HandlerFunc, req *http.Request, id string) *testutil.Response {
	t.Helper()
	return testutil.Call(t, handler, withURLParam(req, "id", id))
}

func note(text string) []map[string]any {
	return []map[string]any{{"type": "note", "config": map[string]any{"text": text}}}
}

func TestPanelViewCreateChangeAndUndo(t *testing.T) {
	if testHandler == nil {
		t.Skip("database not available")
	}
	ada := panelMember(t)
	var published []events.Event
	testHandler.Bus.Subscribe(protocol.EventPanelViewChanged, func(e events.Event) {
		if e.MemberPrivateUserID == ada {
			published = append(published, e)
		}
	})

	body := map[string]any{"title": "", "slot": "overview", "place_kind": "overview", "kind": "blocks", "blocks": note("one")}
	first := panelCreate(t, panelRequest(ada, http.MethodPost, "/api/panel-views", body), http.StatusCreated)
	if first.OwnerID != ada || first.CreatedByType != "member" || first.Revision != 1 || !first.CanUndo ||
		len(first.Blocks) != 1 || first.Blocks[0].ID == "" || first.Blocks[0].Size != "full" {
		t.Fatalf("created = %+v", first)
	}

	// The same usual view at the same place is one view: creating it changes it.
	body["blocks"] = note("two")
	second := panelCreate(t, panelRequest(ada, http.MethodPost, "/api/panel-views", body), http.StatusOK)
	if second.ID != first.ID || second.Revision != 2 {
		t.Fatalf("second create = %+v, want the first view at revision 2", second)
	}

	var changed PanelViewResponse
	onView(t, testHandler.UpdatePanelView, panelRequest(ada, http.MethodPatch, "/api/panel-views/"+first.ID,
		map[string]any{"blocks": note("three")}), first.ID).Want(http.StatusOK).JSON(&changed)
	if changed.Revision != 3 || !strings.Contains(string(changed.Blocks[0].Config), "three") {
		t.Fatalf("changed = %+v", changed)
	}

	undo := func() *testutil.Response {
		return onView(t, testHandler.UndoPanelView, panelRequest(ada, http.MethodPost, "/undo", nil), first.ID)
	}
	for _, want := range []string{"two", "one"} {
		var back PanelViewResponse
		undo().Want(http.StatusOK).JSON(&back)
		if !strings.Contains(string(back.Blocks[0].Config), want) || !back.CanUndo {
			t.Fatalf("undo gave %+v, want %q", back, want)
		}
	}
	// Undoing the first version removes the view.
	undo().Want(http.StatusNoContent)
	if views := panelList(t, panelRequest(ada, http.MethodGet, "/api/panel-views", nil)); len(views) != 0 {
		t.Fatalf("views after the last undo = %+v", views)
	}

	if len(published) != 6 {
		t.Fatalf("published %d events, want one per write", len(published))
	}
	payload, ok := published[0].Payload.(map[string]any)
	if !ok || len(payload) != 1 || payload["view_id"] != first.ID {
		t.Fatalf("payload = %#v, want the view id alone", published[0].Payload)
	}
}

func TestPanelViewsOfTheirOwnAreToldApartByTitle(t *testing.T) {
	if testHandler == nil {
		t.Skip("database not available")
	}
	ada := panelMember(t)
	create := func(title string, status int) PanelViewResponse {
		return panelCreate(t, panelRequest(ada, http.MethodPost, "/api/panel-views",
			map[string]any{"title": title, "place_kind": "overview", "kind": "blocks"}), status)
	}
	release := create("Release", http.StatusCreated)
	if other := create("Checks", http.StatusCreated); other.ID == release.ID {
		t.Fatal("two titles must be two views")
	}
	if again := create("Release", http.StatusOK); again.ID != release.ID {
		t.Fatalf("the same title made a second view: %+v", again)
	}
}

func TestPanelViewIsOneMembersOwn(t *testing.T) {
	if testHandler == nil {
		t.Skip("database not available")
	}
	ada, ben := panelMember(t), panelMember(t)
	body := map[string]any{"title": "Mine", "slot": "overview", "place_kind": "overview", "kind": "blocks", "blocks": note("private")}
	view := panelCreate(t, panelRequest(ada, http.MethodPost, "/api/panel-views", body), http.StatusCreated)

	if views := panelList(t, panelRequest(ben, http.MethodGet, "/api/panel-views", nil)); len(views) != 0 {
		t.Fatalf("another member sees %+v", views)
	}
	onView(t, testHandler.UpdatePanelView, panelRequest(ben, http.MethodPatch, "/v", map[string]any{"title": "Theirs"}), view.ID).Want(http.StatusNotFound)
	onView(t, testHandler.UndoPanelView, panelRequest(ben, http.MethodPost, "/v", nil), view.ID).Want(http.StatusNotFound)
	onView(t, testHandler.DeletePanelView, panelRequest(ben, http.MethodDelete, "/v", nil), view.ID).Want(http.StatusNotFound)
	// The same slot is a view of their own for the other member.
	if theirs := panelCreate(t, panelRequest(ben, http.MethodPost, "/api/panel-views", body), http.StatusCreated); theirs.ID == view.ID {
		t.Fatal("two members share a view")
	}
	onView(t, testHandler.DeletePanelView, panelRequest(ada, http.MethodDelete, "/v", nil), view.ID).Want(http.StatusNoContent)
}

func TestPanelViewLimits(t *testing.T) {
	if testHandler == nil {
		t.Skip("database not available")
	}
	ada := panelMember(t)
	blocks := func(n int) []map[string]any {
		out := make([]map[string]any, n)
		for i := range out {
			out[i] = map[string]any{"type": "runs"}
		}
		return out
	}
	valid := func() map[string]any {
		return map[string]any{"title": "View", "place_kind": "overview", "kind": "blocks"}
	}
	for name, change := range map[string]map[string]any{
		"no title":        {"title": " "},
		"long title":      {"title": strings.Repeat("é", panelblocks.MaxTitle+1)},
		"too many blocks": {"blocks": blocks(panelblocks.MaxBlocks + 1)},
		"large config":    {"blocks": note(strings.Repeat("x", panelblocks.MaxConfig))},
		"config no map":   {"blocks": []map[string]any{{"type": "note", "config": "text"}}},
		"same id":         {"blocks": []map[string]any{{"id": "a", "type": "runs"}, {"id": "a", "type": "runs"}}},
		"large page":      {"kind": "page", "html": strings.Repeat("x", panelblocks.MaxHTML+1)},
		"empty page":      {"kind": "page"},
		"page and blocks": {"kind": "page", "html": "<p>", "blocks": blocks(1)},
		"unknown kind":    {"kind": "frame"},
		"unknown place":   {"place_kind": "moon"},
		"slot elsewhere":  {"slot": "chat"},
		"not an id":       {"place_kind": "issue", "place_id": "MUL-1"},
	} {
		body := valid()
		for key, value := range change {
			body[key] = value
		}
		w := httptest.NewRecorder()
		testHandler.CreatePanelView(w, panelRequest(ada, http.MethodPost, "/api/panel-views", body))
		if w.Code != http.StatusBadRequest {
			t.Errorf("%s: status %d, want 400: %s", name, w.Code, w.Body.String())
		}
	}
	// A person's app may know a type this server does not.
	body := valid()
	body["blocks"] = []map[string]any{{"type": "newer_block"}}
	view := panelCreate(t, panelRequest(ada, http.MethodPost, "/api/panel-views", body), http.StatusCreated)
	onView(t, testHandler.UpdatePanelView, panelRequest(ada, http.MethodPatch, "/v", map[string]any{"html": ""}), view.ID).Want(http.StatusBadRequest)
}

func TestPanelViewKeepsTheLastRevisions(t *testing.T) {
	if testHandler == nil {
		t.Skip("database not available")
	}
	ada := panelMember(t)
	view := panelCreate(t, panelRequest(ada, http.MethodPost, "/api/panel-views",
		map[string]any{"title": "0", "place_kind": "overview", "kind": "blocks"}), http.StatusCreated)
	for i := 1; i <= panelViewRevisions+3; i++ {
		onView(t, testHandler.UpdatePanelView, panelRequest(ada, http.MethodPatch, "/v", map[string]any{"title": fmt.Sprint(i)}), view.ID).Want(http.StatusOK)
	}
	var kept int
	dbfx.QueryRow(t, `SELECT count(*) FROM panel_view_revision WHERE view_id = $1`, view.ID).Scan(&kept)
	if kept != panelViewRevisions {
		t.Fatalf("kept %d revisions, want %d", kept, panelViewRevisions)
	}
	var back PanelViewResponse
	for range panelViewRevisions {
		onView(t, testHandler.UndoPanelView, panelRequest(ada, http.MethodPost, "/v", nil), view.ID).Want(http.StatusOK).JSON(&back)
	}
	if back.Title != "3" || back.CanUndo {
		t.Fatalf("oldest kept = %+v, want title 3 with nothing left to undo", back)
	}
	onView(t, testHandler.UndoPanelView, panelRequest(ada, http.MethodPost, "/v", nil), view.ID).Want(http.StatusConflict)
}

func TestPanelViewsFromARun(t *testing.T) {
	if testHandler == nil {
		t.Skip("database not available")
	}
	ada := panelMember(t)
	// Ada's own agent, and one somebody else owns.
	own := createHandlerTestAgent(t, "PanelOwnAgent", []byte("[]"))
	dbfx.Exec(t, `UPDATE agent SET owner_id = $1 WHERE id = $2`, ada, own)
	shared := createHandlerTestAgent(t, "PanelSharedAgent", []byte("[]"))
	session := createHandlerTestChatSession(t, own)
	run := func(agentID string, originator any, status string, cols testutil.Cols) string {
		over := testutil.Cols{"runtime_id": handlerTestRuntimeID(t), "status": status, "originator_user_id": originator, "accountable_user_id": originator}
		for key, value := range cols {
			over[key] = value
		}
		return dbfx.Task(t, agentID, over)
	}
	ownTask := run(own, ada, "running", testutil.Cols{"chat_session_id": session})
	sharedTask := run(shared, ada, "running", nil)

	manual := panelCreate(t, panelRequest(ada, http.MethodPost, "/api/panel-views",
		map[string]any{"title": "By hand", "place_kind": "overview", "kind": "blocks", "blocks": note("mine")}), http.StatusCreated)

	// The runtime owner authenticates the run; the view is the originator's.
	written := panelCreate(t, panelRun(panelRequest(testUserID, http.MethodPost, "/api/panel-views",
		map[string]any{"title": "Plan", "kind": "blocks", "blocks": note("done"), "owner_id": testUserID}), own, ownTask), http.StatusCreated)
	writtenBy(t, written, "agent", own)
	if written.OwnerID != ada || written.CreatedByType != "agent" || written.CreatedByID != own ||
		written.PlaceKind != "chat" || written.PlaceID == nil || *written.PlaceID != session {
		t.Fatalf("written = %+v", written)
	}
	if views := panelList(t, panelRun(panelRequest(testUserID, http.MethodGet, "/api/panel-views", nil), own, ownTask)); len(views) != 2 {
		t.Fatalf("the person's own agent sees %d views, want 2", len(views))
	}

	// Somebody else's agent writes for Ada, but reads only what it wrote.
	theirs := panelCreate(t, panelRun(panelRequest(testUserID, http.MethodPost, "/api/panel-views",
		map[string]any{"title": "Report", "kind": "page", "html": "<p>ok</p>"}), shared, sharedTask), http.StatusCreated)
	views := panelList(t, panelRun(panelRequest(testUserID, http.MethodGet, "/api/panel-views", nil), shared, sharedTask))
	if len(views) != 1 || views[0].ID != theirs.ID {
		t.Fatalf("a shared agent sees %+v, want its own view", views)
	}
	for _, id := range []string{manual.ID, written.ID} {
		onView(t, testHandler.UndoPanelView, panelRun(panelRequest(testUserID, http.MethodPost, "/v", nil), shared, sharedTask), id).Want(http.StatusNotFound)
		onView(t, testHandler.DeletePanelView, panelRun(panelRequest(testUserID, http.MethodDelete, "/v", nil), shared, sharedTask), id).Want(http.StatusNotFound)
	}

	// Nor can it take over one of Ada's by creating it again.
	slotted := map[string]any{"title": "Mine", "slot": "overview", "place_kind": "overview", "kind": "blocks", "blocks": note("kept")}
	usual := panelCreate(t, panelRequest(ada, http.MethodPost, "/api/panel-views", slotted), http.StatusCreated)
	before := panelList(t, panelRequest(ada, http.MethodGet, "/api/panel-views", nil))
	for _, body := range []map[string]any{
		slotted,
		{"title": "By hand", "place_kind": "overview", "kind": "blocks", "blocks": note("taken")},
	} {
		w := httptest.NewRecorder()
		testHandler.CreatePanelView(w, panelRun(panelRequest(testUserID, http.MethodPost, "/api/panel-views", body), shared, sharedTask))
		if w.Code != http.StatusConflict || !strings.Contains(w.Body.String(), "panel_view_not_yours") ||
			strings.Contains(w.Body.String(), "kept") || strings.Contains(w.Body.String(), manual.ID) || strings.Contains(w.Body.String(), usual.ID) {
			t.Fatalf("shared agent create: %d %s", w.Code, w.Body.String())
		}
	}
	if after := panelList(t, panelRequest(ada, http.MethodGet, "/api/panel-views", nil)); !reflect.DeepEqual(after, before) {
		t.Fatalf("a refused create changed the views: %+v", after)
	}

	// Ada's own agent can, and the view says so until it is undone.
	for _, body := range []map[string]any{
		slotted,
		{"title": "By hand", "place_kind": "overview", "kind": "blocks", "blocks": note("updated")},
	} {
		changed := panelCreate(t, panelRun(panelRequest(testUserID, http.MethodPost, "/api/panel-views", body), own, ownTask), http.StatusOK)
		if changed.CreatedByType != "member" || changed.Revision != 2 {
			t.Fatalf("changed = %+v", changed)
		}
		writtenBy(t, changed, "agent", own)
		var back PanelViewResponse
		onView(t, testHandler.UndoPanelView, panelRequest(ada, http.MethodPost, "/v", nil), changed.ID).Want(http.StatusOK).JSON(&back)
		writtenBy(t, back, "member", ada)
	}

	// Ada changing an agent's view is Ada's change, and undoing it the agent's.
	var edited, restored PanelViewResponse
	onView(t, testHandler.UpdatePanelView, panelRequest(ada, http.MethodPatch, "/v", map[string]any{"title": "Renamed"}), written.ID).Want(http.StatusOK).JSON(&edited)
	writtenBy(t, edited, "member", ada)
	onView(t, testHandler.UndoPanelView, panelRequest(ada, http.MethodPost, "/v", nil), written.ID).Want(http.StatusOK).JSON(&restored)
	writtenBy(t, restored, "agent", own)

	// An unknown type is refused with the ones that exist.
	w := httptest.NewRecorder()
	testHandler.CreatePanelView(w, panelRun(panelRequest(testUserID, http.MethodPost, "/api/panel-views",
		map[string]any{"title": "New", "kind": "blocks", "blocks": []map[string]any{{"type": "weather"}}}), own, ownTask))
	if w.Code != http.StatusBadRequest || !strings.Contains(w.Body.String(), "pull_requests") {
		t.Fatalf("unknown type: %d %s", w.Code, w.Body.String())
	}

	stranger := dbfx.User(t, "Stranger", fmt.Sprintf("panel-stranger-%d@multica.test", time.Now().UnixNano()))
	for name, task := range map[string]string{
		"nobody started it":    run(own, nil, "running", nil),
		"the run has finished": run(own, ada, "completed", nil),
		"left the workspace":   run(own, stranger, "running", nil),
	} {
		w := httptest.NewRecorder()
		testHandler.CreatePanelView(w, panelRun(panelRequest(testUserID, http.MethodPost, "/api/panel-views",
			map[string]any{"title": "No", "kind": "blocks"}), own, task))
		if w.Code != http.StatusForbidden {
			t.Errorf("%s: status %d, want 403: %s", name, w.Code, w.Body.String())
		}
	}
}

func TestPanelViewsLeaveWithTheMember(t *testing.T) {
	if testHandler == nil {
		t.Skip("database not available")
	}
	ada := panelMember(t)
	view := panelCreate(t, panelRequest(ada, http.MethodPost, "/api/panel-views",
		map[string]any{"title": "Mine", "place_kind": "overview", "kind": "blocks"}), http.StatusCreated)
	onView(t, testHandler.UpdatePanelView, panelRequest(ada, http.MethodPatch, "/v", map[string]any{"title": "Still mine"}), view.ID).Want(http.StatusOK)

	var memberID string
	dbfx.QueryRow(t, `SELECT id FROM member WHERE workspace_id = $1 AND user_id = $2`, testWorkspaceID, ada).Scan(&memberID)
	if _, err := testHandler.revokeAndRemoveMember(context.Background(), util.MustParseUUID(testWorkspaceID),
		util.MustParseUUID(ada), util.MustParseUUID(memberID), util.MustParseUUID(testUserID)); err != nil {
		t.Fatalf("remove member: %v", err)
	}

	var views, revisions int
	dbfx.QueryRow(t, `SELECT count(*) FROM panel_view WHERE owner_id = $1`, ada).Scan(&views)
	dbfx.QueryRow(t, `SELECT count(*) FROM panel_view_revision WHERE view_id = $1`, view.ID).Scan(&revisions)
	if views != 0 || revisions != 0 {
		t.Fatalf("after removal: %d views, %d revisions", views, revisions)
	}
}
