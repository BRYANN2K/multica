package handler

// The model of a discussion. A choice made under a discussion's message box is
// kept on the discussion (chat_session.model_override), copied onto each of its
// runs when they are queued, and handed to the daemon in place of the agent's
// model when they are claimed. The agent itself is never written here.

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/multica-ai/multica/server/internal/events"
	"github.com/multica-ai/multica/server/internal/projectaccess"
	"github.com/multica-ai/multica/server/internal/service"
	"github.com/multica-ai/multica/server/pkg/agent"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
	"github.com/multica-ai/multica/server/pkg/protocol"
)

const chatModelMaxLength = 200

// ChatModelOverride is what a discussion stores and what its session responses
// carry. RuntimeID is set only when the choice moves the discussion to a runtime
// other than its agent's; AgentID drops the choice if the discussion changes
// agent, and Provider drops it if the runtime under it changes kind.
type ChatModelOverride struct {
	AgentID       string `json:"agent_id"`
	Provider      string `json:"provider"`
	RuntimeID     string `json:"runtime_id,omitempty"`
	Model         string `json:"model"`
	ThinkingLevel string `json:"thinking_level"`
	ServiceTier   string `json:"service_tier"`
}

func chatModelOverridePtr(raw []byte) *ChatModelOverride {
	if len(raw) == 0 {
		return nil
	}
	var override ChatModelOverride
	if json.Unmarshal(raw, &override) != nil {
		return nil
	}
	return &override
}

type SetChatSessionModelRequest struct {
	RuntimeID     string `json:"runtime_id"`
	Model         string `json:"model"`
	ThinkingLevel string `json:"thinking_level"`
	ServiceTier   string `json:"service_tier"`
}

// loadChatModelTarget gates a model change on the discussion's owner and on the
// right to edit its agent: a run carries the agent's environment, so whoever may
// not edit the agent may not choose where it runs either.
func (h *Handler) loadChatModelTarget(w http.ResponseWriter, r *http.Request) (userID, workspaceID string, session db.ChatSession, target db.Agent, ok bool) {
	userID, ok = requireUserID(w, r)
	if !ok {
		return
	}
	ok = false
	workspaceID = ctxWorkspaceID(r.Context())
	session, found := h.gatePublicChatSessionForUser(w, r, userID, workspaceID, chi.URLParam(r, "sessionId"))
	if !found {
		return
	}
	target, err := h.Queries.GetAgent(r.Context(), session.AgentID)
	if err != nil {
		writeError(w, http.StatusNotFound, "agent not found")
		return
	}
	if !h.canManageAgent(w, r, target) {
		return
	}
	ok = true
	return
}

func (h *Handler) SetChatSessionModel(w http.ResponseWriter, r *http.Request) {
	var req SetChatSessionModelRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	userID, workspaceID, session, target, ok := h.loadChatModelTarget(w, r)
	if !ok {
		return
	}

	runtimeID := target.RuntimeID
	if req.RuntimeID != "" {
		parsed, valid := parseUUIDOrBadRequest(w, req.RuntimeID, "runtime_id")
		if !valid {
			return
		}
		runtimeID = parsed
	}
	runtime, err := h.Queries.GetAgentRuntimeForWorkspace(r.Context(), db.GetAgentRuntimeForWorkspaceParams{
		ID:          runtimeID,
		WorkspaceID: target.WorkspaceID,
	})
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid runtime_id")
		return
	}
	moved := runtime.ID != target.RuntimeID
	if moved {
		member, found := h.workspaceMember(w, r, workspaceID)
		if !found {
			return
		}
		if !h.canUseRuntimeForAgent(r, member, runtime) {
			writeError(w, http.StatusForbidden, "this runtime is private; ask its owner to grant you access before moving agents onto it")
			return
		}
		// Claim and delivery authorize a private runtime against the agent
		// owner, so a choice they would refuse must not be saved.
		if runtime.Visibility == "private" && !service.RuntimeAllowsUser(runtime, target.OwnerID) {
			writeError(w, http.StatusForbidden, "this runtime is private; its owner must grant the agent owner access")
			return
		}
		// A removed member's machine no longer answers this workspace.
		lender, err := h.getWorkspaceMember(r.Context(), uuidToString(runtime.OwnerID), workspaceID)
		if err != nil && !isNotFound(err) && runtime.OwnerID.Valid {
			writeError(w, http.StatusInternalServerError, "failed to update chat session")
			return
		}
		if err != nil || projectaccess.IsGuestRole(lender.Role) {
			writeError(w, http.StatusForbidden, "the owner of this runtime is no longer a member of the workspace")
			return
		}
		if runtime.Provider == "qoder_cloud" {
			writeError(w, http.StatusBadRequest, "a discussion cannot move to this runtime")
			return
		}
	}

	req.Model = strings.TrimSpace(req.Model)
	if len(req.Model) > chatModelMaxLength {
		writeError(w, http.StatusBadRequest, "model is too long")
		return
	}
	provider := runtime.Provider
	if !agent.IsKnownThinkingValue(provider, req.ThinkingLevel) {
		writeError(w, http.StatusBadRequest, thinkingLevelRejection(provider, req.ThinkingLevel))
		return
	}
	if req.ThinkingLevel != "" {
		switch h.acpThinkingDecision(r.Context(), provider, runtime.ID, req.Model, req.ThinkingLevel) {
		case acpEffortAbsent:
			writeError(w, http.StatusBadRequest, thinkingCapabilityRejection(provider))
			return
		case acpEffortUnknown:
			writeError(w, http.StatusBadRequest, thinkingCapabilityUnknownRejection(provider))
			return
		}
		if req.Model == "" && agent.ThinkingLevelRejectedWithoutModel(provider) {
			writeError(w, http.StatusBadRequest, thinkingNeedsExplicitModelRejection(provider))
			return
		}
	}
	if !agent.IsKnownServiceTier(provider, req.ServiceTier) {
		writeError(w, http.StatusBadRequest, fmt.Sprintf("service_tier %q is not a recognised value for runtime %q", req.ServiceTier, provider))
		return
	}

	override := ChatModelOverride{
		AgentID:       uuidToString(target.ID),
		Provider:      provider,
		Model:         req.Model,
		ThinkingLevel: req.ThinkingLevel,
		ServiceTier:   req.ServiceTier,
	}
	if moved {
		override.RuntimeID = uuidToString(runtime.ID)
	}
	raw, err := json.Marshal(override)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to update chat session")
		return
	}
	h.writeChatSessionModel(w, r, userID, workspaceID, session, raw)
}

