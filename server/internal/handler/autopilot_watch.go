package handler

// What the automations page reads and writes beside the autopilot endpoints:
// what an automation does with its findings, where their tasks are born and what
// they go through, its last runs with their tasks, a draft an agent prepares,
// and the project's word on merges nobody looks at.

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"slices"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/multica-ai/multica/server/internal/issueworkflow"
	"github.com/multica-ai/multica/server/internal/logger"
	"github.com/multica-ai/multica/server/internal/modelsetting"
	"github.com/multica-ai/multica/server/internal/projectaccess"
	"github.com/multica-ai/multica/server/internal/service"
	"github.com/multica-ai/multica/server/internal/util"
	"github.com/multica-ai/multica/server/pkg/agent"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
	"github.com/multica-ai/multica/server/pkg/protocol"
)

const executionModeError = "execution_mode must be create_issue, run_only, findings, or chat_turn"

func isValidExecutionMode(mode string) bool {
	switch mode {
	case "create_issue", "run_only", "chat_turn", service.ExecutionModeFindings:
		return true
	}
	return false
}

// automationPlaceInput is the choice of an automation as it stands.
func automationPlaceInput(ap db.Autopilot, policy service.FindingPolicy) service.AutomationPlaceInput {
	return service.AutomationPlaceInput{
		WorkspaceID: ap.WorkspaceID, ProjectID: ap.ProjectID,
		StudioWorkflowID: policy.StudioWorkflowID, LaneKey: policy.LaneKey,
		Propose:      ap.ExecutionMode == service.ExecutionModeFindings,
		AssigneeType: ap.AssigneeType, AssigneeID: ap.AssigneeID,
	}
}

func writeAutomationPlaceProblem(w http.ResponseWriter, problem string) {
	writeErrorCode(w, http.StatusBadRequest, "automation_"+problem, service.PlaceProblemText(problem))
}

// checkSwitchedOnRoad refuses to leave switched on an automation whose tasks
// cannot take the road it names.
func (h *Handler) checkSwitchedOnRoad(w http.ResponseWriter, r *http.Request, q *db.Queries, ap db.Autopilot) bool {
	if ap.ExecutionMode != service.ExecutionModeFindings || ap.Status != "active" {
		return true
	}
	place, err := service.ResolveAutomationPlace(r.Context(), q, automationPlaceInput(ap, service.ParseFindingPolicy(ap.FindingPolicy)))
	if err != nil {
		slog.Warn("automation road check failed", append(logger.RequestAttrs(r), "error", err)...)
		writeError(w, http.StatusInternalServerError, "failed to check where the tasks of this automation go")
		return false
	}
	if place.Problem != "" {
		writeAutomationPlaceProblem(w, place.Problem)
		return false
	}
	return true
}

// validateAppEvent checks what an event trigger waits for against the
// workspace as it is.
func (h *Handler) validateAppEvent(w http.ResponseWriter, r *http.Request, ap db.Autopilot, req *service.AppEvent) ([]byte, bool) {
	if req == nil {
		writeError(w, http.StatusBadRequest, "app_event is required for event triggers")
		return nil, false
	}
	event := service.AppEvent{Type: req.Type}
	switch req.Type {
	case service.AppEventReleaseMerged:
	case service.AppEventStepReached:
		event.StatusKey, event.WorkflowID = strings.TrimSpace(req.StatusKey), strings.TrimSpace(req.WorkflowID)
		catalog, err := h.workflowStatusCatalog(r.Context(), h.Queries, ap.WorkspaceID)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "failed to read the statuses")
			return nil, false
		}
		if _, ok := catalog[event.StatusKey]; !ok {
			writeErrorCode(w, http.StatusBadRequest, "unknown_status", "app_event.status_key must be a status of this workspace")
			return nil, false
		}
		if event.WorkflowID != "" {
			id, ok := parseUUIDOrBadRequest(w, event.WorkflowID, "app_event.workflow_id")
			if !ok {
				return nil, false
			}
			if _, err := h.Queries.GetIssueWorkflow(r.Context(), db.GetIssueWorkflowParams{ID: id, WorkspaceID: ap.WorkspaceID}); err != nil {
				writeErrorCode(w, http.StatusBadRequest, "workflow_not_found", "workflow not found in this workspace")
				return nil, false
			}
			event.WorkflowID = uuidToString(id)
		}
	default:
		writeError(w, http.StatusBadRequest, "app_event.type must be step_reached or release_merged")
		return nil, false
	}
	encoded, err := json.Marshal(event)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to encode app_event")
		return nil, false
	}
	return encoded, true
}

