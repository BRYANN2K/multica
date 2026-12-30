package handler

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"slices"
	"strings"
	"unicode/utf8"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/multica-ai/multica/server/internal/events"
	"github.com/multica-ai/multica/server/internal/logger"
	"github.com/multica-ai/multica/server/internal/util"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
	"github.com/multica-ai/multica/server/pkg/panelblocks"
	"github.com/multica-ai/multica/server/pkg/protocol"
)

const (
	// maxPanelViews stops a run that keeps creating views under new names.
	maxPanelViews = 100
	// panelViewRevisions is how many changes can be undone.
	panelViewRevisions = 20
	maxPanelPlaceID    = 1024
)

var panelPlaceKinds = []string{"overview", "issue", "chat", "terminal", "browser", "file"}

// PanelViewResponse is one view as clients and the CLI see it.
type PanelViewResponse struct {
	ID            string              `json:"id"`
	WorkspaceID   string              `json:"workspace_id"`
	OwnerID       string              `json:"owner_id"`
	Title         string              `json:"title"`
	Slot          *string             `json:"slot"`
	PlaceKind     string              `json:"place_kind"`
	PlaceID       *string             `json:"place_id"`
	Kind          string              `json:"kind"`
	Blocks        []panelblocks.Block `json:"blocks"`
	HTML          *string             `json:"html"`
	CreatedByType string              `json:"created_by_type"`
	CreatedByID   string              `json:"created_by_id"`
	ChangedByType string              `json:"changed_by_type"`
	ChangedByID   string              `json:"changed_by_id"`
	Revision      int32               `json:"revision"`
	CanUndo       bool                `json:"can_undo"`
	CreatedAt     string              `json:"created_at"`
	UpdatedAt     string              `json:"updated_at"`
}

type panelViewRequest struct {
	Title     string              `json:"title"`
	Slot      string              `json:"slot"`
	PlaceKind string              `json:"place_kind"`
	PlaceID   string              `json:"place_id"`
	Kind      string              `json:"kind"`
	Blocks    []panelblocks.Block `json:"blocks"`
	HTML      string              `json:"html"`
}

type panelViewPatch struct {
	Title  *string              `json:"title"`
	Blocks *[]panelblocks.Block `json:"blocks"`
	HTML   *string              `json:"html"`
}

// panelActor is whose views a request works on, and who is writing.
type panelActor struct {
	workspaceID pgtype.UUID
	ownerID     pgtype.UUID
	byType      string
	byID        pgtype.UUID
	// ownOnly holds a run of somebody else's agent to the views that agent
	// wrote: the person who runs the machine holds the run's token.
	ownOnly bool
	task    db.AgentTaskQueue
}

func (a panelActor) sees(v db.PanelView) bool {
	return !a.ownOnly || (v.CreatedByType == "agent" && v.CreatedByID == a.byID)
}

// panelActor resolves the person a request is for. A person works on their own
// views. An agent works, through its run, on those of the person at the origin
// of the task, which it never names itself.
func (h *Handler) panelActor(w http.ResponseWriter, r *http.Request) (panelActor, bool) {
	workspaceID, ok := parseUUIDOrBadRequest(w, ctxWorkspaceID(r.Context()), "workspace id")
	if !ok {
		return panelActor{}, false
	}
	actor := panelActor{workspaceID: workspaceID}
	switch r.Header.Get("X-Actor-Source") {
	case "":
		userID, ok := parseUUIDOrBadRequest(w, requestUserID(r), "user id")
		if !ok {
			return panelActor{}, false
		}
		actor.ownerID, actor.byID, actor.byType = userID, userID, "member"
		return actor, true
	case "task_token":
	default:
		writeError(w, http.StatusForbidden, humanActorOnlyMessage)
		return panelActor{}, false
	}
	task, ok := h.taskFromRequestHeader(r)
	if !ok {
		writeError(w, http.StatusNotFound, "task not found")
		return panelActor{}, false
	}
	owner := lentOriginator(task)
	if !owner.Valid {
		writeError(w, http.StatusForbidden, "no person is behind this run (it has finished, or nobody started it), so it has no panel to write to")
		return panelActor{}, false
	}
	if _, err := h.Queries.GetMemberByUserAndWorkspace(r.Context(), db.GetMemberByUserAndWorkspaceParams{
		UserID: owner, WorkspaceID: workspaceID,
	}); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			writeError(w, http.StatusForbidden, "the person who started this run is no longer a member of this workspace")
		} else {
			panelViewFailed(w, r, err)
		}
		return panelActor{}, false
	}
	run, _ := h.taskRun(r)
	trigger, ok := run.Trigger()
	actor.ownerID, actor.byType, actor.byID, actor.task = owner, "agent", task.AgentID, task
	actor.ownOnly = !ok || trigger != owner
	return actor, true
}

