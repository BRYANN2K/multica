package handler

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/multica-ai/multica/server/internal/issueworkflow"
	"github.com/multica-ai/multica/server/internal/logger"
	"github.com/multica-ai/multica/server/internal/modelsetting"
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
	Name           string               `json:"name"`
	Description    string               `json:"description"`
	Steps          []FactoryDraftStep   `json:"steps"`
	Lanes          []issueworkflow.Lane `json:"lanes"`
	Zones          []issueworkflow.Zone `json:"zones"`
	DefaultLaneKey string               `json:"default_lane_key,omitempty"`
	issueworkflow.AfterMerge
	// StartingPoints absent from a draft keeps the published ones, so a client
	// that does not know them cannot drop them by publishing.
	StartingPoints *[]issueworkflow.StartingPoint `json:"starting_points,omitempty"`
	// Pointers, so that a draft which does not name them keeps the published
	// ones.
	HandedStatusKey *string                        `json:"handed_status_key,omitempty"`
	ContractFields  *[]issueworkflow.ContractField `json:"contract_fields,omitempty"`
	// VerifyOtherModel is nil so that a draft which does not name it keeps the
	// published choice.
	VerifyOtherModel *bool `json:"verify_other_model,omitempty"`
	// BaseVersion is the published version the draft was made from; publishing
	// it over a later one is refused.
	BaseVersion string  `json:"base_version,omitempty"`
	UpdatedAt   string  `json:"updated_at"`
	UpdatedBy   *string `json:"updated_by"`
}

// FactoryDraftStep is a step of a draft. NewStatus is a status the workspace
// does not have yet: publishing creates it, and status_key is then only the
// placeholder other steps point at.
type FactoryDraftStep struct {
	IssueWorkflowStepPayload
	NewStatus *NewWorkflowStatus `json:"new_status,omitempty"`
	// View stands over the embedded one so that a draft which does not name it,
	// written by a client that does not know it, keeps the published view.
	View *string `json:"view,omitempty"`
	// The model settings stand over the embedded ones for the same reason.
	ModelSetting *modelsetting.Setting            `json:"model_setting,omitempty"`
	LaneModels   *map[string]modelsetting.Setting `json:"lane_models,omitempty"`
	CodeRole     *string                          `json:"code_role,omitempty"`
	// Optional, its condition, the name and the icon likewise.
	Optional  *bool   `json:"optional,omitempty"`
	Condition *string `json:"condition,omitempty"`
	Name      *string `json:"name,omitempty"`
	Icon      *string `json:"icon,omitempty"`
	// Replies likewise.
	Replies *[]string `json:"replies,omitempty"`
}

// workflowVersion is the version of a workflow as clients send it back.
func workflowVersion(t pgtype.Timestamptz) string {
	if !t.Valid {
		return ""
	}
	return t.Time.UTC().Format(time.RFC3339Nano)
}

// staleVersion reports whether base names another version than current. A nil
// or empty base claims nothing.
func staleVersion(base *string, current pgtype.Timestamptz) bool {
	if base == nil || *base == "" {
		return false
	}
	at, err := time.Parse(time.RFC3339Nano, *base)
	return err != nil || !at.Equal(current.Time)
}

func writeWorkflowChanged(w http.ResponseWriter) {
	writeErrorCode(w, http.StatusConflict, "workflow_changed", "someone else changed this workflow since you started editing it")
}

func writeDraftChanged(w http.ResponseWriter) {
	writeErrorCode(w, http.StatusConflict, "workflow_draft_changed", "someone else changed the draft of this workflow")
}

// renameNewKeys rewrites what points at a placeholder to the key of the status
// created for it: lines, instructions, and the workflow's own pointers (nil
// when not sent). keys is aligned with steps and empty for existing statuses.
func renameNewKeys(steps []issueworkflow.Step, keys []string, pointers ...*string) {
	pairs := []string{}
	created := map[string]string{}
	for i, key := range keys {
		if key != "" && i < len(steps) {
			created[key] = steps[i].StatusKey
			pairs = append(pairs, "{{status:"+key+"}}", "{{status:"+steps[i].StatusKey+"}}")
		}
	}
	if len(created) == 0 {
		return
	}
	for _, p := range pointers {
		if p != nil && created[*p] != "" {
			*p = created[*p]
		}
	}
	references := strings.NewReplacer(pairs...)
	for i := range steps {
		if to, ok := created[steps[i].NextStatusKey]; ok {
			steps[i].NextStatusKey = to
		}
		if to, ok := created[steps[i].BackStatusKey]; ok {
			steps[i].BackStatusKey = to
		}
		steps[i].Instructions = references.Replace(steps[i].Instructions)
	}
}

