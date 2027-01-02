package handler

import (
	"context"
	"net/http"
	"strconv"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/multica-ai/multica/server/internal/projectaccess"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
)

// ── Reading links ───────────────────────────────────────────────────────────

type handoffIssueRef struct {
	ID         string  `json:"id"`
	Identifier string  `json:"identifier"`
	Title      string  `json:"title"`
	Status     string  `json:"status"`
	ProjectID  *string `json:"project_id"`
	// WorkflowID is the workflow the task follows, which names its studio.
	WorkflowID *string `json:"workflow_id"`
}

type handoffLinkResponse struct {
	ID   string `json:"id"`
	Kind string `json:"kind"`
	// SourceIssueID is null once the source is deleted.
	SourceIssueID *string          `json:"source_issue_id"`
	TargetIssueID string           `json:"target_issue_id"`
	Source        *handoffIssueRef `json:"source"`
	Target        handoffIssueRef  `json:"target"`
	FromStudio    *studioRef       `json:"from_studio"`
	ToStudio      *studioRef       `json:"to_studio"`
	ActorType     string           `json:"actor_type"`
	ActorID       *string          `json:"actor_id"`
	CreatedAt     string           `json:"created_at"`
	Question      string           `json:"question,omitempty"`
	Contract      *Contract        `json:"contract"`
}

// renderHandoffLinks names the ends of links. A link with an end the caller
// may not see is left out whole: its contract came from there.
func (h *Handler) renderHandoffLinks(ctx context.Context, workspaceID pgtype.UUID, links []db.IssueHandoff, hidden projectaccess.Hidden) ([]handoffLinkResponse, error) {
	out := []handoffLinkResponse{}
	if len(links) == 0 {
		return out, nil
	}
	ids := make([]pgtype.UUID, 0, 2*len(links))
	for _, link := range links {
		ids = append(ids, link.TargetIssueID)
		if link.SourceIssueID.Valid {
			ids = append(ids, link.SourceIssueID)
		}
	}
	rows, err := h.Queries.ListHandoffIssues(ctx, db.ListHandoffIssuesParams{WorkspaceID: workspaceID, IssueIds: ids})
	if err != nil {
		return nil, err
	}
	prefix := h.getIssuePrefix(ctx, workspaceID)
	issues := make(map[pgtype.UUID]db.ListHandoffIssuesRow, len(rows))
	for _, row := range rows {
		issues[row.ID] = row
	}
	ref := func(row db.ListHandoffIssuesRow) handoffIssueRef {
		return handoffIssueRef{
			ID: uuidToString(row.ID), Identifier: prefix + "-" + strconv.Itoa(int(row.Number)), Title: row.Title,
			Status: row.Status, ProjectID: uuidToPtr(row.ProjectID), WorkflowID: uuidToPtr(row.WorkflowID),
		}
	}
	for _, link := range links {
		target, ok := issues[link.TargetIssueID]
		if !ok || !hidden.CanSeeProject(target.ProjectID) {
			continue
		}
		item := handoffLinkResponse{
			ID: uuidToString(link.ID), Kind: link.Kind,
			TargetIssueID: uuidToString(link.TargetIssueID), Target: ref(target),
			FromStudio: decodeStudio(link.FromStudio), ToStudio: decodeStudio(link.ToStudio),
			ActorType: link.ActorType, ActorID: uuidToPtr(link.ActorID), CreatedAt: timestampToString(link.CreatedAt),
			Question: link.Question, Contract: decodeContract(link.Contract),
		}
		if source, ok := issues[link.SourceIssueID]; ok && link.SourceIssueID.Valid {
			if !hidden.CanSeeProject(source.ProjectID) {
				continue
			}
			s := ref(source)
			item.Source, item.SourceIssueID = &s, &s.ID
		}
		out = append(out, item)
	}
	return out, nil
}

// handoffPathNode is a task on the path of another.
type handoffPathNode struct {
	handoffIssueRef
	// Relation is before, self or after.
	Relation string `json:"relation"`
	// Kind is the link that puts it on the path; empty for the task itself.
	Kind string `json:"kind,omitempty"`
}