func panelViewFailed(w http.ResponseWriter, r *http.Request, err error) {
	var pgErr *pgconn.PgError
	// 22P05: a NUL character inside a block, which jsonb cannot hold.
	if errors.As(err, &pgErr) && pgErr.Code == "22P05" {
		writeError(w, http.StatusBadRequest, "a block holds a NUL character")
		return
	}
	slog.Warn("panel view request failed", append(logger.RequestAttrs(r), "error", err)...)
	writeError(w, http.StatusInternalServerError, "could not save the panel view")
}

func panelViewToResponse(v db.PanelView, canUndo bool) PanelViewResponse {
	blocks := []panelblocks.Block{}
	if err := json.Unmarshal(v.Blocks, &blocks); err != nil {
		slog.Warn("panel view holds unreadable blocks", "view_id", uuidToString(v.ID), "error", err)
	}
	return PanelViewResponse{
		ID:            uuidToString(v.ID),
		WorkspaceID:   uuidToString(v.WorkspaceID),
		OwnerID:       uuidToString(v.OwnerID),
		Title:         v.Title,
		Slot:          textToPtr(v.Slot),
		PlaceKind:     v.PlaceKind,
		PlaceID:       textToPtr(v.PlaceID),
		Kind:          v.Kind,
		Blocks:        blocks,
		HTML:          textToPtr(v.Html),
		CreatedByType: v.CreatedByType,
		CreatedByID:   uuidToString(v.CreatedByID),
		ChangedByType: v.ChangedByType,
		ChangedByID:   uuidToString(v.ChangedByID),
		Revision:      v.Revision,
		CanUndo:       canUndo,
		CreatedAt:     timestampToString(v.CreatedAt),
		UpdatedAt:     timestampToString(v.UpdatedAt),
	}
}

// publishPanelView tells the owner's own connections that a view changed.
func (h *Handler) publishPanelView(actor panelActor, viewID pgtype.UUID) {
	h.Bus.Publish(events.Event{
		Type:                protocol.EventPanelViewChanged,
		WorkspaceID:         uuidToString(actor.workspaceID),
		ActorType:           actor.byType,
		ActorID:             uuidToString(actor.byID),
		MemberPrivateUserID: uuidToString(actor.ownerID),
		Payload:             map[string]any{"view_id": uuidToString(viewID)},
	})
}

// writePanelViews runs one change of a person's views, alone among their writers.
func (h *Handler) writePanelViews(ctx context.Context, actor panelActor, write func(*db.Queries) error) error {
	tx, err := h.TxStarter.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	q := h.Queries.WithTx(tx)
	if err := q.LockPanelViews(ctx, db.LockPanelViewsParams{WorkspaceID: actor.workspaceID, OwnerID: actor.ownerID}); err != nil {
		return err
	}
	if err := write(q); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

// changePanelView keeps what a view says, then writes what the actor says next.
func changePanelView(ctx context.Context, q *db.Queries, actor panelActor, next db.ChangePanelViewParams) (db.PanelView, error) {
	next.ChangedByType, next.ChangedByID = actor.byType, actor.byID
	if err := q.SavePanelViewRevision(ctx, next.ID); err != nil {
		return db.PanelView{}, err
	}
	saved, err := q.ChangePanelView(ctx, next)
	if err != nil {
		return db.PanelView{}, err
	}
	return saved, q.PrunePanelViewRevisions(ctx, db.PrunePanelViewRevisionsParams{
		ViewID: saved.ID, OldestKept: saved.Revision - panelViewRevisions,
	})
}

var (
	errPanelViewNotFound = errors.New("panel view not found")
	errPanelViewLimit    = errors.New("too many panel views")
	errPanelViewNoUndo   = errors.New("nothing left to undo")
	errPanelViewNotYours = errors.New("this person already has a view there that a run of this agent may not change; create a view of its own under another title")
)

func panelViewError(w http.ResponseWriter, r *http.Request, err error) {
	switch {
	case errors.Is(err, errPanelViewNotFound):
		writeError(w, http.StatusNotFound, err.Error())
	case errors.Is(err, errPanelViewLimit):
		writeErrorCode(w, http.StatusConflict, "panel_view_limit", fmt.Sprintf("this person already has %d views here; change or remove one", maxPanelViews))
	case errors.Is(err, errPanelViewNotYours):
		writeErrorCode(w, http.StatusConflict, "panel_view_not_yours", err.Error())
	case errors.Is(err, errPanelViewNoUndo):
		writeError(w, http.StatusConflict, err.Error())
	default:
		panelViewFailed(w, r, err)
	}
}

func decodePanelBody(w http.ResponseWriter, r *http.Request, into any) bool {
	// Room for the largest page and blocks once escaped.
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 2<<20)).Decode(into); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return false
	}
	return true
}

