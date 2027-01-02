package handler

// Which model a run works with (migration 1113). A setting is made on a task, on
// a step in one lane or on a step (issue_workflow.factory); the closest wins as
// a whole (package modelsetting). It is resolved when the run is claimed and
// copied onto it (context->'run_model'), so a later change never touches a run
// in flight. The daemon tries its rows with the code that already moves a run to
// a backup model, and reports which one worked.

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/multica-ai/multica/server/internal/inbox"
	"github.com/multica-ai/multica/server/internal/issuestatus"
	"github.com/multica-ai/multica/server/internal/issueworkflow"
	"github.com/multica-ai/multica/server/internal/logger"
	"github.com/multica-ai/multica/server/internal/modelsetting"
	"github.com/multica-ai/multica/server/internal/service"
	"github.com/multica-ai/multica/server/internal/util"
	"github.com/multica-ai/multica/server/pkg/agent"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
	"github.com/multica-ai/multica/server/pkg/dbid"
	"github.com/multica-ai/multica/server/pkg/protocol"
)

// HoldReasonNoModel is the hold of a task none of whose models could run, when
// its setting asks a person or there is no plan to wait for.
const HoldReasonNoModel = "no_model"

const (
	// runModelOldDaemon marks a run whose machine cannot take a chosen model.
	runModelOldDaemon = "old_daemon"
	// Whether a check runs on another model than the one that wrote the code.
	checkOtherModel = "other"
	checkSameModel  = "same"

	maxRunModelReportBytes = 1 << 14
)

// TaskRunModel is what a run says about its model.
type TaskRunModel struct {
	// Source is the level the setting came from.
	Source string `json:"source,omitempty"`
	// Chosen is the first model the run was to try.
	Chosen *protocol.ModelRow `json:"chosen,omitempty"`
	// Ran is the model that worked.
	Ran      *protocol.ModelRow     `json:"ran,omitempty"`
	Switches []protocol.ModelSwitch `json:"switches,omitempty"`
	// Check is "other" or "same" on a run that checks another model's code.
	Check string `json:"check,omitempty"`
	// Ignored says why the setting was not applied.
	Ignored string `json:"ignored,omitempty"`
	// WaitUntil is when a queued run waiting for its plan starts.
	WaitUntil string `json:"wait_until,omitempty"`
}

// storedRunModel is context->'run_model'.
type storedRunModel struct {
	Source      string              `json:"source"`
	Rows        []protocol.ModelRow `json:"rows"`
	OnExhausted string              `json:"on_exhausted,omitempty"`
	Check       string              `json:"check,omitempty"`
	Writer      *protocol.ModelRow  `json:"writer,omitempty"`
	Ignored     string              `json:"ignored,omitempty"`

	// Reported by the daemon; cleared when the run is claimed again.
	Ran       *protocol.ModelRow        `json:"ran,omitempty"`
	Switches  []protocol.ModelSwitch    `json:"switches,omitempty"`
	Exhausted *protocol.ModelsExhausted `json:"exhausted,omitempty"`
}

type taskModelContext struct {
	// ModelSetting is a setting the run was created with, such as an
	// automation's own.
	ModelSetting *modelsetting.Setting `json:"model_setting"`
	RunModel     *storedRunModel       `json:"run_model"`
}

func readTaskModel(raw []byte) taskModelContext {
	var out taskModelContext
	if len(raw) > 0 {
		_ = json.Unmarshal(raw, &out)
	}
	return out
}

// taskRunModel is a run's model as its responses carry it.
func taskRunModel(t db.AgentTaskQueue) *TaskRunModel {
	stored := readTaskModel(t.Context).RunModel
	waiting := t.Status == "queued" && t.FireAt.Valid && t.FireAt.Time.After(time.Now()) &&
		service.TaskModelWaits(t.Context) > 0
	if stored == nil && !waiting {
		return nil
	}
	out := &TaskRunModel{}
	if stored != nil {
		out.Source, out.Check, out.Ignored = stored.Source, stored.Check, stored.Ignored
		if len(stored.Rows) > 0 {
			out.Chosen = &stored.Rows[0]
		}
		// A queued run has not run: a retry still carries its parent's report.
		if t.Status != "queued" {
			out.Ran, out.Switches = stored.Ran, stored.Switches
		}
	}
	if waiting {
		out.WaitUntil = t.FireAt.Time.UTC().Format(time.RFC3339)
	}
	return out
}

