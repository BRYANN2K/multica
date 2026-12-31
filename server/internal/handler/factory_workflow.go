package handler

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/multica-ai/multica/server/internal/issueworkflow"
	"github.com/multica-ai/multica/server/internal/logger"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
)

// A workflow draft is an edit kept beside the workflow that tasks do not see.
// Publishing writes it through the same path as PATCH.

const (
	maxFactoryDraftBytes    = 1 << 20
	maxFactoryPublishBytes  = 1 << 16
	factoryDraftInvalidCode = "invalid_workflow"
)

// FactoryDraftDocument is a draft as stored and returned.
type FactoryDraftDocument struct {
	Name           string                     `json:"name"`
	Description    string                     `json:"description"`
	Steps          []IssueWorkflowStepPayload `json:"steps"`
	Lanes          []issueworkflow.Lane       `json:"lanes"`
	Zones          []issueworkflow.Zone       `json:"zones"`
	DefaultLaneKey string                     `json:"default_lane_key,omitempty"`
	UpdatedAt      string                     `json:"updated_at"`
	UpdatedBy      *string                    `json:"updated_by"`
}

// writeRequest is the draft as a whole replacement of the workflow: every
// factory field is named, so what the draft leaves empty is cleared.
func (d FactoryDraftDocument) writeRequest() IssueWorkflowWriteRequest {
	steps := make([]IssueWorkflowStepInput, len(d.Steps))
	for i, s := range d.Steps {
		h := s.Handler
		zone, gate, child := s.ZoneKey, s.Gate, s.ChildWorkflowID
		lanes := append([]string{}, s.LaneKeys...)
		returns := s.MaxReturns
		route := s.RouteByInstructions != nil && *s.RouteByInstructions
		steps[i] = IssueWorkflowStepInput{
			StatusKey:           s.StatusKey,
			Handler:             &h,
			Instructions:        s.Instructions,
			NextStatusKey:       s.NextStatusKey,
			BackStatusKey:       s.BackStatusKey,
			RouteByInstructions: &route,
			ZoneKey:             &zone,
			LaneKeys:            &lanes,
			Gate:                &gate,
			MaxReturns:          &returns,
			ChildWorkflowID:     &child,
		}
	}
	lanes := append([]issueworkflow.Lane{}, d.Lanes...)
	zones := append([]issueworkflow.Zone{}, d.Zones...)
	name, description, defaultLane := d.Name, d.Description, d.DefaultLaneKey
	return IssueWorkflowWriteRequest{
		Name:           &name,
		Description:    &description,
		Steps:          &steps,
		Lanes:          &lanes,
		Zones:          &zones,
		DefaultLaneKey: &defaultLane,
	}
}

func decodeFactoryDraft(raw []byte) (*FactoryDraftDocument, error) {
	if len(raw) == 0 {
		return nil, nil
	}
	var doc FactoryDraftDocument
	if err := json.Unmarshal(raw, &doc); err != nil {
		return nil, err
	}
	if doc.Steps == nil {
		doc.Steps = []IssueWorkflowStepPayload{}
	}
	if doc.Lanes == nil {
		doc.Lanes = []issueworkflow.Lane{}
	}
	if doc.Zones == nil {
		doc.Zones = []issueworkflow.Zone{}
	}
	return &doc, nil
}

// checkFactoryDraft bounds what a draft holds. Publishing does the full
// validation: a draft may be unfinished.
func checkFactoryDraft(d FactoryDraftDocument) string {
	switch {
	case utf8.RuneCountInString(d.Name) > issueworkflow.MaxNameRunes:
		return "name is too long"
	case utf8.RuneCountInString(d.Description) > issueworkflow.MaxDescriptionRunes:
		return "description is too long"
	case len(d.Steps) > issueworkflow.MaxSteps:
		return "a workflow has too many statuses"
	case len(d.Lanes) > issueworkflow.MaxLanes:
		return "a workflow has too many lanes"
	case len(d.Zones) > issueworkflow.MaxZones:
		return "a workflow has too many zones"
	}
	for _, s := range d.Steps {
		if strings.TrimSpace(s.StatusKey) == "" {
			return "every step needs a status"
		}
		if utf8.RuneCountInString(s.Instructions) > issueworkflow.MaxInstructionsRunes {
			return "instructions are too long"
		}
	}
	return ""
}

// stepFactoryInputs keys the factory fields of a write by the status each step
// resolved to; inputs and steps are in the same order. A repeated status keeps
// its first step, as Arrange does.
func stepFactoryInputs(inputs []IssueWorkflowStepInput, steps []issueworkflow.Step) map[string]issueworkflow.StepFactoryInput {
	out := make(map[string]issueworkflow.StepFactoryInput, len(inputs))
	for i, in := range inputs {
		if i >= len(steps) {
			break
		}
		key := strings.TrimSpace(steps[i].StatusKey)
		if _, ok := out[key]; ok {
			continue
		}
		out[key] = issueworkflow.StepFactoryInput{
			ZoneKey:         in.ZoneKey,
			LaneKeys:        in.LaneKeys,
			Gate:            in.Gate,
			MaxReturns:      in.MaxReturns,
			ChildWorkflowID: in.ChildWorkflowID,
		}
	}
	return out
}