// panelContent checks what a view shows and returns it as it is stored.
func panelContent(kind string, blocks []panelblocks.Block, html string, strict bool) ([]byte, pgtype.Text, error) {
	switch kind {
	case "blocks":
		if html != "" {
			return nil, pgtype.Text{}, errors.New("a view of blocks takes no html")
		}
		normalized, err := panelblocks.Normalize(blocks, strict)
		if err != nil {
			return nil, pgtype.Text{}, err
		}
		encoded, err := json.Marshal(normalized)
		return encoded, pgtype.Text{}, err
	case "page":
		html = sanitizeNullBytes(html)
		switch {
		case len(blocks) > 0:
			return nil, pgtype.Text{}, errors.New("a page takes no blocks")
		case strings.TrimSpace(html) == "":
			return nil, pgtype.Text{}, errors.New("a page needs html")
		case len(html) > panelblocks.MaxHTML:
			return nil, pgtype.Text{}, errors.New("the html of a page is at most 200 KB")
		}
		return []byte("[]"), pgtype.Text{String: html, Valid: true}, nil
	}
	return nil, pgtype.Text{}, errors.New("kind is blocks or page")
}

// panelTitle trims a title. A view of its own needs one to be told apart; the
// arrangement of a usual view goes by that view's name.
func panelTitle(title string, slotted bool) (string, error) {
	title = strings.TrimSpace(sanitizeNullBytes(title))
	if utf8.RuneCountInString(title) > panelblocks.MaxTitle {
		return "", errors.New("a title is at most 80 characters")
	}
	if title == "" && !slotted {
		return "", errors.New("title is required")
	}
	return title, nil
}

// panelPlace checks where a view goes. An agent that names no place means the
// chat or task of its run; with a slot of another kind, every place of it.
func panelPlace(in *panelViewRequest, actor panelActor) error {
	if in.PlaceKind == "" && actor.byType == "agent" {
		switch {
		case actor.task.ChatSessionID.Valid:
			in.PlaceKind, in.PlaceID = "chat", uuidToString(actor.task.ChatSessionID)
		case actor.task.IssueID.Valid:
			in.PlaceKind, in.PlaceID = "issue", uuidToString(actor.task.IssueID)
		default:
			in.PlaceKind = "overview"
		}
		if in.Slot != "" && in.Slot != in.PlaceKind {
			in.PlaceKind, in.PlaceID = in.Slot, ""
		}
	}
	switch {
	case !slices.Contains(panelPlaceKinds, in.PlaceKind):
		return errors.New("place_kind is one of " + strings.Join(panelPlaceKinds, ", "))
	case in.Slot != "" && in.Slot != in.PlaceKind:
		return errors.New("a view in a slot has the place kind of that slot")
	case len(in.PlaceID) > maxPanelPlaceID:
		return errors.New("place_id is too long")
	}
	in.PlaceID = sanitizeNullBytes(in.PlaceID)
	switch in.PlaceKind {
	case "overview":
		in.PlaceID = ""
	case "issue", "chat":
		if in.PlaceID != "" {
			id, err := util.ParseUUID(in.PlaceID)
			if err != nil {
				return errors.New("place_id of an issue or a chat is its UUID")
			}
			in.PlaceID = uuidToString(id)
		}
	}
	return nil
}

