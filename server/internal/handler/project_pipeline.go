package handler

import (
	"cmp"
	"encoding/json"
	"log/slog"
	"net/http"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/multica-ai/multica/server/internal/issueworkflow"
	"github.com/multica-ai/multica/server/internal/logger"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
)

type projectStudioResponse struct {
	StepKey string `json:"step_key"`
	// OwnName and OwnIcon are the pipeline's own for the step, which a client
	// shows before the translated name of a built-in status.
	OwnName      string         `json:"own_name,omitempty"`
	OwnIcon      string         `json:"own_icon,omitempty"`
	Name         string         `json:"name"`
	Icon         string         `json:"icon"`
	Color        string         `json:"color"`
	WorkflowID   string         `json:"workflow_id"`
	WorkflowName string         `json:"workflow_name"`
	ByState      map[string]int `json:"by_state"`
	Total        int            `json:"total"`
	// Open leaves out the tasks that ended, which Total keeps counting.
	Open int `json:"open"`
}

// GetProjectPipeline is GET /api/projects/{id}/pipeline: the studios of the
// project's pipeline in step order, with where the project's issues stand in
// each. It counts like GetFactoryLive filtered by the project.
func (h *Handler) GetProjectPipeline(w http.ResponseWriter, r *http.Request) {
	fc, ok := h.loadFactoryContext(w, r)
	if !ok {
		return
	}
	projectUUID, ok := parseUUIDOrBadRequest(w, chi.URLParam(r, "id"), "project id")
	if !ok {
		return
	}
	ctx := r.Context()
	project, err := h.Queries.GetProjectInWorkspace(ctx, db.GetProjectInWorkspaceParams{ID: projectUUID, WorkspaceID: fc.workspaceID})
	if isNotFound(err) {
		writeError(w, http.StatusNotFound, "project not found")
		return
	}
	fail := func(err error) {
		slog.Warn("GetProjectPipeline failed", append(logger.RequestAttrs(r), "error", err)...)
		writeError(w, http.StatusInternalServerError, "failed to read the project's pipeline")
	}
	if err != nil {
		fail(err)
		return
	}
	if !h.requireProjectVisible(w, r, uuidToString(fc.workspaceID), project.ID, http.StatusNotFound, "project not found") {
		return
	}

	studios := []projectStudioResponse{}
	write := func() {
		writeJSON(w, http.StatusOK, map[string]any{
			"pipeline_workflow_id": uuidToPtr(project.PipelineWorkflowID),
			"studios":              studios,
		})
	}
	judge := fc.judge()
	at, listed := judge.byID[uuidToString(project.PipelineWorkflowID)]
	if !listed {
		write()
		return
	}
	statuses, err := h.Queries.ListIssueStatusEntries(ctx, db.ListIssueStatusEntriesParams{WorkspaceID: fc.workspaceID})
	if err != nil {
		fail(err)
		return
	}
	entries := make(map[string]db.IssueStatus, len(statuses))
	for _, s := range statuses {
		entries[s.Key] = s
	}
	names := make(map[string]string, len(fc.workflows))
	for _, row := range fc.workflows {
		names[uuidToString(row.ID)] = row.Name
	}
	// The studios each child workflow fills; two steps may name the same one.
	byChild := map[int][]int{}
	for _, step := range judge.workflows[at].def.Steps {
		child, ok := judge.byID[step.ChildWorkflowID]
		if !ok {
			continue
		}
		entry := entries[step.StatusKey]
		byChild[child] = append(byChild[child], len(studios))
		studios = append(studios, projectStudioResponse{
			StepKey: step.StatusKey, OwnName: step.Name, OwnIcon: step.Icon, Name: cmp.Or(step.Name, entry.Name), Icon: cmp.Or(step.Icon, entry.Icon), Color: entry.Color,
			WorkflowID: step.ChildWorkflowID, WorkflowName: names[step.ChildWorkflowID],
			ByState: emptyByState(),
		})
	}
	if len(studios) == 0 {
		write()
		return
	}
	groups, err := h.countTaskStates(ctx, taskScope{
		workspaceID: fc.workspaceID, hidden: fc.hidden, terminal: fc.terminal, personSteps: []string{},
		project: project.ID,
	})
	if err != nil {
		fail(err)
		return
	}
	for _, g := range groups {
		child, state, open := judge.task(g.row)
		if child < 0 {
			continue
		}
		if _, listed := judge.workflows[child].order[g.row.Status]; !listed {
			continue
		}
		for _, i := range byChild[child] {
			studios[i].Total += g.count
			if open {
				studios[i].Open += g.count
			}
			studios[i].ByState[state] += g.count
		}
	}
	write()
}

