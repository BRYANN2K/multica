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

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/multica-ai/multica/server/internal/dossier"
	"github.com/multica-ai/multica/server/internal/fieldlimit"
	"github.com/multica-ai/multica/server/internal/issuestatus"
	"github.com/multica-ai/multica/server/internal/issueworkflow"
	"github.com/multica-ai/multica/server/internal/logger"
	"github.com/multica-ai/multica/server/internal/modelsetting"
	"github.com/multica-ai/multica/server/internal/projectaccess"
	"github.com/multica-ai/multica/server/pkg/agent"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
	"github.com/multica-ai/multica/server/pkg/dbid"
)

// A task begun from a starting point of its workflow takes that start's lane
// and opens with its dossier laid out, in the write that creates it, so the
// agent it wakes never sees it half made.

// dossierAreasMetadataKey holds the keys of what an audit was asked to look at.
const dossierAreasMetadataKey = "dossier_areas"

// IssueStartRequest begins a task from a starting point of its workflow.
// Without a key the task only enters the workflow by its first step.
type IssueStartRequest struct {
	Key string `json:"key"`
	// Answers are keyed by the fields of the starting point.
	Answers map[string]string `json:"answers,omitempty"`
	// Areas are the keys of what an audit looks at; none means all of them.
	Areas []string `json:"areas,omitempty"`
	// ModelSettings is the model of the issue's runs by step, written with it
	// so that the first run already has it.
	ModelSettings map[string]modelsetting.Setting `json:"model_settings,omitempty"`
}

type startError struct{ code, message string }

func (e *startError) Error() string { return e.message }

// issueStart is a starting point made ready to write.
type issueStart struct {
	point *issueworkflow.StartingPoint
	areas []string
	lane  string
	// models is the validated ModelSettings, encoded.
	models map[string][]byte
}

// startStep is where a task enters the workflow on a lane: the first step the
// lane takes that is not the parking one.
func startStep(def issueworkflow.Definition, lane string) string {
	for _, s := range def.ForLane(lane, "").Steps {
		if s.StatusKey != issuestatus.Backlog {
			return s.StatusKey
		}
	}
	return issueworkflow.StartStatus
}

// answered reports whether what the starting point asks was written: a field
// where it asks any, else the areas of an audit or the words of the task.
func (s issueStart) answered(description string, answers map[string]string) bool {
	if s.point == nil {
		return false
	}
	for _, f := range s.point.Fields {
		if strings.TrimSpace(answers[f.Key]) != "" {
			return true
		}
	}
	return len(s.areas) > 0 || (len(s.point.Fields) == 0 && strings.TrimSpace(description) != "")
}

// afterFirst is the step a task goes straight on to when writing it was the
// whole of its first step, or "" when it waits there.
func (s issueStart) afterFirst(def issueworkflow.Definition, first string) string {
	if s.point == nil || !s.point.FirstStepDone {
		return ""
	}
	next := def.ForLane(s.lane, "").NextStatus(first)
	if next == first || issueworkflow.IsFixed(next) {
		return ""
	}
	return next
}

// recordWrittenStep says in the history that the task left its first step, done
// by writing it: the step is then one it went through, not one it jumped.
func (h *Handler) recordWrittenStep(ctx context.Context, issue db.Issue, first, actorType, actorID string) {
	details, _ := json.Marshal(map[string]string{"from": first, "to": issue.Status})
	if _, err := h.Queries.CreateActivity(ctx, db.CreateActivityParams{
		ID: dbid.NewV7(), WorkspaceID: issue.WorkspaceID, IssueID: issue.ID,
		ActorType: strToText(actorType), ActorID: optionalActorUUID(actorID),
		Action: "status_changed", Details: details,
	}); err != nil {
		slog.Warn("record written step failed", "issue_id", uuidToString(issue.ID), "error", err)
	}
}