// ListPanelViews returns every view of the person in this workspace.
func (h *Handler) ListPanelViews(w http.ResponseWriter, r *http.Request) {
	actor, ok := h.panelActor(w, r)
	if !ok {
		return
	}
	rows, err := h.Queries.ListPanelViews(r.Context(), db.ListPanelViewsParams{WorkspaceID: actor.workspaceID, OwnerID: actor.ownerID})
	if err != nil {
		panelViewFailed(w, r, err)
		return
	}
	views := make([]PanelViewResponse, 0, len(rows))
	for _, row := range rows {
		if actor.sees(row.PanelView) {
			views = append(views, panelViewToResponse(row.PanelView, row.CanUndo))
		}
	}
	writeJSON(w, http.StatusOK, views)
}

// CreatePanelView creates a view, or changes the one that is already there.
func (h *Handler) CreatePanelView(w http.ResponseWriter, r *http.Request) {
	actor, ok := h.panelActor(w, r)
	if !ok {
		return
	}
	var in panelViewRequest
	if !decodePanelBody(w, r, &in) {
		return
	}
	if err := panelPlace(&in, actor); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	title, err := panelTitle(in.Title, in.Slot != "")
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	blocks, html, err := panelContent(in.Kind, in.Blocks, in.HTML, actor.byType == "agent")
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	ctx := r.Context()
	var view db.PanelView
	status := http.StatusOK
	err = h.writePanelViews(ctx, actor, func(q *db.Queries) error {
		existing, err := q.FindPanelView(ctx, db.FindPanelViewParams{
			WorkspaceID: actor.workspaceID, OwnerID: actor.ownerID, Slot: strToText(in.Slot),
			PlaceKind: in.PlaceKind, PlaceID: strToText(in.PlaceID), Title: title,
		})
		switch {
		case err == nil:
			if !actor.sees(existing) {
				return errPanelViewNotYours
			}
			view, err = changePanelView(ctx, q, actor, db.ChangePanelViewParams{ID: existing.ID, Title: title, Kind: in.Kind, Blocks: blocks, Html: html})
			return err
		case !errors.Is(err, pgx.ErrNoRows):
			return err
		}
		count, err := q.CountPanelViews(ctx, db.CountPanelViewsParams{WorkspaceID: actor.workspaceID, OwnerID: actor.ownerID})
		if err != nil {
			return err
		}
		if count >= maxPanelViews {
			return errPanelViewLimit
		}
		status = http.StatusCreated
		view, err = q.CreatePanelView(ctx, db.CreatePanelViewParams{
			WorkspaceID: actor.workspaceID, OwnerID: actor.ownerID, Title: title, Slot: strToText(in.Slot),
			PlaceKind: in.PlaceKind, PlaceID: strToText(in.PlaceID), Kind: in.Kind, Blocks: blocks, Html: html,
			CreatedByType: actor.byType, CreatedByID: actor.byID,
		})
		return err
	})
	if err != nil {
		panelViewError(w, r, err)
		return
	}
	h.publishPanelView(actor, view.ID)
	writeJSON(w, status, panelViewToResponse(view, true))
}

// lockedPanelView is the view named by the request, if the actor may touch it.
func lockedPanelView(ctx context.Context, q *db.Queries, actor panelActor, id pgtype.UUID) (db.PanelView, error) {
	view, err := q.LockPanelView(ctx, db.LockPanelViewParams{ID: id, WorkspaceID: actor.workspaceID, OwnerID: actor.ownerID})
	if errors.Is(err, pgx.ErrNoRows) || (err == nil && !actor.sees(view)) {
		return db.PanelView{}, errPanelViewNotFound
	}
	return view, err
}

func (h *Handler) namedPanelView(w http.ResponseWriter, r *http.Request) (panelActor, pgtype.UUID, bool) {
	actor, ok := h.panelActor(w, r)
	if !ok {
		return panelActor{}, pgtype.UUID{}, false
	}
	id, ok := parseUUIDOrBadRequest(w, chi.URLParam(r, "id"), "view id")
	return actor, id, ok
}