// draftingRun reports whether the request comes from the run that prepares a
// draft.
func (h *Handler) draftingRun(r *http.Request, workspaceID string) bool {
	if actorType, _ := h.resolveActor(r, requestUserID(r), workspaceID); actorType != "agent" {
		return false
	}
	taskID, err := util.ParseUUID(r.Header.Get("X-Task-ID"))
	if err != nil {
		return false
	}
	task, err := h.Queries.GetAgentTask(r.Context(), taskID)
	if err != nil || !task.AutopilotRunID.Valid {
		return false
	}
	run, err := h.Queries.GetAutopilotRun(r.Context(), task.AutopilotRunID)
	return err == nil && service.DraftOf(run) != nil
}

// ── Policy ──────────────────────────────────────────────────────────────────

type findingPolicyResponse struct {
	Cap              int    `json:"cap"`
	UpdateOpen       bool   `json:"update_open"`
	UrgentFrom       string `json:"urgent_from"`
	NotifyMe         bool   `json:"notify_me"`
	StudioWorkflowID string `json:"studio_workflow_id"`
	LaneKey          string `json:"lane_key"`
}

func findingPolicyFor(ap db.Autopilot, userID string) findingPolicyResponse {
	p := service.ParseFindingPolicy(ap.FindingPolicy)
	return findingPolicyResponse{
		Cap: p.Cap, UpdateOpen: p.UpdateOpen, UrgentFrom: p.UrgentFrom,
		NotifyMe:         slices.Contains(p.NotifyUserIDs, userID),
		StudioWorkflowID: p.StudioWorkflowID, LaneKey: p.LaneKey,
	}
}

type setFindingPolicyRequest struct {
	Cap        *int    `json:"cap"`
	UpdateOpen *bool   `json:"update_open"`
	UrgentFrom *string `json:"urgent_from"`
	// Notify asks, for the caller, to hear of a serious finding at once.
	Notify           *bool   `json:"notify"`
	StudioWorkflowID *string `json:"studio_workflow_id"`
	LaneKey          *string `json:"lane_key"`
}