func findStartingPoint(def *issueworkflow.Definition, key string) (*issueworkflow.StartingPoint, error) {
	var keys []string
	if def != nil {
		for i := range def.StartingPoints {
			if def.StartingPoints[i].Key == key {
				return &def.StartingPoints[i], nil
			}
			keys = append(keys, def.StartingPoints[i].Key)
		}
	}
	if len(keys) == 0 {
		return nil, &startError{"unknown_start", "the workflow of this task has no starting points"}
	}
	return nil, &startError{"unknown_start", "unknown starting point; use one of: " + strings.Join(keys, ", ")}
}

// planIssueStart checks what a create asks of its workflow before anything is
// written.
func planIssueStart(def *issueworkflow.Definition, req *IssueStartRequest, lane string) (issueStart, error) {
	out := issueStart{lane: strings.TrimSpace(lane)}
	if req != nil && strings.TrimSpace(req.Key) != "" {
		point, err := findStartingPoint(def, strings.TrimSpace(req.Key))
		if err != nil {
			return out, err
		}
		out.point = point
		if out.lane == "" {
			out.lane = point.LaneKey
		}
		for _, f := range point.Fields {
			if f.Required && strings.TrimSpace(req.Answers[f.Key]) == "" {
				return out, &startError{"start_field_required", fmt.Sprintf("%q (%s) is required to start this way", f.Label, f.Key)}
			}
		}
		for key := range req.Answers {
			if !slices.ContainsFunc(point.Fields, func(f issueworkflow.StartField) bool { return f.Key == key }) {
				return out, &startError{"unknown_field", "this starting point does not ask for " + key}
			}
		}
		if point.Audit != nil {
			for _, a := range point.Audit.Areas {
				if len(req.Areas) == 0 || slices.Contains(req.Areas, a.Key) {
					out.areas = append(out.areas, a.Key)
				}
			}
			if len(point.Audit.Areas) > 0 && len(out.areas) == 0 {
				return out, &startError{"unknown_area", "choose at least one thing this audit can look at"}
			}
		}
	}
	if req != nil {
		for key, setting := range req.ModelSettings {
			if def == nil || !def.Has(key) {
				return out, &startError{"invalid_model_setting", "the workflow has no step " + key}
			}
			if setting.IsZero() {
				continue
			}
			set, err := modelsetting.Validate(setting, agent.IsKnownThinkingValue)
			if err != nil {
				return out, &startError{"invalid_model_setting", err.Error()}
			}
			raw, err := json.Marshal(set)
			if err != nil {
				return out, err
			}
			if out.models == nil {
				out.models = map[string][]byte{}
			}
			out.models[key] = raw
		}
	}
	if out.lane != "" && !hasLane(def, out.lane) {
		return out, &startError{"unknown_lane", "the workflow has no lane " + out.lane}
	}
	return out, nil
}

// layout is the description of a task that begins this way: what was written,
// then each section, holding the answer to the field of the same key.
func (s issueStart) layout(description string, answers map[string]string) (string, error) {
	if s.point == nil {
		return description, nil
	}
	sections := make([]dossier.Section, 0, len(s.point.Sections))
	placed := map[string]bool{}
	for _, t := range s.point.Sections {
		sections = append(sections, dossier.Section{Key: t.Key, Title: t.Title, Kind: t.Kind, Body: answers[t.Key]})
		placed[t.Key] = true
	}
	for _, f := range s.point.Fields {
		answer := strings.TrimSpace(answers[f.Key])
		if placed[f.Key] || answer == "" {
			continue
		}
		line := "**" + f.Label + "**"
		if strings.Contains(answer, "\n") {
			line += "\n\n" + answer
		} else {
			line += " " + answer
		}
		if dossier.Is(description) {
			description = line + "\n\n" + description
		} else {
			description = strings.TrimSpace(strings.TrimSpace(description) + "\n\n" + line)
		}
	}
	return dossier.Layout(description, sections)
}