// holdsStep reports a run made for whoever has the task at its step: the
// assignee, or the step's own agent or squad. Another agent asked in a comment
// keeps its own model.
func holdsStep(task db.AgentTaskQueue, issue db.Issue, step issueworkflow.Step) bool {
	agentID := uuidToString(task.AgentID)
	squadID := uuidToString(task.SquadID)
	is := func(kind, id string) bool {
		return id != "" && (kind == "agent" && id == agentID || kind == "squad" && id == squadID)
	}
	return is(issue.AssigneeType.String, uuidToString(issue.AssigneeID)) || is(step.Handler.Type, step.Handler.ID)
}

// machineTools are the providers the agent's machine runs.
func (h *Handler) machineTools(ctx context.Context, runtime db.AgentRuntime) (map[string]bool, error) {
	tools := map[string]bool{runtime.Provider: true}
	if !runtime.DaemonID.Valid || runtime.DaemonID.String == "" {
		return tools, nil
	}
	all, err := h.Queries.ListAgentRuntimes(ctx, runtime.WorkspaceID)
	if err != nil {
		return nil, err
	}
	for _, other := range all {
		if other.DaemonID.String == runtime.DaemonID.String && !other.ProfileID.Valid {
			tools[other.Provider] = true
		}
	}
	return tools, nil
}