type SetProjectPipelineRequest struct {
	// PipelineWorkflowID is the pipeline to use; null removes it.
	PipelineWorkflowID json.RawMessage `json:"pipeline_workflow_id"`
}

// SetProjectPipeline is PUT /api/projects/{id}/pipeline. It writes the project
// only: no issue is moved, reassigned or run.
func (h *Handler) SetProjectPipeline(w http.ResponseWriter, r *http.Request) {
	loaded, member, workspaceID, ok := h.loadProjectForWorkflowWrite(w, r)
	if !ok {
		return
	}
	var req SetProjectPipelineRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.PipelineWorkflowID == nil {
		writeError(w, http.StatusBadRequest, "pipeline_workflow_id is required (null removes the pipeline)")
		return
	}
	var raw *string
	if err := json.Unmarshal(req.PipelineWorkflowID, &raw); err != nil {
		writeError(w, http.StatusBadRequest, "invalid pipeline_workflow_id")
		return
	}
	var targetID pgtype.UUID
	if raw != nil {
		if targetID, ok = parseUUIDOrBadRequest(w, *raw, "pipeline_workflow_id"); !ok {
			return
		}
	}
	ctx := h.withWakeupActor(r).Context()
	fail := func(err error) {
		slog.Warn("SetProjectPipeline failed", append(logger.RequestAttrs(r), "error", err)...)
		writeError(w, http.StatusInternalServerError, "failed to change the pipeline")
	}
	tx, err := h.TxStarter.Begin(ctx)
	if err != nil {
		fail(err)
		return
	}
	defer tx.Rollback(ctx)
	qtx := h.Queries.WithTx(tx)
	// Shared catalog lock: a workflow edit or delete (exclusive) cannot change
	// the pipeline between the check and the write.
	if err := qtx.LockIssueStatusCatalogShared(ctx, loaded.WorkspaceID); err != nil {
		fail(err)
		return
	}
	if targetID.Valid {
		rows, err := qtx.ListIssueWorkflows(ctx, loaded.WorkspaceID)
		if err != nil {
			fail(err)
			return
		}
		refs := issueworkflow.RefsOf(rows)
		children, found := refs[uuidToString(targetID)]
		if !found {
			writeError(w, http.StatusBadRequest, "workflow not found in this workspace")
			return
		}
		hasStudio := false
		for _, child := range children {
			if _, ok := refs[child]; ok {
				hasStudio = true
			}
		}
		if !hasStudio {
			writeErrorCode(w, http.StatusBadRequest, "workflow_has_no_studios", "a pipeline needs at least one step with a child workflow")
			return
		}
	}
	if err := h.checkProjectPipeline(ctx, qtx, loaded, targetID); err != nil {
		switch {
		case writeIssueWorkflowError(w, err):
		case isNotFound(err):
			writeError(w, http.StatusNotFound, "project not found")
		default:
			fail(err)
		}
		return
	}
	updated, err := qtx.SetProjectPipelineWorkflow(ctx, db.SetProjectPipelineWorkflowParams{
		ID: loaded.ID, WorkspaceID: loaded.WorkspaceID, PipelineWorkflowID: targetID,
	})
	if isNotFound(err) {
		writeError(w, http.StatusNotFound, "project not found")
		return
	}
	if err != nil {
		fail(err)
		return
	}
	if err := tx.Commit(ctx); err != nil {
		fail(err)
		return
	}
	writeJSON(w, http.StatusOK, h.publishProjectWorkflowUpdate(r, workspaceID, member, updated))
}