// stamp writes the lane and the start on the new row, in its transaction.
func (s issueStart) stamp(ctx context.Context, qtx *db.Queries, issue *db.Issue) error {
	if s.lane != "" {
		updated, err := qtx.SetIssueLane(ctx, db.SetIssueLaneParams{
			ID: issue.ID, WorkspaceID: issue.WorkspaceID, LaneKey: pgtype.Text{String: s.lane, Valid: true},
		})
		if err == nil {
			*issue = updated
		} else if !errors.Is(err, pgx.ErrNoRows) {
			return err
		}
	}
	for key, raw := range s.models {
		if err := qtx.SetIssueModelSetting(ctx, db.SetIssueModelSettingParams{
			IssueID: issue.ID, WorkspaceID: issue.WorkspaceID, StatusKey: key, Setting: raw,
		}); err != nil {
			return err
		}
	}
	if s.point == nil {
		return nil
	}
	return s.stampMetadata(ctx, qtx, issue)
}

func (s issueStart) stampMetadata(ctx context.Context, qtx *db.Queries, issue *db.Issue) error {
	values := map[string]string{dossierStartMetadataKey: s.point.Key, dossierAreasMetadataKey: strings.Join(s.areas, ",")}
	for _, key := range []string{dossierStartMetadataKey, dossierAreasMetadataKey} {
		if values[key] == "" {
			row, err := qtx.DeleteIssueMetadataKey(ctx, db.DeleteIssueMetadataKeyParams{ID: issue.ID, WorkspaceID: issue.WorkspaceID, Key: key})
			if err == nil {
				issue.Metadata, issue.Revision = row.Metadata, row.Revision
			} else if !errors.Is(err, pgx.ErrNoRows) {
				return err
			}
			continue
		}
		value, err := json.Marshal(values[key])
		if err != nil {
			return err
		}
		row, err := qtx.SetIssueMetadataKey(ctx, db.SetIssueMetadataKeyParams{ID: issue.ID, WorkspaceID: issue.WorkspaceID, Key: key, Value: value})
		if err == nil {
			issue.Metadata, issue.Revision = row.Metadata, row.Revision
		} else if !errors.Is(err, pgx.ErrNoRows) {
			return err
		}
	}
	return nil
}

// firstWords is what a title is made of when nothing but answers was typed.
func (s issueStart) firstWords(description string, answers map[string]string) string {
	if strings.TrimSpace(description) != "" || s.point == nil {
		return description
	}
	for _, f := range s.point.Fields {
		if answer := strings.TrimSpace(answers[f.Key]); answer != "" {
			return answer
		}
	}
	return s.point.Name
}

// startedIssueID is the id of the task one request makes. The same key from
// the same person names the same row, so two clicks or a retry give one task.
func startedIssueID(workspaceID, creatorID string, key uuid.UUID) pgtype.UUID {
	return pgtype.UUID{Bytes: uuid.NewSHA1(key, []byte("issue:"+workspaceID+":"+creatorID)), Valid: true}
}

func isIssueIDTaken(err error) bool {
	var pgErr *pgconn.PgError
	return errors.As(err, &pgErr) && pgErr.ConstraintName == "issue_pkey"
}

// writeStartError answers a create or a change of start that was refused.
func writeStartError(w http.ResponseWriter, err error) bool {
	var refused *startError
	var content *dossier.ContentError
	switch {
	case errors.As(err, &refused):
		writeErrorCode(w, http.StatusBadRequest, refused.code, refused.message)
	case errors.As(err, &content):
		writeErrorCode(w, http.StatusBadRequest, "invalid_content", "what was written holds the heading of a dossier section; remove it")
	default:
		return false
	}
	return true
}

// writeStartedIssue answers a repeated create with the task the first one made.
func (h *Handler) writeStartedIssue(w http.ResponseWriter, r *http.Request, issue db.Issue) {
	if !h.requireProjectVisible(w, r, uuidToString(issue.WorkspaceID), issue.ProjectID, http.StatusNotFound, "issue not found") {
		return
	}
	resp := issueToResponse(issue, h.getIssuePrefix(r.Context(), issue.WorkspaceID))
	h.fillStatusCategory(r.Context(), issue.WorkspaceID, projectaccess.Hidden{}, &resp)
	writeJSON(w, http.StatusOK, CreateIssueResponse{IssueResponse: resp})
}