// codeWriter is what the task's last run that changed files really ran on.
func (h *Handler) codeWriter(ctx context.Context, issue db.Issue, task db.AgentTaskQueue) (protocol.ModelRow, bool, error) {
	row, err := h.Queries.GetIssueCodeWriter(ctx, db.GetIssueCodeWriterParams{
		WorkspaceID: issue.WorkspaceID, IssueID: issue.ID, TaskID: task.ID,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return protocol.ModelRow{}, false, nil
	}
	if err != nil {
		return protocol.ModelRow{}, false, err
	}
	var ran protocol.ModelRow
	_ = json.Unmarshal(row.Ran, &ran)
	if ran.Provider == "" {
		ran = protocol.ModelRow{Provider: row.Provider, Model: row.Model}
	} else if ran.Model == "" && ran.Provider == row.Provider {
		ran.Model = row.Model
	}
	return ran, ran.Provider != "", nil
}

// resolveRunModel is what a run is to try, or nil when nothing was set: the run
// then takes the agent's own model as it always has.
func (h *Handler) resolveRunModel(ctx context.Context, task db.AgentTaskQueue, owner db.Agent, runtime db.AgentRuntime) (*storedRunModel, error) {
	levels := modelsetting.Levels{Run: readTaskModel(task.Context).ModelSetting}
	var issue db.Issue
	verify := false
	if task.IssueID.Valid {
		var err error
		if issue, err = h.Queries.GetIssue(ctx, task.IssueID); err != nil {
			return nil, err
		}
		status := issue.Status
		if task.WorkflowStep.Valid && task.WorkflowStep.String != "" {
			status = task.WorkflowStep.String
		}
		def, _, err := h.workflowDefinition(ctx, issue)
		if err != nil {
			return nil, err
		}
		var step issueworkflow.Step
		if def != nil {
			step, _ = def.Step(status)
		}
		if holdsStep(task, issue, step) {
			if levels.Task, err = h.taskModelSetting(ctx, issue, status); err != nil {
				return nil, err
			}
			if def != nil {
				if lane, ok := def.LaneOf(issue.LaneKey.String); ok {
					if set, ok := step.LaneModels[lane.Key]; ok {
						levels.Lane = &set
					}
				}
				levels.Step = step.ModelSetting
				verify = def.VerifyOtherModel && step.CodeRole == issueworkflow.CodeChecks
			}
		}
	}
	setting, source := modelsetting.Closest(levels)
	if setting == nil && !verify {
		return nil, nil
	}
	own := protocol.ModelRow{Provider: runtime.Provider, Model: owner.Model.String, ThinkingLevel: owner.ThinkingLevel.String}
	out := &storedRunModel{Source: source, Rows: modelsetting.Rows(setting, own, agentBackupRows(owner.RuntimeConfig))}
	if setting != nil {
		out.OnExhausted = setting.OnExhausted
	}
	if !verify {
		return out, nil
	}
	writer, known, err := h.codeWriter(ctx, issue, task)
	if err != nil {
		return nil, err
	}
	if !known {
		if setting == nil {
			return nil, nil
		}
		return out, nil
	}
	tools, err := h.machineTools(ctx, runtime)
	if err != nil {
		return nil, err
	}
	rows, ok := modelsetting.CheckWithAnother(out.Rows, writer, func(p string) bool { return tools[p] })
	out.Rows, out.Writer, out.Check = rows, &writer, checkOtherModel
	if !ok {
		out.Check = checkSameModel
	}
	return out, nil
}

func agentBackupRows(runtimeConfig []byte) []protocol.ModelRow {
	var cfg struct {
		Fallbacks []protocol.ModelRow `json:"fallbacks"`
	}
	if json.Unmarshal(runtimeConfig, &cfg) != nil {
		return nil
	}
	rows := cfg.Fallbacks[:0]
	for _, r := range cfg.Fallbacks {
		if strings.TrimSpace(r.Provider) != "" && len(rows) < modelsetting.MaxFallbacks {
			rows = append(rows, r)
		}
	}
	return rows
}

func modelLabel(r protocol.ModelRow) string {
	if r.Model == "" {
		return r.Provider
	}
	return r.Provider + " (" + r.Model + ")"
}

// applyRunModel resolves the models of a claimed run, copies them onto it and
// hands them to a daemon that can use them.
func (h *Handler) applyRunModel(r *http.Request, task db.AgentTaskQueue, owner db.Agent, runtime db.AgentRuntime, resp *AgentTaskResponse) {
	// A discussion has a model of its own (chat_model.go).
	if task.ChatSessionID.Valid || resp.Agent == nil {
		return
	}
	ctx := r.Context()
	stored := readTaskModel(task.Context).RunModel
	if stored == nil || len(stored.Rows) == 0 {
		var err error
		if stored, err = h.resolveRunModel(ctx, task, owner, runtime); err != nil {
			slog.Warn("daemon claim: resolve the run's model failed; using the agent's",
				"task_id", uuidToString(task.ID), "error", err)
			return
		}
	}
	h.dropResumeForDefaultModel(ctx, task, runtime, resp)
	if stored == nil {
		return
	}
	copied := *stored
	copied.Ran, copied.Switches, copied.Exhausted, copied.Ignored = nil, nil, nil, ""
	capable := requestHasClientCapability(r, protocol.DaemonCapabilityRunModelV1)
	if !capable {
		copied.Ignored = runModelOldDaemon
	}
	raw, err := json.Marshal(copied)
	if err == nil {
		err = h.Queries.SetTaskRunModel(ctx, db.SetTaskRunModelParams{ID: task.ID, RunModel: raw})
	}
	if err != nil {
		slog.Warn("daemon claim: copy the run's model failed", "task_id", uuidToString(task.ID), "error", err)
		return
	}
	resp.RunModel = &TaskRunModel{Source: copied.Source, Check: copied.Check, Ignored: copied.Ignored, Chosen: &copied.Rows[0]}
	if !capable {
		return
	}
	run := &protocol.RunModel{Rows: copied.Rows}
	if copied.Writer != nil {
		switch copied.Check {
		case checkOtherModel:
			run.Notice = fmt.Sprintf("Multica: this check runs on another model than the one that wrote the code, %s.", modelLabel(*copied.Writer))
		case checkSameModel:
			run.Notice = fmt.Sprintf("Multica: no model here differs from the one that wrote the code, %s. This check runs as set.", modelLabel(*copied.Writer))
		}
	}
	resp.Agent.RunModel = run
}

// dropResumeForDefaultModel starts a fresh provider session when resuming would
// keep a model chosen for an earlier run: an empty model or effort leaves the
// one the session already has.
func (h *Handler) dropResumeForDefaultModel(ctx context.Context, task db.AgentTaskQueue, runtime db.AgentRuntime, resp *AgentTaskResponse) {
	if resp.PriorSessionID == "" || !task.IssueID.Valid || (resp.Agent.Model != "" && resp.Agent.ThinkingLevel != "") {
		return
	}
	raw, err := h.Queries.GetSessionRunModel(ctx, db.GetSessionRunModelParams{
		AgentID: task.AgentID, IssueID: task.IssueID, SessionID: resp.PriorSessionID, TaskID: task.ID,
	})
	if err != nil {
		if !errors.Is(err, pgx.ErrNoRows) {
			slog.Warn("daemon claim: read the previous run's model failed", "task_id", uuidToString(task.ID), "error", err)
		}
		return
	}
	var previous protocol.ModelRow
	if json.Unmarshal(raw, &previous) != nil || previous.Provider != runtime.Provider {
		return
	}
	stored := readTaskModel(task.Context).RunModel
	model, level := resp.Agent.Model, resp.Agent.ThinkingLevel
	if stored != nil && len(stored.Rows) > 0 {
		model, level = stored.Rows[0].Model, stored.Rows[0].ThinkingLevel
	}
	if (previous.Model != "" && model == "") || (previous.ThinkingLevel != "" && level == "") {
		resp.PriorSessionID = ""
		resp.PriorSessionResumeUnavailable = true
	}
}

// ReportTaskRunModel is POST /api/daemon/tasks/{taskId}/run-model.
func (h *Handler) ReportTaskRunModel(w http.ResponseWriter, r *http.Request) {
	taskID := chi.URLParam(r, "taskId")
	task, _, ok := h.requireDaemonTaskAccessWithWorkspace(w, r, taskID)
	if !ok {
		return
	}
	var req protocol.RunModelReport
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxRunModelReportBytes)).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	if len(req.Switches) > 2*modelsetting.MaxFallbacks+2 {
		writeError(w, http.StatusBadRequest, "too many models")
		return
	}
	// A late report of a finished run changes nothing.
	if task.Status != "dispatched" && task.Status != "running" && task.Status != "waiting_local_directory" {
		writeJSON(w, http.StatusOK, protocol.RunModelReply{})
		return
	}
	raw, err := json.Marshal(req)
	var decoded any
	if err == nil {
		err = json.Unmarshal(raw, &decoded)
	}
	var patch []byte
	if err == nil {
		patch, err = json.Marshal(util.SanitizeJSONForPostgres(decoded))
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to record the model")
		return
	}
	ctx := r.Context()
	updated, err := h.Queries.PatchTaskRunModel(ctx, db.PatchTaskRunModelParams{ID: task.ID, Patch: patch})
	if err != nil {
		slog.Warn("record run model failed", append(logger.RequestAttrs(r), "task_id", taskID, "error", err)...)
		writeError(w, http.StatusInternalServerError, "failed to record the model")
		return
	}
	reply := protocol.RunModelReply{}
	if req.Exhausted != nil && req.Exhausted.NothingRan && updated.Status == "dispatched" {
		held, err := h.TaskService.HoldForPlan(ctx, updated, req.Exhausted.Until)
		if err != nil {
			slog.Warn("hold the run for its plan failed", "task_id", taskID, "error", err)
			writeError(w, http.StatusInternalServerError, "failed to hold the run")
			return
		}
		reply.Held = held
	}
	writeJSON(w, http.StatusOK, reply)
}