// readHandoffPaths reads the paths of many tasks with one query.
func (h *Handler) readHandoffPaths(ctx context.Context, workspaceID pgtype.UUID, ids []pgtype.UUID, hidden projectaccess.Hidden) (map[pgtype.UUID][]handoffPathNode, error) {
	rows, err := h.Queries.ListIssueHandoffPaths(ctx, db.ListIssueHandoffPathsParams{WorkspaceID: workspaceID, IssueIds: ids})
	if err != nil {
		return nil, err
	}
	prefix := h.getIssuePrefix(ctx, workspaceID)
	out := map[pgtype.UUID][]handoffPathNode{}
	seen := map[[2]pgtype.UUID]bool{}
	for _, row := range rows {
		pair := [2]pgtype.UUID{row.Root, row.IssueID}
		if seen[pair] || !hidden.CanSeeProject(row.ProjectID) {
			continue
		}
		seen[pair] = true
		node := handoffPathNode{
			handoffIssueRef: handoffIssueRef{
				ID: uuidToString(row.IssueID), Identifier: prefix + "-" + strconv.Itoa(int(row.Number)), Title: row.Title,
				Status: row.Status, ProjectID: uuidToPtr(row.ProjectID), WorkflowID: uuidToPtr(row.WorkflowID),
			},
			Relation: "self", Kind: row.Kind,
		}
		switch {
		case row.Depth < 0:
			node.Relation = "before"
		case row.Depth > 0:
			node.Relation = "after"
		}
		out[row.Root] = append(out[row.Root], node)
	}
	return out, nil
}

// ListIssueHandoffs is GET /api/issues/{id}/handoffs: where a task came from,
// what came out of it, and the whole path.
func (h *Handler) ListIssueHandoffs(w http.ResponseWriter, r *http.Request) {
	issue, ok := h.loadIssueForUser(w, r, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	hidden, ok := h.requestHiddenProjects(w, r, uuidToString(issue.WorkspaceID))
	if !ok {
		return
	}
	ctx := r.Context()
	links, err := h.Queries.ListIssueHandoffsOfIssue(ctx, db.ListIssueHandoffsOfIssueParams{WorkspaceID: issue.WorkspaceID, IssueID: issue.ID})
	if err != nil {
		writeHandoffError(w, r, err)
		return
	}
	rendered, err := h.renderHandoffLinks(ctx, issue.WorkspaceID, links, hidden)
	if err != nil {
		writeHandoffError(w, r, err)
		return
	}
	paths, err := h.readHandoffPaths(ctx, issue.WorkspaceID, []pgtype.UUID{issue.ID}, hidden)
	if err != nil {
		writeHandoffError(w, r, err)
		return
	}
	from, out := []handoffLinkResponse{}, []handoffLinkResponse{}
	id := uuidToString(issue.ID)
	for _, link := range rendered {
		if link.TargetIssueID == id {
			from = append(from, link)
		} else {
			out = append(out, link)
		}
	}
	path := paths[issue.ID]
	if path == nil {
		path = []handoffPathNode{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"issue_id": id, "came_from": from, "came_out": out, "path": path})
}

// maxPassedIssues bounds one call of ListPassedIssues.
const maxPassedIssues = 100

// passedIssue is a task of a line passed from studio to studio.
type passedIssue struct {
	handoffIssueRef
	// PassedFrom is null for the first of its line.
	PassedFrom *string `json:"passed_from"`
}

// ListPassedIssues is GET /api/issues/passed?ids=: the tasks asked for with
// those they were passed from and to, so that a list shows a line once.
func (h *Handler) ListPassedIssues(w http.ResponseWriter, r *http.Request) {
	if _, ok := requireUserID(w, r); !ok {
		return
	}
	var asked []string
	if raw := r.URL.Query().Get("ids"); raw != "" {
		asked = strings.Split(raw, ",")
	}
	if len(asked) > maxPassedIssues {
		writeError(w, http.StatusBadRequest, "ask for at most 100 issues at once")
		return
	}
	ids, ok := parseUUIDSliceOrBadRequest(w, asked, "ids")
	if !ok {
		return
	}
	workspaceID := h.resolveWorkspaceID(r)
	wsUUID, ok := parseUUIDOrBadRequest(w, workspaceID, "workspace_id")
	if !ok {
		return
	}
	hidden, ok := h.requestHiddenProjects(w, r, workspaceID)
	if !ok {
		return
	}
	out := []passedIssue{}
	if len(ids) > 0 {
		rows, err := h.Queries.ListPassedIssues(r.Context(), db.ListPassedIssuesParams{WorkspaceID: wsUUID, IssueIds: ids})
		if err != nil {
			writeHandoffError(w, r, err)
			return
		}
		prefix := h.getIssuePrefix(r.Context(), wsUUID)
		for _, row := range rows {
			if !hidden.CanSeeProject(row.ProjectID) {
				continue
			}
			out = append(out, passedIssue{
				handoffIssueRef: handoffIssueRef{
					ID: uuidToString(row.ID), Identifier: prefix + "-" + strconv.Itoa(int(row.Number)), Title: row.Title,
					Status: row.Status, ProjectID: uuidToPtr(row.ProjectID), WorkflowID: uuidToPtr(row.WorkflowID),
				},
				PassedFrom: uuidToPtr(row.PassedFrom),
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"issues": out})
}