// SetIssueDossierStart is PUT /api/issues/{id}/dossier/start: it lays the
// dossier out as another starting point does and takes its lane, which an agent
// may not use to pass a person by. Nothing written is removed.
func (h *Handler) SetIssueDossierStart(w http.ResponseWriter, r *http.Request) {
	r = h.withWakeupActor(r)
	issue, ok := h.loadIssueForUser(w, r, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	var req struct {
		Key   string   `json:"key"`
		Areas []string `json:"areas"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxDossierRequestBytes)).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	ctx := r.Context()
	failed := func(err error) {
		slog.Error("set dossier start failed", append(logger.RequestAttrs(r), "issue_id", uuidToString(issue.ID), "error", err)...)
		writeError(w, http.StatusInternalServerError, "failed to change the starting point; nothing was changed")
	}
	def, _, err := h.workflowDefinition(ctx, issue)
	if err != nil {
		failed(err)
		return
	}
	point, err := findStartingPoint(def, strings.TrimSpace(req.Key))
	if err != nil {
		writeStartError(w, err)
		return
	}
	plan, err := planIssueStart(&issueworkflow.Definition{Factory: issueworkflow.Factory{
		Lanes: def.Lanes, StartingPoints: []issueworkflow.StartingPoint{withoutRequired(*point)},
	}}, &IssueStartRequest{Key: point.Key, Areas: req.Areas}, "")
	if err != nil {
		writeStartError(w, err)
		return
	}
	actorType, actorID := h.resolveActor(r, requestUserID(r), uuidToString(issue.WorkspaceID))
	client := h.issueCollab(ctx)
	if client != nil {
		issue = h.flushIssueDescriptionForAgent(ctx, issue)
	}
	tx, err := h.beginWakeupWrite(ctx)
	if err != nil {
		failed(err)
		return
	}
	defer tx.Rollback(ctx)
	qtx := h.Queries.WithTx(tx)
	current, err := qtx.LockIssueForDescriptionUpdate(ctx, db.LockIssueForDescriptionUpdateParams{ID: issue.ID, WorkspaceID: issue.WorkspaceID})
	if err != nil {
		failed(err)
		return
	}
	if plan.lane != "" {
		if err := checkLane(ctx, qtx, current, plan.lane); err != nil {
			if !writeIssueWorkflowError(w, err) {
				failed(err)
			}
			return
		}
	}
	content, err := plan.layout(current.Description.String, nil)
	if err != nil {
		writeStartError(w, err)
		return
	}
	if writeIfFieldTooLong(w, fieldlimit.CheckIssueDescription(content, current.Description.String)) {
		return
	}
	updated := current
	if content != current.Description.String {
		if updated, err = qtx.UpdateIssue(ctx, descriptionOnlyParams(current, content, h.wakeupSourceTaskID(r))); err == nil {
			err = recordIssueDescriptionRevision(ctx, qtx, current, updated)
		}
	}
	if err == nil {
		err = plan.stamp(ctx, qtx, &updated)
	}
	if err == nil {
		err = tx.Commit(ctx)
	}
	if err != nil {
		failed(err)
		return
	}
	if updated.DescriptionRevision != current.DescriptionRevision {
		if client != nil {
			h.syncIssueDescriptionCollab(r, client, current, updated, actorType, actorID)
		}
		h.publishIssueDescriptionUpdated(ctx, current, updated, actorType, actorID, nil)
	}
	if updated.LaneKey != current.LaneKey {
		h.releaseModelWaits(ctx, updated.WorkspaceID, updated.ID)
	}
	h.publishIssueSnapshots(ctx, []db.Issue{updated}, actorType, actorID)
	h.writeDossier(w, r, updated)
}

// withoutRequired is a starting point taken by a task that already exists:
// its questions are not asked again.
func withoutRequired(p issueworkflow.StartingPoint) issueworkflow.StartingPoint {
	p.Fields = slices.Clone(p.Fields)
	for i := range p.Fields {
		p.Fields[i].Required = false
	}
	return p
}