// holdForModel asks a person when a failed run found no model to finish it and
// neither waiting nor the agent's own models will: the task waits at its step,
// as it does after too many returns.
func (h *Handler) holdForModel(ctx context.Context, task db.AgentTaskQueue) {
	stored := readTaskModel(task.Context).RunModel
	if stored == nil || stored.Exhausted == nil || !task.IssueID.Valid {
		return
	}
	switch stored.OnExhausted {
	case modelsetting.AskPerson:
	case modelsetting.WaitForPlan:
		// A plan with a known return is waited for, not asked about.
		if _, waits := modelsetting.WaitUntil(stored.Exhausted.Until, service.TaskModelWaits(task.Context), time.Now()); waits {
			return
		}
	default:
		return
	}
	issue, err := h.Queries.GetIssue(ctx, task.IssueID)
	if err != nil {
		slog.Warn("model hold: load task failed", "issue_id", uuidToString(task.IssueID), "error", err)
		return
	}
	category, err := issuestatus.CategoryWithError(ctx, h.Queries, issue.WorkspaceID, issue.Status)
	if err != nil || category == issuestatus.CategoryDone || category == issuestatus.CategoryClosed {
		return
	}
	state, err := h.Queries.GetIssueWorkflowState(ctx, db.GetIssueWorkflowStateParams{IssueID: issue.ID, WorkspaceID: issue.WorkspaceID})
	if err == nil && state.HoldReason != "" {
		return // Already waiting for a person.
	}
	_, project, err := h.workflowDefinition(ctx, issue)
	if err != nil {
		slog.Warn("model hold: load workflow failed", "issue_id", uuidToString(issue.ID), "error", err)
	}
	person := h.workflowPerson(ctx, issue, project)
	if err := h.Queries.HoldIssueWorkflow(ctx, db.HoldIssueWorkflowParams{
		IssueID: issue.ID, WorkspaceID: issue.WorkspaceID, Reason: HoldReasonNoModel,
		StatusKey: issue.Status, PersonID: person,
	}); err != nil {
		slog.Warn("model hold: store failed", "issue_id", uuidToString(issue.ID), "error", err)
		return
	}
	h.publishIssueSnapshots(ctx, []db.Issue{issue}, "system", "")
	if !person.Valid {
		return
	}
	details, err := json.Marshal(map[string]any{"reason": HoldReasonNoModel, "step": issue.Status})
	if err != nil {
		return
	}
	if _, _, err := inbox.Deliver(ctx, h.Queries, h.Bus, inbox.Notification{
		Params: db.CreateInboxItemParams{
			ID: dbid.NewV7(), WorkspaceID: issue.WorkspaceID, RecipientType: "member", RecipientID: person,
			Type: service.StepStalledInboxType, Severity: "action_required", IssueID: issue.ID, Title: issue.Title,
			ActorType: pgtype.Text{String: "system", Valid: true}, Details: details,
		},
		IssueStatus: &issue.Status,
	}); err != nil {
		slog.Warn("model hold: notify failed", "issue_id", uuidToString(issue.ID), "error", err)
	}
}

