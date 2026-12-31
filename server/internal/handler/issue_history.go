package handler

import (
	"cmp"
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"slices"

	"github.com/jackc/pgx/v5/pgtype"

	"github.com/multica-ai/multica/server/internal/logger"
	"github.com/multica-ai/multica/server/internal/projectaccess"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
)

// maxHistoryIssues bounds one call of ListIssueHistories.
const maxHistoryIssues = 200

// issueHistory is what GET /issues/{id}/timeline and /task-runs say of one
// task, without what only an issue page shows: reactions, attachments, usage
// and the names behind the ids.
type issueHistory struct {
	IssueID  string              `json:"issue_id"`
	Timeline []TimelineEntry     `json:"timeline"`
	Runs     []AgentTaskResponse `json:"runs"`
}

type issueHistoriesResponse struct {
	Issues []*issueHistory `json:"issues"`
	// Models is the model that wrote the most in each run that reported one.
	Models map[string]string `json:"models"`
}

// ListIssueHistories is POST /api/issues/histories: the histories of many tasks
// in one read, for the pages that score a whole period. It reads under the rules
// of the two endpoints it stands for: tasks of another workspace and of private
// projects the caller cannot see are left out. A guest is refused by the
// middleware, as by /task-runs.
func (h *Handler) ListIssueHistories(w http.ResponseWriter, r *http.Request) {
	if _, ok := requireUserID(w, r); !ok {
		return
	}
	var req struct {
		IssueIDs []string `json:"issue_ids"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<16)).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	if len(req.IssueIDs) > maxHistoryIssues {
		writeError(w, http.StatusBadRequest, "ask for at most 200 issues at once")
		return
	}
	ids, ok := parseUUIDSliceOrBadRequest(w, req.IssueIDs, "issue_ids")
	if !ok {
		return
	}
	workspaceID := h.resolveWorkspaceID(r)
	wsUUID, ok := parseUUIDOrBadRequest(w, workspaceID, "workspace_id")
	if !ok {
		return
	}
	resp := issueHistoriesResponse{Issues: []*issueHistory{}, Models: map[string]string{}}
	// An empty request is how a client asks whether this server has the endpoint.
	if len(ids) == 0 {
		writeJSON(w, http.StatusOK, resp)
		return
	}
	hidden, ok := h.requestHiddenProjects(w, r, workspaceID)
	if !ok {
		return
	}
	if err := h.readIssueHistories(r, wsUUID, ids, hidden, &resp); err != nil {
		if writeQueryCancellation(w, r, err) {
			return
		}
		slog.Warn("ListIssueHistories failed", append(logger.RequestAttrs(r), "error", err)...)
		writeError(w, http.StatusInternalServerError, "failed to read the histories")
		return
	}
	writeJSON(w, http.StatusOK, resp)
}

func (h *Handler) readIssueHistories(r *http.Request, workspaceID pgtype.UUID, asked []pgtype.UUID, hidden projectaccess.Hidden, resp *issueHistoriesResponse) error {
	ctx := r.Context()
	found, err := h.Queries.ListHistoryIssues(ctx, db.ListHistoryIssuesParams{WorkspaceID: workspaceID, IssueIds: asked})
	if err != nil {
		return err
	}
	ids := make([]pgtype.UUID, 0, len(found))
	byID := make(map[pgtype.UUID]*issueHistory, len(found))
	for _, issue := range found {
		if !hidden.CanSeeProject(issue.ProjectID) {
			continue
		}
		history := &issueHistory{IssueID: uuidToString(issue.ID), Timeline: []TimelineEntry{}, Runs: []AgentTaskResponse{}}
		ids = append(ids, issue.ID)
		byID[issue.ID] = history
		resp.Issues = append(resp.Issues, history)
	}
	if len(ids) == 0 {
		return nil
	}
	if err := h.readHistoryTimelines(ctx, r, workspaceID, ids, hidden, byID); err != nil {
		return err
	}

	rows, err := h.Queries.ListHistoryTasks(ctx, db.ListHistoryTasksParams{IssueIds: ids, WorkspaceID: workspaceID})
	if err != nil {
		return err
	}
	tasks := make([]db.AgentTaskQueue, len(rows))
	for i, row := range rows {
		tasks[i] = timelineTask(db.ListIssueTimelineTasksRow(row))
	}
	var runIDs []pgtype.UUID
	for _, task := range visibleTaskHistory(tasks) {
		history := byID[task.IssueID]
		history.Runs = append(history.Runs, issueTimelineTaskResponse(taskToResponse(task, uuidToString(workspaceID))))
		// A chat or document run has owners of its own, which the usage
		// endpoint checks: its model is not told here.
		if !task.ChatSessionID.Valid && !task.DocID.Valid {
			runIDs = append(runIDs, task.ID)
		}
	}
	if len(runIDs) == 0 {
		return nil
	}
	models, err := h.Queries.ListHistoryTopModels(ctx, runIDs)
	if err != nil {
		return err
	}
	for _, m := range models {
		resp.Models[uuidToString(m.TaskID)] = m.Model
	}
	return nil
}

// readHistoryTimelines fills each history with its comments and activities,
// oldest first, the newest timelineHardCap of each kind.
func (h *Handler) readHistoryTimelines(ctx context.Context, r *http.Request, workspaceID pgtype.UUID, ids []pgtype.UUID, hidden projectaccess.Hidden, byID map[pgtype.UUID]*issueHistory) error {
	comments, err := h.Queries.ListHistoryComments(ctx, db.ListHistoryCommentsParams{
		IssueIds: ids, WorkspaceID: workspaceID, PerIssue: int32(timelineHardCap),
	})
	if err != nil {
		return err
	}
	activities, err := h.Queries.ListHistoryActivities(ctx, db.ListHistoryActivitiesParams{
		IssueIds: ids, PerIssue: int32(timelineHardCap),
	})
	if err != nil {
		return err
	}
	// An activity may name a task or a project the reader cannot see.
	actions := make([]string, len(activities))
	details := make([][]byte, len(activities))
	for i, a := range activities {
		actions[i], details[i] = a.Action, a.Details
	}
	if err := h.redactHiddenActivityRefs(r, hidden, actions, details); err != nil {
		return err
	}
	for _, c := range comments {
		content, commentType, updatedAt := c.Content, c.Type, timestampToString(c.UpdatedAt)
		history := byID[c.IssueID]
		history.Timeline = append(history.Timeline, TimelineEntry{
			Type:         "comment",
			ID:           uuidToString(c.ID),
			ActorType:    c.AuthorType,
			ActorID:      uuidToString(c.AuthorID),
			Content:      &content,
			CommentType:  &commentType,
			ParentID:     uuidToPtr(c.ParentID),
			CreatedAt:    timestampToString(c.CreatedAt),
			UpdatedAt:    &updatedAt,
			Revision:     c.Revision,
			SourceTaskID: uuidToPtr(c.SourceTaskID),
			DeletedAt:    timestampToPtr(c.DeletedAt),
		})
	}
	for i, a := range activities {
		a.Details = details[i]
		history := byID[a.IssueID]
		history.Timeline = append(history.Timeline, activityToEntry(a))
	}
	for _, history := range byID {
		slices.SortFunc(history.Timeline, func(a, b TimelineEntry) int {
			return cmp.Or(cmp.Compare(a.CreatedAt, b.CreatedAt), cmp.Compare(a.ID, b.ID))
		})
	}
	return nil
}