// SetAutopilotFindingPolicy is PUT /api/autopilots/{id}/findings-policy. A
// field left out keeps its value.
func (h *Handler) SetAutopilotFindingPolicy(w http.ResponseWriter, r *http.Request) {
	workspaceID := h.resolveWorkspaceID(r)
	ap, ok := h.loadAutopilotInWorkspace(w, r, chi.URLParam(r, "id"), workspaceID)
	if !ok {
		return
	}
	actor, ok := h.requireAutopilotWrite(w, r, ap, workspaceID)
	if !ok {
		return
	}
	var req setFindingPolicyRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<16)).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	if req.Cap != nil && (*req.Cap < 1 || *req.Cap > service.MaxFindingCap) {
		writeError(w, http.StatusBadRequest, "cap must be between 1 and 50")
		return
	}
	if req.UrgentFrom != nil && service.SeverityRank(*req.UrgentFrom) == len(service.FindingSeverities) {
		writeError(w, http.StatusBadRequest, "urgent_from must be critical, high, medium or low")
		return
	}
	ctx := r.Context()
	fail := func(err error) {
		slog.Warn("SetAutopilotFindingPolicy failed", append(logger.RequestAttrs(r), "error", err)...)
		writeError(w, http.StatusInternalServerError, "failed to save")
	}
	tx, err := h.TxStarter.Begin(ctx)
	if err != nil {
		fail(err)
		return
	}
	defer tx.Rollback(ctx)
	qtx := h.Queries.WithTx(tx)
	locked, err := qtx.LockAutopilotForUpdate(ctx, db.LockAutopilotForUpdateParams{ID: ap.ID, WorkspaceID: ap.WorkspaceID})
	if err != nil {
		fail(err)
		return
	}
	policy := service.ParseFindingPolicy(locked.FindingPolicy)
	before := policy
	if req.Cap != nil {
		policy.Cap = *req.Cap
	}
	if req.UpdateOpen != nil {
		policy.UpdateOpen = *req.UpdateOpen
	}
	if req.UrgentFrom != nil {
		policy.UrgentFrom = *req.UrgentFrom
	}
	if req.Notify != nil {
		me := uuidToString(actor.UserID)
		policy.NotifyUserIDs = slices.DeleteFunc(slices.Clone(policy.NotifyUserIDs), func(id string) bool { return id == me })
		if *req.Notify {
			policy.NotifyUserIDs = append(policy.NotifyUserIDs, me)
		}
	}
	if req.StudioWorkflowID != nil {
		policy.StudioWorkflowID = strings.ToLower(strings.TrimSpace(*req.StudioWorkflowID))
	}
	if req.LaneKey != nil {
		policy.LaneKey = strings.TrimSpace(*req.LaneKey)
	}
	// A new studio has its own lanes: the old one does not carry over.
	if policy.StudioWorkflowID != before.StudioWorkflowID && req.LaneKey == nil {
		policy.LaneKey = ""
	}
	if policy.StudioWorkflowID != before.StudioWorkflowID || policy.LaneKey != before.LaneKey {
		place, err := service.ResolveAutomationPlace(ctx, qtx, automationPlaceInput(locked, policy))
		if err != nil {
			fail(err)
			return
		}
		// Only an automation that opens tasks from findings is held to a
		// person on the road.
		if place.Problem != "" && (place.Problem != service.PlaceNoPerson || locked.ExecutionMode == service.ExecutionModeFindings) {
			writeAutomationPlaceProblem(w, place.Problem)
			return
		}
	}
	encoded, err := json.Marshal(policy)
	if err != nil {
		fail(err)
		return
	}
	updated, err := qtx.SetAutopilotFindingPolicy(ctx, db.SetAutopilotFindingPolicyParams{ID: ap.ID, WorkspaceID: ap.WorkspaceID, FindingPolicy: encoded})
	if err != nil {
		fail(err)
		return
	}
	if err := tx.Commit(ctx); err != nil {
		fail(err)
		return
	}
	h.publish(protocol.EventAutopilotUpdated, workspaceID, "member", uuidToString(actor.UserID), map[string]any{"autopilot_id": uuidToString(ap.ID)})
	writeJSON(w, http.StatusOK, map[string]any{"policy": findingPolicyFor(updated, uuidToString(actor.UserID))})
}

// ── Model ───────────────────────────────────────────────────────────────────

// automationModel is the setting of the automation's own runs, or nil.
func automationModel(ap db.Autopilot) *modelsetting.Setting {
	var set modelsetting.Setting
	if len(ap.ModelSetting) == 0 || json.Unmarshal(ap.ModelSetting, &set) != nil || set.IsZero() {
		return nil
	}
	return &set
}