// releaseModelWaits lets waiting runs be claimed again after a choice changed.
// A zero issueID releases the workspace's.
func (h *Handler) releaseModelWaits(ctx context.Context, workspaceID, issueID pgtype.UUID) {
	released, err := h.Queries.ReleaseModelWaits(ctx, db.ReleaseModelWaitsParams{WorkspaceID: workspaceID, IssueID: issueID})
	if err != nil {
		slog.Warn("release waiting runs failed", "workspace_id", uuidToString(workspaceID), "error", err)
		return
	}
	h.TaskService.NotifyModelWaitsReleased(ctx, released)
}

func (h *Handler) taskModelSettings(ctx context.Context, issue db.Issue) (map[string]modelsetting.Setting, error) {
	state, err := h.Queries.GetIssueWorkflowState(ctx, db.GetIssueWorkflowStateParams{IssueID: issue.ID, WorkspaceID: issue.WorkspaceID})
	if errors.Is(err, pgx.ErrNoRows) {
		return map[string]modelsetting.Setting{}, nil
	}
	if err != nil {
		return nil, err
	}
	out := map[string]modelsetting.Setting{}
	if len(state.ModelSettings) > 0 {
		if err := json.Unmarshal(state.ModelSettings, &out); err != nil {
			slog.Warn("unreadable task model settings", "issue_id", uuidToString(issue.ID), "error", err)
			return map[string]modelsetting.Setting{}, nil
		}
	}
	return out, nil
}