// UpdatePanelView changes the title, the blocks or the page of a view.
func (h *Handler) UpdatePanelView(w http.ResponseWriter, r *http.Request) {
	actor, id, ok := h.namedPanelView(w, r)
	if !ok {
		return
	}
	var in panelViewPatch
	if !decodePanelBody(w, r, &in) {
		return
	}
	if in.Title == nil && in.Blocks == nil && in.HTML == nil {
		writeError(w, http.StatusBadRequest, "nothing to change: give title, blocks or html")
		return
	}

	ctx := r.Context()
	var view db.PanelView
	var invalid error
	err := h.writePanelViews(ctx, actor, func(q *db.Queries) error {
		current, err := lockedPanelView(ctx, q, actor, id)
		if err != nil {
			return err
		}
		next := db.ChangePanelViewParams{ID: current.ID, Title: current.Title, Kind: current.Kind, Blocks: current.Blocks, Html: current.Html}
		if in.Title != nil {
			if next.Title, invalid = panelTitle(*in.Title, current.Slot.Valid); invalid != nil {
				return invalid
			}
		}
		if in.Blocks != nil || in.HTML != nil {
			// Content of the other kind must not empty what the view holds.
			if (current.Kind == "page" && in.HTML == nil) || (current.Kind == "blocks" && in.Blocks == nil) {
				invalid = errors.New("a view of blocks takes blocks, a page takes html")
				return invalid
			}
			var blocks []panelblocks.Block
			if in.Blocks != nil {
				blocks = *in.Blocks
			}
			html := ""
			if in.HTML != nil {
				html = *in.HTML
			}
			if next.Blocks, next.Html, invalid = panelContent(current.Kind, blocks, html, actor.byType == "agent"); invalid != nil {
				return invalid
			}
		}
		view, err = changePanelView(ctx, q, actor, next)
		return err
	})
	switch {
	case invalid != nil:
		writeError(w, http.StatusBadRequest, invalid.Error())
		return
	case err != nil:
		panelViewError(w, r, err)
		return
	}
	h.publishPanelView(actor, view.ID)
	writeJSON(w, http.StatusOK, panelViewToResponse(view, true))
}

// UndoPanelView goes back to what a view said before its last change. Undoing
// the first one removes the view and answers 204.
func (h *Handler) UndoPanelView(w http.ResponseWriter, r *http.Request) {
	actor, id, ok := h.namedPanelView(w, r)
	if !ok {
		return
	}
	ctx := r.Context()
	var view db.PanelView
	var canUndo, removed bool
	err := h.writePanelViews(ctx, actor, func(q *db.Queries) error {
		current, err := lockedPanelView(ctx, q, actor, id)
		if err != nil {
			return err
		}
		if current.Revision == 1 {
			removed = true
			return q.DeletePanelView(ctx, current.ID)
		}
		before, err := q.TakePanelViewRevision(ctx, db.TakePanelViewRevisionParams{ViewID: current.ID, Revision: current.Revision - 1})
		if errors.Is(err, pgx.ErrNoRows) {
			return errPanelViewNoUndo
		}
		if err != nil {
			return err
		}
		view, err = q.RestorePanelView(ctx, db.RestorePanelViewParams{
			ID: current.ID, Revision: before.Revision, Title: before.Title, Kind: before.Kind, Blocks: before.Blocks, Html: before.Html,
			ChangedByType: before.ChangedByType, ChangedByID: before.ChangedByID,
		})
		if err != nil {
			return err
		}
		if view.Revision == 1 {
			canUndo = true
			return nil
		}
		canUndo, err = q.HasPanelViewRevision(ctx, db.HasPanelViewRevisionParams{ViewID: view.ID, Revision: view.Revision - 1})
		return err
	})
	if err != nil {
		panelViewError(w, r, err)
		return
	}
	h.publishPanelView(actor, id)
	if removed {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	writeJSON(w, http.StatusOK, panelViewToResponse(view, canUndo))
}

// DeletePanelView removes a view and what it said before.
func (h *Handler) DeletePanelView(w http.ResponseWriter, r *http.Request) {
	actor, id, ok := h.namedPanelView(w, r)
	if !ok {
		return
	}
	ctx := r.Context()
	err := h.writePanelViews(ctx, actor, func(q *db.Queries) error {
		current, err := lockedPanelView(ctx, q, actor, id)
		if err != nil {
			return err
		}
		return q.DeletePanelView(ctx, current.ID)
	})
	if err != nil {
		panelViewError(w, r, err)
		return
	}
	h.publishPanelView(actor, id)
	w.WriteHeader(http.StatusNoContent)
}