// SetAutopilotModelSetting is PUT /api/autopilots/{id}/model-setting: the model
// of the runs the automation makes itself, or, with null, the agent's own again.
func (h *Handler) SetAutopilotModelSetting(w http.ResponseWriter, r *http.Request) {
	workspaceID := h.resolveWorkspaceID(r)
	ap, ok := h.loadAutopilotInWorkspace(w, r, chi.URLParam(r, "id"), workspaceID)
	if !ok {
		return
	}
	actor, ok := h.requireAutopilotWrite(w, r, ap, workspaceID)
	if !ok {
		return
	}
	var req struct {
		ModelSetting *modelsetting.Setting `json:"model_setting"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<14)).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	var raw []byte
	if !req.ModelSetting.IsZero() {
		set, invalid := modelsetting.Validate(*req.ModelSetting, agent.IsKnownThinkingValue)
		if invalid != nil {
			writeErrorCode(w, http.StatusBadRequest, "invalid_model_setting", invalid.Error())
			return
		}
		var err error
		if raw, err = json.Marshal(set); err != nil {
			writeError(w, http.StatusInternalServerError, "failed to set the model")
			return
		}
	}
	updated, err := h.Queries.SetAutopilotModelSetting(r.Context(), db.SetAutopilotModelSettingParams{
		ID: ap.ID, WorkspaceID: ap.WorkspaceID, ModelSetting: raw,
	})
	if err != nil {
		slog.Warn("SetAutopilotModelSetting failed", append(logger.RequestAttrs(r), "error", err)...)
		writeError(w, http.StatusInternalServerError, "failed to set the model")
		return
	}
	h.publish(protocol.EventAutopilotUpdated, workspaceID, "member", uuidToString(actor.UserID), map[string]any{"autopilot_id": uuidToString(ap.ID)})
	writeJSON(w, http.StatusOK, map[string]any{"model_setting": automationModel(updated)})
}

// ── Road ────────────────────────────────────────────────────────────────────

type roadStudioResponse struct {
	WorkflowID string `json:"workflow_id"`
	StatusKey  string `json:"status_key"`
}

type roadStepResponse struct {
	StatusKey  string  `json:"status_key"`
	HolderType string  `json:"holder_type"`
	HolderID   *string `json:"holder_id"`
	Person     bool    `json:"person"`
}

type roadResponse struct {
	ProjectID        *string              `json:"project_id"`
	Studios          []roadStudioResponse `json:"studios"`
	StudioWorkflowID string               `json:"studio_workflow_id"`
	// Proposes is set when an empty choice means one of the studios.
	Proposes               bool                 `json:"proposes"`
	WorkflowID             *string              `json:"workflow_id"`
	Lanes                  []issueworkflow.Lane `json:"lanes"`
	LaneKey                string               `json:"lane_key"`
	Steps                  []roadStepResponse   `json:"steps"`
	MergesCode             bool                 `json:"merges_code"`
	UnattendedMergeAllowed bool                 `json:"unattended_merge_allowed"`
	CanAllow               bool                 `json:"can_allow"`
	Problem                string               `json:"problem"`
}

// GetAutopilotRoad is GET /api/autopilots/{id}/road: what a task born from the
// automation goes through. studio_workflow_id and lane_key in the query try a
// choice before it is saved.
func (h *Handler) GetAutopilotRoad(w http.ResponseWriter, r *http.Request) {
	workspaceID := h.resolveWorkspaceID(r)
	ap, ok := h.loadAutopilotInWorkspace(w, r, chi.URLParam(r, "id"), workspaceID)
	if !ok {
		return
	}
	policy := service.ParseFindingPolicy(ap.FindingPolicy)
	query := r.URL.Query()
	if query.Has("studio_workflow_id") {
		if studio := query.Get("studio_workflow_id"); studio != policy.StudioWorkflowID {
			policy.StudioWorkflowID, policy.LaneKey = studio, ""
		}
	}
	if query.Has("lane_key") {
		policy.LaneKey = query.Get("lane_key")
	}
	ctx := r.Context()
	fail := func(err error) {
		slog.Warn("GetAutopilotRoad failed", append(logger.RequestAttrs(r), "error", err)...)
		writeError(w, http.StatusInternalServerError, "failed to read where the tasks go")
	}
	in := automationPlaceInput(ap, policy)
	if ap.AssigneeType == "squad" {
		if squad, err := h.Queries.GetSquadInWorkspace(ctx, db.GetSquadInWorkspaceParams{ID: ap.AssigneeID, WorkspaceID: ap.WorkspaceID}); err == nil {
			in.AssigneeID = squad.ID
		}
	}
	place, err := service.ResolveAutomationPlace(ctx, h.Queries, in)
	if err != nil {
		fail(err)
		return
	}
	// The lanes to choose from stay listed when the chosen one is gone.
	if place.Problem == service.PlaceLaneGone || place.Problem == service.PlaceStudioGone {
		problem := place.Problem
		if problem == service.PlaceStudioGone {
			in.StudioWorkflowID = ""
		}
		in.LaneKey = ""
		if place, err = service.ResolveAutomationPlace(ctx, h.Queries, in); err != nil {
			fail(err)
			return
		}
		place.Problem = problem
	}
	resp := roadResponse{
		Studios: []roadStudioResponse{}, Lanes: []issueworkflow.Lane{}, Steps: []roadStepResponse{},
		StudioWorkflowID: policy.StudioWorkflowID, MergesCode: place.MergesCode, Problem: place.Problem,
		UnattendedMergeAllowed: place.Project.UnattendedMergeAllowed,
	}
	// What the app proposes reads as the choice it is; a studio that is gone keeps its name.
	if place.StudioID.Valid && place.Problem != service.PlaceStudioGone {
		resp.StudioWorkflowID = uuidToString(place.StudioID)
	}
	if place.Project.ID.Valid {
		resp.ProjectID = uuidToPtr(place.Project.ID)
		studios, err := service.ProjectStudios(ctx, h.Queries, place.Project)
		if err != nil {
			fail(err)
			return
		}
		for _, s := range studios {
			resp.Proposes = resp.Proposes || in.Propose && s.ChangesCode
			resp.Studios = append(resp.Studios, roadStudioResponse{WorkflowID: s.WorkflowID, StatusKey: s.StatusKey})
		}
		if member, err := h.getWorkspaceMember(ctx, h.autopilotActingUserID(r, workspaceID), workspaceID); err == nil {
			resp.CanAllow = h.canManageProjectWorkflow(r, member, place.Project)
		}
	}
	if def := place.Definition; def != nil {
		if def.ID.Valid {
			resp.WorkflowID = uuidToPtr(def.ID)
		}
		resp.Lanes = append(resp.Lanes, def.Lanes...)
		if lane, ok := def.LaneOf(place.LaneKey); ok {
			resp.LaneKey = lane.Key
		}
	}
	for _, s := range place.Road {
		resp.Steps = append(resp.Steps, roadStepResponse{
			StatusKey: s.StatusKey, HolderType: s.HolderType, HolderID: uuidToPtr(s.HolderID), Person: s.Person,
		})
	}
	writeJSON(w, http.StatusOK, resp)
}

// SetProjectUnattendedMerge is PUT /api/projects/{id}/unattended-merge: the
// project allows, or no longer allows, automations whose tasks merge code with
// no person on their road. Only a person says so.
func (h *Handler) SetProjectUnattendedMerge(w http.ResponseWriter, r *http.Request) {
	loaded, member, workspaceID, ok := h.loadProjectForWorkflowWrite(w, r)
	if !ok {
		return
	}
	if actorType, _ := h.resolveActor(r, requestUserID(r), workspaceID); actorType != "member" {
		writeError(w, http.StatusForbidden, "only a person can allow this")
		return
	}
	var req struct {
		Allowed *bool `json:"allowed"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.Allowed == nil {
		writeError(w, http.StatusBadRequest, "allowed is required")
		return
	}
	updated, err := h.Queries.SetProjectUnattendedMerge(r.Context(), db.SetProjectUnattendedMergeParams{
		ID: loaded.ID, WorkspaceID: loaded.WorkspaceID, Allowed: *req.Allowed,
	})
	if err != nil {
		slog.Warn("SetProjectUnattendedMerge failed", append(logger.RequestAttrs(r), "error", err)...)
		writeError(w, http.StatusInternalServerError, "failed to save")
		return
	}
	h.publishProjectWorkflowUpdate(r, workspaceID, member, updated)
	writeJSON(w, http.StatusOK, map[string]any{"allowed": updated.UnattendedMergeAllowed})
}

// ── Runs ────────────────────────────────────────────────────────────────────

type watchTaskResponse struct {
	IssueID    string `json:"issue_id"`
	Identifier string `json:"identifier"`
	Title      string `json:"title"`
	Status     string `json:"status"`
	// Outcome is what the run did with it: opened, added or escalated.
	Outcome  string `json:"outcome"`
	Severity string `json:"severity"`
}

type findingsSummary struct {
	Reported int                  `json:"reported"`
	Opened   int                  `json:"opened"`
	Added    int                  `json:"added"`
	Over     []findingsSummaryRow `json:"over_cap"`
	// Problem is why a task could not take the road chosen.
	Problem string `json:"problem,omitempty"`
}

type findingsSummaryRow struct {
	Key      string `json:"key"`
	Title    string `json:"title"`
	Severity string `json:"severity"`
}

type watchRunResponse struct {
	ID            string              `json:"id"`
	Status        string              `json:"status"`
	Source        string              `json:"source"`
	TriggeredAt   string              `json:"triggered_at"`
	CompletedAt   *string             `json:"completed_at"`
	FailureReason *string             `json:"failure_reason"`
	ReasonCode    *string             `json:"reason_code"`
	Draft         bool                `json:"draft"`
	Headline      string              `json:"headline"`
	Findings      *findingsSummary    `json:"findings"`
	Tasks         []watchTaskResponse `json:"tasks"`
}

// runHeadline is the first line the run's agent ended with.
func runHeadline(run db.AutopilotRun) string {
	var result struct {
		Output string `json:"output"`
	}
	if len(run.Result) == 0 || json.Unmarshal(run.Result, &result) != nil {
		return ""
	}
	return firstLineOf(strings.TrimLeft(result.Output, "# "), 200)
}

// watchRuns reads the runs of one automation with their tasks. Tasks in
// projects the caller cannot see are left out.
func (h *Handler) watchRuns(ctx context.Context, ap db.Autopilot, runs []db.AutopilotRun, hidden projectaccess.Hidden) ([]watchRunResponse, error) {
	ids := make([]pgtype.UUID, len(runs))
	for i, run := range runs {
		ids[i] = run.ID
	}
	findings, err := h.Queries.ListAutopilotFindingsForRuns(ctx, db.ListAutopilotFindingsForRunsParams{AutopilotID: ap.ID, RunIds: ids})
	if err != nil {
		return nil, err
	}
	prefix := h.getIssuePrefix(ctx, ap.WorkspaceID)
	issues := map[pgtype.UUID]*db.Issue{}
	task := func(id pgtype.UUID, outcome, severity string) (watchTaskResponse, bool, error) {
		issue, seen := issues[id]
		if !seen {
			row, err := h.Queries.GetIssueInWorkspace(ctx, db.GetIssueInWorkspaceParams{ID: id, WorkspaceID: ap.WorkspaceID})
			if errors.Is(err, pgx.ErrNoRows) {
				issues[id] = nil
				return watchTaskResponse{}, false, nil
			}
			if err != nil {
				return watchTaskResponse{}, false, err
			}
			issue = &row
			issues[id] = issue
		}
		if issue == nil || !hidden.CanSeeProject(issue.ProjectID) {
			return watchTaskResponse{}, false, nil
		}
		return watchTaskResponse{
			IssueID: uuidToString(issue.ID), Identifier: issueIdentifier(prefix, issue.Number),
			Title: issue.Title, Status: issue.Status, Outcome: outcome, Severity: severity,
		}, true, nil
	}
	out := make([]watchRunResponse, len(runs))
	for i, run := range runs {
		row := watchRunResponse{
			ID: uuidToString(run.ID), Status: run.Status, Source: run.Source,
			TriggeredAt: timestampToString(run.TriggeredAt), CompletedAt: timestampToPtr(run.CompletedAt),
			FailureReason: textToPtr(run.FailureReason), ReasonCode: textToPtr(run.ReasonCode),
			Draft: service.DraftOf(run) != nil, Headline: runHeadline(run), Tasks: []watchTaskResponse{},
		}
		if len(run.FindingsSummary) > 0 {
			var summary findingsSummary
			if err := json.Unmarshal(run.FindingsSummary, &summary); err == nil {
				row.Findings = &summary
			}
		}
		if run.IssueID.Valid {
			t, ok, err := task(run.IssueID, "opened", "")
			if err != nil {
				return nil, err
			}
			if ok {
				row.Tasks = append(row.Tasks, t)
			}
		}
		for _, f := range findings {
			if f.RunID != run.ID || !f.IssueID.Valid {
				continue
			}
			t, ok, err := task(f.IssueID, f.Outcome.String, f.Severity)
			if err != nil {
				return nil, err
			}
			if ok {
				row.Tasks = append(row.Tasks, t)
			}
		}
		// A title reported on a task the caller cannot see stays unsaid.
		if row.Findings != nil && !hidden.Empty() && slices.ContainsFunc(findings, func(f db.AutopilotFinding) bool {
			return f.RunID == run.ID && !hidden.CanSeeProject(f.ProjectID)
		}) {
			row.Findings.Over = nil
		}
		out[i] = row
	}
	return out, nil
}

const watchRunLimit = 20

// GetAutopilotWatch is GET /api/autopilots/{id}/watch: the choices of one
// automation and its last runs with their tasks.
func (h *Handler) GetAutopilotWatch(w http.ResponseWriter, r *http.Request) {
	workspaceID := h.resolveWorkspaceID(r)
	ap, ok := h.loadAutopilotInWorkspace(w, r, chi.URLParam(r, "id"), workspaceID)
	if !ok {
		return
	}
	hidden, ok := h.requestHiddenProjects(w, r, workspaceID)
	if !ok {
		return
	}
	ctx := r.Context()
	fail := func(err error) {
		slog.Warn("GetAutopilotWatch failed", append(logger.RequestAttrs(r), "error", err)...)
		writeError(w, http.StatusInternalServerError, "failed to read the automation")
	}
	runs, err := h.Queries.ListRecentAutopilotRuns(ctx, db.ListRecentAutopilotRunsParams{AutopilotID: ap.ID, Limit: watchRunLimit})
	if err != nil {
		fail(err)
		return
	}
	out, err := h.watchRuns(ctx, ap, runs, hidden)
	if err != nil {
		fail(err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"policy": findingPolicyFor(ap, h.autopilotActingUserID(r, workspaceID)),
		"runs":   out,
		// Always there, null when unset: a client reads the key as support.
		"model_setting": automationModel(ap),
	})
}

// ListAutopilotWatch is GET /api/autopilots/watch: the last run of each
// automation, for the list.
func (h *Handler) ListAutopilotWatch(w http.ResponseWriter, r *http.Request) {
	workspaceID := h.resolveWorkspaceID(r)
	wsUUID, ok := parseUUIDOrBadRequest(w, workspaceID, "workspace id")
	if !ok {
		return
	}
	hidden, ok := h.requestHiddenProjects(w, r, workspaceID)
	if !ok {
		return
	}
	ctx := r.Context()
	fail := func(err error) {
		slog.Warn("ListAutopilotWatch failed", append(logger.RequestAttrs(r), "error", err)...)
		writeError(w, http.StatusInternalServerError, "failed to read the automations")
	}
	autopilots, err := h.Queries.ListAutopilots(ctx, db.ListAutopilotsParams{WorkspaceID: wsUUID})
	if err != nil {
		fail(err)
		return
	}
	latest, err := h.Queries.ListLatestAutopilotRuns(ctx, wsUUID)
	if err != nil {
		fail(err)
		return
	}
	byAutopilot := map[pgtype.UUID]db.AutopilotRun{}
	for _, row := range latest {
		byAutopilot[row.AutopilotRun.AutopilotID] = row.AutopilotRun
	}
	triggers, err := h.Queries.ListEnabledAppEventTriggers(ctx, wsUUID)
	if err != nil {
		fail(err)
		return
	}
	events := map[pgtype.UUID][]service.AppEvent{}
	for _, t := range triggers {
		events[t.AutopilotID] = append(events[t.AutopilotID], service.ParseAppEvent(t.AppEvent))
	}
	type item struct {
		AutopilotID string             `json:"autopilot_id"`
		LastRun     *watchRunResponse  `json:"last_run"`
		Events      []service.AppEvent `json:"events,omitempty"`
	}
	items := []item{}
	for _, row := range autopilots {
		ap := row.Autopilot
		if !hidden.CanSeeProject(ap.ProjectID) {
			continue
		}
		entry := item{AutopilotID: uuidToString(ap.ID), Events: events[ap.ID]}
		if run, ok := byAutopilot[ap.ID]; ok {
			out, err := h.watchRuns(ctx, ap, []db.AutopilotRun{run}, hidden)
			if err != nil {
				fail(err)
				return
			}
			entry.LastRun = &out[0]
		}
		items = append(items, entry)
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

// ── Draft ───────────────────────────────────────────────────────────────────

const maxDraftWordsRunes = 4000

type createAutopilotDraftRequest struct {
	Words        string  `json:"words"`
	AssigneeType string  `json:"assignee_type"`
	AssigneeID   string  `json:"assignee_id"`
	ProjectID    *string `json:"project_id"`
	Timezone     string  `json:"timezone"`
}

// CreateAutopilotDraft is POST /api/autopilots/drafts: an automation described
// in words. It is created switched off and the chosen agent prepares it; a
// person accepts it by switching it on.
func (h *Handler) CreateAutopilotDraft(w http.ResponseWriter, r *http.Request) {
	workspaceID := h.resolveWorkspaceID(r)
	wsUUID, ok := parseUUIDOrBadRequest(w, workspaceID, "workspace id")
	if !ok {
		return
	}
	var req createAutopilotDraftRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<16)).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	words := strings.TrimSpace(sanitizeNullBytes(req.Words))
	if words == "" || len([]rune(words)) > maxDraftWordsRunes {
		writeError(w, http.StatusBadRequest, "words must be 1-4000 characters")
		return
	}
	if req.Timezone != "" {
		if err := service.ValidateTimezone(req.Timezone); err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
	}
	actor, ok := h.requireAutopilotActingMember(w, r, workspaceID, autopilotCreateRefusal)
	if !ok {
		return
	}
	assigneeType := req.AssigneeType
	if assigneeType == "" {
		assigneeType = "agent"
	}
	if !isValidAutopilotAssigneeType(assigneeType) {
		writeError(w, http.StatusBadRequest, "assignee_type must be agent or squad")
		return
	}
	assigneeID, ok := parseUUIDOrBadRequest(w, req.AssigneeID, "assignee_id")
	if !ok {
		return
	}
	projectID, ok := h.parseAutopilotProjectID(w, r, req.ProjectID, wsUUID)
	if !ok {
		return
	}
	ctx := r.Context()
	fail := func(err error) {
		slog.Warn("CreateAutopilotDraft failed", append(logger.RequestAttrs(r), "error", err)...)
		writeError(w, http.StatusInternalServerError, "failed to prepare the draft")
	}
	tx, err := h.TxStarter.Begin(ctx)
	if err != nil {
		fail(err)
		return
	}
	defer tx.Rollback(ctx)
	qtx := h.Queries.WithTx(tx)
	if !lockAutopilotProject(w, r, qtx, projectID, wsUUID) {
		return
	}
	if !h.validateAutopilotAssigneeForSave(w, r, qtx, assigneeType, assigneeID, wsUUID, true) {
		return
	}
	ap, err := qtx.CreateAutopilot(ctx, db.CreateAutopilotParams{
		WorkspaceID: wsUUID, Title: service.DraftTitle(words), Description: pgtype.Text{String: words, Valid: true},
		AssigneeType: assigneeType, AssigneeID: assigneeID, Status: "paused",
		ExecutionMode: service.ExecutionModeFindings, ProjectID: projectID,
		CreatedByType: "member", CreatedByID: actor.UserID,
	})
	if err != nil {
		fail(err)
		return
	}
	if ap, err = qtx.MarkAutopilotDraft(ctx, db.MarkAutopilotDraftParams{ID: ap.ID, WorkspaceID: wsUUID}); err != nil {
		fail(err)
		return
	}
	if err := h.recordAutopilotRuleVersion(ctx, qtx, ap, "member", actor.UserID); err != nil {
		fail(err)
		return
	}
	if err := tx.Commit(ctx); err != nil {
		fail(err)
		return
	}
	h.publish(protocol.EventAutopilotCreated, workspaceID, "member", uuidToString(actor.UserID), map[string]any{"autopilot": autopilotToResponse(ap, nil)})

	payload, err := json.Marshal(map[string]any{"draft": service.DraftRequest{Words: words, Timezone: req.Timezone}})
	if err != nil {
		fail(err)
		return
	}
	resp := map[string]any{"autopilot": autopilotToResponse(ap, nil)}
	// The draft stands even when its agent cannot start: the person can finish
	// it by hand.
	run, _, err := h.AutopilotService.DispatchAutopilotManual(ctx, ap, pgtype.UUID{}, payload, actor.UserID)
	if err != nil {
		slog.Warn("CreateAutopilotDraft: the agent did not start", append(logger.RequestAttrs(r), "error", err)...)
	} else if run != nil {
		resp["run"] = runToResponse(*run)
	}
	writeJSON(w, http.StatusCreated, resp)
}