// writeRequest is the draft as a whole replacement of the workflow: every
// factory field is named, so what the draft leaves empty is cleared.
func (d FactoryDraftDocument) writeRequest() IssueWorkflowWriteRequest {
	steps := make([]IssueWorkflowStepInput, len(d.Steps))
	newKeys := make([]string, len(d.Steps))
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
			Name:                s.Name,
			Icon:                s.Icon,
			Replies:             s.Replies,
			ZoneKey:             &zone,
			LaneKeys:            &lanes,
			Gate:                &gate,
			MaxReturns:          &returns,
			ChildWorkflowID:     &child,
			View:                s.View,
			ModelSetting:        s.ModelSetting,
			LaneModels:          s.LaneModels,
			CodeRole:            s.CodeRole,
			Optional:            s.Optional,
			Condition:           s.Condition,
		}
		if s.NewStatus != nil {
			status := *s.NewStatus
			steps[i].StatusKey, steps[i].NewStatus = "", &status
			newKeys[i] = s.StatusKey
		}
	}
	lanes := append([]issueworkflow.Lane{}, d.Lanes...)
	zones := append([]issueworkflow.Zone{}, d.Zones...)
	name, description, defaultLane, after := d.Name, d.Description, d.DefaultLaneKey, d.AfterMerge
	return IssueWorkflowWriteRequest{
		Name:           &name,
		Description:    &description,
		Steps:          &steps,
		Lanes:          &lanes,
		Zones:          &zones,
		DefaultLaneKey: &defaultLane,

		MergedStatusKey:   &after.MergedStatusKey,
		ReleasedStatusKey: &after.ReleasedStatusKey,
		StartingPoints:    d.StartingPoints,
		HandedStatusKey:   d.HandedStatusKey,
		ContractFields:    d.ContractFields,
		VerifyOtherModel:  d.VerifyOtherModel,

		newKeys: newKeys,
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
		doc.Steps = []FactoryDraftStep{}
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
	case d.StartingPoints != nil && len(*d.StartingPoints) > issueworkflow.MaxStartingPoints:
		return "a workflow has too many starting points"
	}
	for _, s := range d.Steps {
		if strings.TrimSpace(s.StatusKey) == "" {
			return "every step needs a status"
		}
		if s.NewStatus != nil && utf8.RuneCountInString(s.NewStatus.Name) > issueworkflow.MaxNameRunes {
			return "status name is too long"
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
			Name:            in.Name,
			Icon:            in.Icon,
			ZoneKey:         in.ZoneKey,
			LaneKeys:        in.LaneKeys,
			Gate:            in.Gate,
			MaxReturns:      in.MaxReturns,
			ChildWorkflowID: in.ChildWorkflowID,
			View:            in.View,
			ModelSetting:    in.ModelSetting,
			LaneModels:      in.LaneModels,
			CodeRole:        in.CodeRole,
			Optional:        in.Optional,
			Condition:       in.Condition,
			Replies:         in.Replies,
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
	in := issueworkflow.FactoryInput{Lanes: req.Lanes, Zones: req.Zones, DefaultLaneKey: req.DefaultLaneKey,
		AfterMergeInput:  issueworkflow.AfterMergeInput{MergedStatusKey: req.MergedStatusKey, ReleasedStatusKey: req.ReleasedStatusKey},
		StartingPoints:   req.StartingPoints,
		PassingInput:     issueworkflow.PassingInput{HandedStatusKey: req.HandedStatusKey, ContractFields: req.ContractFields},
		VerifyOtherModel: req.VerifyOtherModel}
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

// SaveIssueWorkflowDraft is PUT /api/issue-workflows/{id}/draft. The body says
// what it starts from: base_draft_version, the updated_at of the draft it
// replaces, and base_version, the published version. Either having moved is a
// 409, so no one's edit is written over unseen.
func (h *Handler) SaveIssueWorkflowDraft(w http.ResponseWriter, r *http.Request) {
	row, member, ok := h.loadWorkflowForDraft(w, r)
	if !ok {
		return
	}
	var req struct {
		FactoryDraftDocument
		BaseDraftVersion *string `json:"base_draft_version"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxFactoryDraftBytes)).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	doc := req.FactoryDraftDocument
	if msg := checkFactoryDraft(doc); msg != "" {
		writeErrorCode(w, http.StatusBadRequest, factoryDraftInvalidCode, msg)
		return
	}
	expected := pgtype.Timestamptz{}
	if doc.BaseVersion != "" {
		at, err := time.Parse(time.RFC3339Nano, doc.BaseVersion)
		if err != nil {
			writeError(w, http.StatusBadRequest, "base_version is not a version of this workflow")
			return
		}
		expected = pgtype.Timestamptz{Time: at, Valid: true}
	} else {
		doc.BaseVersion = workflowVersion(row.UpdatedAt)
	}
	doc.UpdatedAt = time.Now().UTC().Format(time.RFC3339Nano)
	doc.UpdatedBy = uuidToPtr(member.UserID)
	raw, err := json.Marshal(doc)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to save the draft")
		return
	}
	// An empty stamp expects no draft. A client that sends none is not checked.
	expectedDraft := pgtype.Text{}
	if req.BaseDraftVersion != nil {
		expectedDraft = pgtype.Text{String: *req.BaseDraftVersion, Valid: true}
	}
	h.writeWorkflowDraft(w, r, member, db.SwapIssueWorkflowDraftParams{
		ID: row.ID, WorkspaceID: row.WorkspaceID, Draft: raw,
		ExpectedDraft: expectedDraft, ExpectedVersion: expected,
	})
}

// DiscardIssueWorkflowDraft is DELETE /api/issue-workflows/{id}/draft. With
// base_draft_version in the query, a draft written since is kept.
func (h *Handler) DiscardIssueWorkflowDraft(w http.ResponseWriter, r *http.Request) {
	row, member, ok := h.loadWorkflowForDraft(w, r)
	if !ok {
		return
	}
	expected := pgtype.Text{}
	if r.URL.Query().Has("base_draft_version") {
		expected = pgtype.Text{String: r.URL.Query().Get("base_draft_version"), Valid: true}
	}
	h.writeWorkflowDraft(w, r, member, db.SwapIssueWorkflowDraftParams{
		ID: row.ID, WorkspaceID: row.WorkspaceID, ExpectedDraft: expected,
	})
}

func (h *Handler) writeWorkflowDraft(w http.ResponseWriter, r *http.Request, member db.Member, write db.SwapIssueWorkflowDraftParams) {
	ctx := r.Context()
	updated, err := h.Queries.SwapIssueWorkflowDraft(ctx, write)
	if errors.Is(err, pgx.ErrNoRows) {
		current, getErr := h.Queries.GetIssueWorkflow(ctx, db.GetIssueWorkflowParams{ID: write.ID, WorkspaceID: write.WorkspaceID})
		switch {
		case errors.Is(getErr, pgx.ErrNoRows):
			writeErrorCode(w, http.StatusNotFound, "workflow_not_found", "workflow not found")
		case getErr == nil && write.ExpectedVersion.Valid && !current.UpdatedAt.Time.Equal(write.ExpectedVersion.Time):
			writeWorkflowChanged(w)
		default:
			writeDraftChanged(w)
		}
		return
	}
	if err != nil {
		slog.Warn("save workflow draft failed", append(logger.RequestAttrs(r), "error", err)...)
		writeError(w, http.StatusInternalServerError, "failed to save the draft")
		return
	}
	h.publishIssueWorkflowChanged(uuidToString(write.WorkspaceID), member, "updated")
	h.writeIssueWorkflow(w, r, http.StatusOK, updated)
}

// PublishIssueWorkflowDraft is POST /api/issue-workflows/{id}/draft/publish.
// It answers like PATCH: a dry run returns the status mapping plan, and a
// write that would strand tasks is refused until status_mapping covers them.
// draft_version, the updated_at of the draft the caller read, keeps a draft
// written since from being published unread.
func (h *Handler) PublishIssueWorkflowDraft(w http.ResponseWriter, r *http.Request) {
	var req struct {
		StatusMapping map[string]string `json:"status_mapping"`
		DryRun        bool              `json:"dry_run"`
		DraftVersion  string            `json:"draft_version"`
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
		if req.DraftVersion != "" && req.DraftVersion != doc.UpdatedAt {
			writeDraftChanged(w)
			return IssueWorkflowWriteRequest{}, false
		}
		write := doc.writeRequest()
		write.StatusMapping, write.DryRun = req.StatusMapping, req.DryRun
		write.BaseVersion = &doc.BaseVersion
		return write, true
	})
}