// ClearChatSessionModel puts a discussion back on its agent's model.
func (h *Handler) ClearChatSessionModel(w http.ResponseWriter, r *http.Request) {
	userID, workspaceID, session, _, ok := h.loadChatModelTarget(w, r)
	if !ok {
		return
	}
	h.writeChatSessionModel(w, r, userID, workspaceID, session, nil)
}

func (h *Handler) writeChatSessionModel(w http.ResponseWriter, r *http.Request, userID, workspaceID string, session db.ChatSession, override []byte) {
	updated, err := h.TaskService.SetChatModel(r.Context(), session.ID, override)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to update chat session")
		return
	}
	sessionID := uuidToString(updated.ID)
	h.publishChat(protocol.EventChatSessionUpdated, workspaceID, "member", userID, sessionID, protocol.ChatSessionUpdatedPayload{
		ChatSessionID: sessionID,
		Title:         updated.Title,
		UpdatedAt:     timestampToString(updated.UpdatedAt),
		ModelOverride: chatModelEventValue(override),
	})
	writeJSON(w, http.StatusOK, chatSessionToResponse(updated))
}

func chatModelEventValue(override []byte) json.RawMessage {
	if len(override) == 0 {
		return json.RawMessage("null")
	}
	return json.RawMessage(override)
}

// applyChatModel puts the discussion's model, as copied onto the run, in place
// of the agent's in a claim. Every daemon reads these fields already.
func (h *Handler) applyChatModel(ctx context.Context, task db.AgentTaskQueue, owner db.Agent, runtime db.AgentRuntime, resp *AgentTaskResponse) {
	chosen, ok := service.TaskChatModel(task.Context)
	if !ok || resp.Agent == nil {
		return
	}
	// A model chosen for one tool is not passed to another: the runtime under
	// a queued run can change.
	if chosen.Provider == runtime.Provider {
		resp.Agent.Model = chosen.Model
		resp.Agent.ThinkingLevel = chosen.ThinkingLevel
		resp.Agent.ServiceTier = chosen.ServiceTier
	}
	if owner.RuntimeID == runtime.ID {
		return
	}
	own, err := h.Queries.GetAgentRuntime(ctx, owner.RuntimeID)
	if err == nil && own.Provider == runtime.Provider {
		return
	}
	// The agent's launch arguments and runtime settings are written for its own
	// kind of runtime. Its backup models are Multica's own and still apply.
	resp.Agent.CustomArgs = nil
	resp.Agent.RuntimeConfig = backupModelsConfig(resp.Agent.RuntimeConfig)
	resp.ModelOverride = ""
}

// backupModelsConfig keeps only the backup model keys of a runtime_config.
func backupModelsConfig(raw json.RawMessage) json.RawMessage {
	var all map[string]json.RawMessage
	if json.Unmarshal(raw, &all) != nil {
		return nil
	}
	kept := map[string]json.RawMessage{}
	for _, key := range []string{"fallbacks", "fallback_on"} {
		if value, ok := all[key]; ok {
			kept[key] = value
		}
	}
	if len(kept) == 0 {
		return nil
	}
	out, err := json.Marshal(kept)
	if err != nil {
		return nil
	}
	return out
}