func (h *Handler) taskModelSetting(ctx context.Context, issue db.Issue, status string) (*modelsetting.Setting, error) {
	all, err := h.taskModelSettings(ctx, issue)
	if err != nil {
		return nil, err
	}
	if set, ok := all[status]; ok {
		return &set, nil
	}
	return nil, nil
}

type issueModelSettingsResponse struct {
	IssueID string `json:"issue_id"`
	// StatusKey is the task's current step, which a write applies to.
	StatusKey string `json:"status_key"`
	// Settings are the task's own, by the status each was chosen on.
	Settings map[string]modelsetting.Setting `json:"settings"`
}

func (h *Handler) writeIssueModelSettings(w http.ResponseWriter, r *http.Request, issue db.Issue) {
	settings, err := h.taskModelSettings(r.Context(), issue)
	if err != nil {
		slog.Warn("read task model settings failed", append(logger.RequestAttrs(r), "error", err)...)
		writeError(w, http.StatusInternalServerError, "failed to read the model")
		return
	}
	writeJSON(w, http.StatusOK, issueModelSettingsResponse{IssueID: uuidToString(issue.ID), StatusKey: issue.Status, Settings: settings})
}

// GetIssueModelSetting is GET /api/issues/{id}/model-setting.
func (h *Handler) GetIssueModelSetting(w http.ResponseWriter, r *http.Request) {
	issue, ok := h.loadIssueForUser(w, r, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	h.writeIssueModelSettings(w, r, issue)
}

// SetIssueModelSetting is PUT /api/issues/{id}/model-setting: the model of the
// task on the step it is on, or, with null, what the step says again. Whoever
// may change the task may choose.
func (h *Handler) SetIssueModelSetting(w http.ResponseWriter, r *http.Request) {
	issue, ok := h.loadIssueForUser(w, r, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	userID, ok := requireUserID(w, r)
	if !ok {
		return
	}
	var req struct {
		ModelSetting *modelsetting.Setting `json:"model_setting"`
		// StatusKey is the step the caller chose for; a task that moved on
		// since is refused rather than written on another step.
		StatusKey string `json:"status_key"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<14)).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	if req.StatusKey != "" && req.StatusKey != issue.Status {
		writeErrorCode(w, http.StatusConflict, "issue_moved", "this task moved to another step")
		return
	}
	ctx := r.Context()
	var err error
	if req.ModelSetting.IsZero() {
		err = h.Queries.ClearIssueModelSetting(ctx, db.ClearIssueModelSettingParams{
			IssueID: issue.ID, WorkspaceID: issue.WorkspaceID, StatusKey: issue.Status,
		})
	} else {
		set, invalid := modelsetting.Validate(*req.ModelSetting, agent.IsKnownThinkingValue)
		if invalid != nil {
			writeErrorCode(w, http.StatusBadRequest, "invalid_model_setting", invalid.Error())
			return
		}
		var raw []byte
		if raw, err = json.Marshal(set); err == nil {
			err = h.Queries.SetIssueModelSetting(ctx, db.SetIssueModelSettingParams{
				IssueID: issue.ID, WorkspaceID: issue.WorkspaceID, StatusKey: issue.Status, Setting: raw,
			})
		}
	}
	if err != nil {
		slog.Warn("set task model failed", append(logger.RequestAttrs(r), "error", err)...)
		writeError(w, http.StatusInternalServerError, "failed to set the model")
		return
	}
	h.releaseModelWaits(ctx, issue.WorkspaceID, issue.ID)
	actorType, actorID := h.resolveActor(r, userID, uuidToString(issue.WorkspaceID))
	h.publishIssueSnapshots(ctx, []db.Issue{issue}, actorType, actorID)
	h.writeIssueModelSettings(w, r, issue)
}