// mergeWorkflowFactory fills next with the factory fields a write leaves it
// with and returns the document to store. A *issueworkflow.ValidationError is
// the caller's mistake.
func mergeWorkflowFactory(
	ctx context.Context, q *db.Queries, wsUUID pgtype.UUID,
	next *issueworkflow.Definition, prev issueworkflow.Definition,
	req IssueWorkflowWriteRequest, stepInputs map[string]issueworkflow.StepFactoryInput, selfID string,
) ([]byte, error) {
	rows, err := q.ListIssueWorkflows(ctx, wsUUID)
	if err != nil {
		return nil, err
	}
	in := issueworkflow.FactoryInput{Lanes: req.Lanes, Zones: req.Zones, DefaultLaneKey: req.DefaultLaneKey}
	if err := issueworkflow.MergeFactory(next, prev, in, stepInputs, issueworkflow.RefsOf(rows), selfID); err != nil {
		return nil, err
	}
	return issueworkflow.EncodeFactory(*next)
}

// loadWorkflowForDraft resolves the workflow in the path and checks the caller
// may edit it.
func (h *Handler) loadWorkflowForDraft(w http.ResponseWriter, r *http.Request) (db.IssueWorkflow, db.Member, bool) {
	workspaceID := h.resolveWorkspaceID(r)
	wsUUID, ok := parseUUIDOrBadRequest(w, workspaceID, "workspace id")
	if !ok {
		return db.IssueWorkflow{}, db.Member{}, false
	}
	member, ok := h.requireWorkspaceMember(w, r, workspaceID, "workspace not found")
	if !ok {
		return db.IssueWorkflow{}, db.Member{}, false
	}
	id, ok := parseUUIDOrBadRequest(w, chi.URLParam(r, "id"), "workflow id")
	if !ok {
		return db.IssueWorkflow{}, db.Member{}, false
	}
	row, err := h.Queries.GetIssueWorkflow(r.Context(), db.GetIssueWorkflowParams{ID: id, WorkspaceID: wsUUID})
	if err != nil {
		writeErrorCode(w, http.StatusNotFound, "workflow_not_found", "workflow not found")
		return db.IssueWorkflow{}, db.Member{}, false
	}
	if !h.canEditIssueWorkflow(r, member, row) {
		writeError(w, http.StatusForbidden, "only the workflow owner and workspace admins can change this workflow")
		return db.IssueWorkflow{}, db.Member{}, false
	}
	return row, member, true
}

// SaveIssueWorkflowDraft is PUT /api/issue-workflows/{id}/draft.
func (h *Handler) SaveIssueWorkflowDraft(w http.ResponseWriter, r *http.Request) {
	row, member, ok := h.loadWorkflowForDraft(w, r)
	if !ok {
		return
	}
	var doc FactoryDraftDocument
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxFactoryDraftBytes)).Decode(&doc); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	if msg := checkFactoryDraft(doc); msg != "" {
		writeErrorCode(w, http.StatusBadRequest, factoryDraftInvalidCode, msg)
		return
	}
	doc.UpdatedAt = time.Now().UTC().Format(time.RFC3339Nano)
	doc.UpdatedBy = uuidToPtr(member.UserID)
	raw, err := json.Marshal(doc)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to save the draft")
		return
	}
	h.writeWorkflowDraft(w, r, row, member, raw)
}

// DiscardIssueWorkflowDraft is DELETE /api/issue-workflows/{id}/draft.
func (h *Handler) DiscardIssueWorkflowDraft(w http.ResponseWriter, r *http.Request) {
	row, member, ok := h.loadWorkflowForDraft(w, r)
	if !ok {
		return
	}
	h.writeWorkflowDraft(w, r, row, member, nil)
}

func (h *Handler) writeWorkflowDraft(w http.ResponseWriter, r *http.Request, row db.IssueWorkflow, member db.Member, draft []byte) {
	updated, err := h.Queries.SetIssueWorkflowDraft(r.Context(), db.SetIssueWorkflowDraftParams{
		ID: row.ID, WorkspaceID: row.WorkspaceID, Draft: draft,
	})
	if err != nil {
		slog.Warn("save workflow draft failed", append(logger.RequestAttrs(r), "error", err)...)
		writeError(w, http.StatusInternalServerError, "failed to save the draft")
		return
	}
	h.publishIssueWorkflowChanged(uuidToString(row.WorkspaceID), member, "updated")
	h.writeIssueWorkflow(w, r, http.StatusOK, updated)
}

// PublishIssueWorkflowDraft is POST /api/issue-workflows/{id}/draft/publish.
// It answers like PATCH: a dry run returns the status mapping plan, and a
// write that would strand tasks is refused until status_mapping covers them.
func (h *Handler) PublishIssueWorkflowDraft(w http.ResponseWriter, r *http.Request) {
	var req struct {
		StatusMapping map[string]string `json:"status_mapping"`
		DryRun        bool              `json:"dry_run"`
	}
	if r.ContentLength != 0 {
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxFactoryPublishBytes)).Decode(&req); err != nil {
			writeError(w, http.StatusBadRequest, "invalid request body")
			return
		}
	}
	h.updateIssueWorkflow(w, r, true, func(current db.IssueWorkflow) (IssueWorkflowWriteRequest, bool) {
		doc, err := decodeFactoryDraft(current.Draft)
		if err != nil || doc == nil {
			writeErrorCode(w, http.StatusConflict, "workflow_draft_missing", "this workflow has no draft to publish")
			return IssueWorkflowWriteRequest{}, false
		}
		write := doc.writeRequest()
		write.StatusMapping, write.DryRun = req.StatusMapping, req.DryRun
		return write, true
	})
}