// dropResumeAcrossModels starts a fresh provider session when resuming would
// silently keep the previous model: an empty model or effort leaves the one the
// session already has, and an OpenClaw model is a different agent with its own
// sessions. It also says when a discussion's choice moved it to another runtime,
// where its earlier session does not exist.
func (h *Handler) dropResumeAcrossModels(ctx context.Context, task db.AgentTaskQueue, session db.ChatSession, provider string, resp *AgentTaskResponse) {
	chosen, ok := service.TaskChatModel(task.Context)
	hasChosen := ok && chosen.Provider == provider
	sessionID := resp.PriorSessionID
	moved := sessionID == "" && !task.ForceFreshSession && session.AgentID == task.AgentID &&
		session.RuntimeID.Valid && session.RuntimeID != task.RuntimeID
	if moved {
		sessionID = session.SessionID.String
	}
	if sessionID == "" || resp.Agent == nil {
		return
	}
	previous, err := h.Queries.GetChatSessionRunModel(ctx, db.GetChatSessionRunModelParams{
		ChatSessionID: task.ChatSessionID,
		SessionID:     sessionID,
	})
	// No run may stand behind a session: a branch holds one of another chat.
	noRun := errors.Is(err, pgx.ErrNoRows)
	if err != nil && !noRun {
		slog.Warn("chat claim: read previous model failed", "task_id", uuidToString(task.ID), "error", err)
		return
	}
	// Neither run chose a model for itself: a change of the agent's own model or
	// runtime behaves as it always has.
	if !previous.Chosen && !hasChosen {
		return
	}
	if moved {
		resp.PriorSessionResumeUnavailable = true
		return
	}
	if noRun {
		return
	}
	model, level := resp.Agent.Model, resp.Agent.ThinkingLevel
	previousModel, previousLevel := previous.Model, previous.ThinkingLevel
	if !previous.Chosen {
		previousModel, previousLevel = h.agentModel(ctx, task.AgentID)
	}
	keepsOld := (previousModel != "" && model == "") || (previousLevel != "" && level == "")
	if keepsOld || (provider == "openclaw" && previousModel != model) {
		resp.PriorSessionID = ""
		resp.PriorSessionFork = nil
		resp.PriorSessionResumeUnavailable = true
	}
}

func (h *Handler) agentModel(ctx context.Context, agentID pgtype.UUID) (model, level string) {
	row, err := h.Queries.GetAgent(ctx, agentID)
	if err != nil {
		return "", ""
	}
	return row.Model.String, row.ThinkingLevel.String
}

// sendsChatWorkDir reports whether a claim carries the directory a run on the
// writer runtime left. A discussion's choice can move it between machines from
// one message to the next, and a path of one is not sent to another. A change
// of the agent's own runtime keeps behaving as it did: the daemon checks the
// directory before using it.
func (h *Handler) sendsChatWorkDir(ctx context.Context, task db.AgentTaskQueue, claiming db.AgentRuntime, writer pgtype.UUID) bool {
	if !writer.Valid || writer == claiming.ID {
		return true
	}
	other, err := h.Queries.GetAgentRuntime(ctx, writer)
	if err == nil && claiming.DaemonID.String != "" && other.DaemonID.String == claiming.DaemonID.String {
		return true // Another tool of the same machine.
	}
	if service.ChatRunPinned(task) {
		return false
	}
	chosen, err := h.Queries.HasPinnedChatRunOnRuntime(ctx, db.HasPinnedChatRunOnRuntimeParams{
		ChatSessionID: task.ChatSessionID, RuntimeID: writer,
	})
	return err == nil && !chosen
}

// rerouteChatRunsOffRuntimes moves the discussion runs waiting on runtimes that
// are leaving to where their discussion sends next, when their agent works
// elsewhere. Without this they would be cancelled with the runtime.
func rerouteChatRunsOffRuntimes(ctx context.Context, qtx *db.Queries, runtimeIDs []pgtype.UUID) ([]db.AgentTaskQueue, error) {
	sessions, err := qtx.ListChatSessionsWaitingOnRuntimes(ctx, runtimeIDs)
	if err != nil {
		return nil, err
	}
	var moved []db.AgentTaskQueue
	for _, sessionID := range sessions {
		tasks, err := service.RerouteWaitingChatRuns(ctx, qtx, sessionID, runtimeIDs)
		if err != nil {
			return nil, err
		}
		moved = append(moved, tasks...)
	}
	return moved, nil
}

// publishChatModels tells each discussion's owner about a choice the server
// changed itself.
func (h *Handler) publishChatModels(workspaceID, actorType, actorID string, sessions []db.ChatSession) {
	for _, session := range sessions {
		sessionID := uuidToString(session.ID)
		h.Bus.Publish(events.Event{
			Type:               protocol.EventChatSessionUpdated,
			WorkspaceID:        workspaceID,
			ActorType:          actorType,
			ActorID:            actorID,
			ChatSessionID:      sessionID,
			ChatSessionOwnerID: uuidToString(session.CreatorID),
			Payload: protocol.ChatSessionUpdatedPayload{
				ChatSessionID: sessionID,
				Title:         session.Title,
				UpdatedAt:     timestampToString(session.UpdatedAt),
				ModelOverride: chatModelEventValue(session.ModelOverride),
			},
		})
	}
}
