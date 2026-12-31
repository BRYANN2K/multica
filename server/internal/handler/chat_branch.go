package handler

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"strings"
	"unicode/utf8"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/multica-ai/multica/server/internal/service"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
	"github.com/multica-ai/multica/server/pkg/dbid"
	"github.com/multica-ai/multica/server/pkg/protocol"
)

// PriorSessionFork mirrors internal/daemon/session_fork.go: the prior session
// of this claim belongs to another chat, and is continued from one turn.
type PriorSessionFork struct {
	SessionID     string `json:"session_id"`
	TurnPoint     string `json:"turn_point"`
	ChatSessionID string `json:"chat_session_id"`
}

// ChatBranchResponse is the answer of another chat this chat continues from.
type ChatBranchResponse struct {
	ChatSessionID string `json:"chat_session_id"`
	MessageID     string `json:"message_id"`
	Title         string `json:"title"`
	Preview       string `json:"preview"`
	// Unavailable: the other chat was deleted since.
	Unavailable bool `json:"unavailable,omitempty"`
}

type BranchChatSessionRequest struct {
	MessageID string `json:"message_id"`
	// Title in the member's language. Empty keeps the title of the chat.
	Title string `json:"title"`
}

// BranchChatSession opens a new chat that continues from an earlier answer.
// The chat it comes from keeps all its messages and its own session.
func (h *Handler) BranchChatSession(w http.ResponseWriter, r *http.Request) {
	userID, ok := requireUserID(w, r)
	if !ok {
		return
	}
	workspaceID := ctxWorkspaceID(r.Context())
	var req BranchChatSessionRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	messageID, ok := parseUUIDOrBadRequest(w, req.MessageID, "message_id")
	if !ok {
		return
	}
	title := strings.TrimSpace(req.Title)
	if utf8.RuneCountInString(title) > chatSessionTitleMaxLen {
		title, _ = capHistoryTextRunes(title, chatSessionTitleMaxLen)
	}
	source, ok := h.gatePublicChatSessionForUser(w, r, userID, workspaceID, chi.URLParam(r, "sessionId"))
	if !ok {
		return
	}
	if title == "" {
		title = source.Title
	}

	point, err := h.Queries.GetChatBranchPoint(r.Context(), db.GetChatBranchPointParams{
		MessageID: messageID, ChatSessionID: source.ID,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		writeError(w, http.StatusConflict, "this answer cannot be continued in a new chat")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to load the answer")
		return
	}
	agent, err := h.Queries.GetAgentInWorkspace(r.Context(), db.GetAgentInWorkspaceParams{
		ID: point.AgentID, WorkspaceID: source.WorkspaceID,
	})
	if err != nil {
		writeError(w, http.StatusNotFound, "agent not found")
		return
	}
	actorType, actorID := h.resolveActor(r, userID, workspaceID)
	if !h.canInvokeAgent(r.Context(), agent, actorType, actorID, h.invokeOriginatorFromRequest(r, actorType, actorID), workspaceID) {
		writeError(w, http.StatusForbidden, "you do not have access to this agent")
		return
	}
	if !h.requireChatProjectVisible(w, r, workspaceID, source.ProjectID, agent.ID) {
		return
	}
	// An answer from a runtime the discussion chose continues there only for
	// someone who may use it.
	if point.RuntimeID != agent.RuntimeID {
		member, found := h.workspaceMember(w, r, workspaceID)
		if !found {
			return
		}
		runtime, err := h.Queries.GetAgentRuntimeForWorkspace(r.Context(), db.GetAgentRuntimeForWorkspaceParams{
			ID: point.RuntimeID, WorkspaceID: source.WorkspaceID,
		})
		if err != nil || !h.canUseRuntimeForAgent(r, member, runtime) {
			writeError(w, http.StatusConflict, "this answer cannot be continued in a new chat")
			return
		}
	}

	session, err := h.createChatBranch(r.Context(), source, messageID, title, parseUUID(userID), point, branchChatModel(source, agent, point))
	if errors.Is(err, pgx.ErrNoRows) {
		writeError(w, http.StatusNotFound, "workspace or project not found")
		return
	}
	if err != nil {
		slog.Error("failed to branch chat session", "chat_session_id", uuidToString(source.ID), "error", err)
		writeError(w, http.StatusInternalServerError, "failed to create chat session")
		return
	}

	sessionID := uuidToString(session.ID)
	h.publishChat(protocol.EventChatSessionCreated, workspaceID, "member", userID, sessionID, protocol.ChatSessionCreatedPayload{
		WorkspaceID:   workspaceID,
		ChatSessionID: sessionID,
		AgentID:       uuidToString(session.AgentID),
		CreatorID:     uuidToString(session.CreatorID),
		Title:         session.Title,
	})
	resp := []ChatSessionResponse{chatSessionToResponse(session)}
	if err := h.hydrateChatBranches(r.Context(), resp); err != nil {
		slog.Warn("chat branch created without its source", "chat_session_id", sessionID, "error", err)
	}
	writeJSON(w, http.StatusCreated, resp[0])
}

// createChatBranch takes the locks of CreateChatSession, in the same order.
func (h *Handler) createChatBranch(ctx context.Context, source db.ChatSession, messageID pgtype.UUID, title string, creatorID pgtype.UUID, point db.GetChatBranchPointRow, modelOverride []byte) (db.ChatSession, error) {
	var none db.ChatSession
	tx, err := h.TxStarter.Begin(ctx)
	if err != nil {
		return none, err
	}
	defer tx.Rollback(ctx)
	qtx := h.Queries.WithTx(tx)
	if _, err := qtx.LockWorkspaceForChatSessionCreate(ctx, source.WorkspaceID); err != nil {
		return none, err
	}
	if source.ProjectID.Valid {
		if _, err := qtx.LockProjectForChatSessionCreate(ctx, db.LockProjectForChatSessionCreateParams{
			ID: source.ProjectID, WorkspaceID: source.WorkspaceID,
		}); err != nil {
			return none, err
		}
	}
	session, err := qtx.CreateChatSession(ctx, db.CreateChatSessionParams{
		ID:          dbid.NewV7(),
		WorkspaceID: source.WorkspaceID,
		AgentID:     point.AgentID,
		CreatorID:   creatorID,
		Title:       title,
		ProjectID:   source.ProjectID,
	})
	if err != nil {
		return none, err
	}
	if session, err = qtx.MarkChatSessionExplicitlyCreated(ctx, session.ID); err != nil {
		return none, err
	}
	if err := qtx.UpdateChatSessionSession(ctx, db.UpdateChatSessionSessionParams{
		ID:        session.ID,
		AgentID:   point.AgentID,
		RuntimeID: point.RuntimeID,
		SessionID: pgtype.Text{String: point.ProviderSessionID, Valid: true},
		WorkDir:   pgtype.Text{String: point.WorkDir, Valid: point.WorkDir != ""},
	}); err != nil {
		return none, err
	}
	if err := qtx.CreateChatBranch(ctx, db.CreateChatBranchParams{
		ChatSessionID:     session.ID,
		WorkspaceID:       source.WorkspaceID,
		SourceSessionID:   source.ID,
		SourceMessageID:   messageID,
		ProviderSessionID: point.ProviderSessionID,
		TurnPoint:         point.TurnPoint,
	}); err != nil {
		return none, err
	}
	if len(modelOverride) > 0 {
		session, err = qtx.SetChatSessionModel(ctx, db.SetChatSessionModelParams{ID: session.ID, ModelOverride: modelOverride})
		if err != nil {
			return none, err
		}
	}
	return session, tx.Commit(ctx)
}

// branchChatModel is the model choice a branch starts with: the one of the chat
// it comes from when that sends to the runtime holding the session, else the
// one the answer ran with, so that the branch can continue it.
func branchChatModel(source db.ChatSession, agent db.Agent, point db.GetChatBranchPointRow) []byte {
	var current ChatModelOverride
	if json.Unmarshal(source.ModelOverride, &current) == nil && current.AgentID == uuidToString(agent.ID) {
		target := current.RuntimeID
		if target == "" {
			target = uuidToString(agent.RuntimeID)
		}
		if target == uuidToString(point.RuntimeID) {
			return source.ModelOverride
		}
	}
	ran, ok := service.TaskChatModel(point.Context)
	if !ok || ran.Provider == "" {
		return nil
	}
	choice := ChatModelOverride{
		AgentID: uuidToString(agent.ID), Provider: ran.Provider,
		Model: ran.Model, ThinkingLevel: ran.ThinkingLevel, ServiceTier: ran.ServiceTier,
	}
	if point.RuntimeID != agent.RuntimeID {
		choice.RuntimeID = uuidToString(point.RuntimeID)
	}
	raw, err := json.Marshal(choice)
	if err != nil {
		return nil
	}
	return raw
}

// chatPriorSessionFork reports whether the session a claim is about to resume
// still belongs to the chat this one came from. Once a run of this chat has
// its own session, the resume pointer names that one and nothing is forked.
func (h *Handler) chatPriorSessionFork(ctx context.Context, chatSessionID pgtype.UUID, priorSessionID string) (*PriorSessionFork, error) {
	if priorSessionID == "" {
		return nil, nil
	}
	branch, err := h.Queries.GetChatBranch(ctx, chatSessionID)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if branch.ProviderSessionID != priorSessionID {
		return nil, nil
	}
	return &PriorSessionFork{
		SessionID:     branch.ProviderSessionID,
		TurnPoint:     branch.TurnPoint,
		ChatSessionID: uuidToString(branch.SourceSessionID),
	}, nil
}

func (h *Handler) hydrateChatBranches(ctx context.Context, sessions []ChatSessionResponse) error {
	ids := make([]pgtype.UUID, len(sessions))
	at := make(map[string]int, len(sessions))
	for i, session := range sessions {
		ids[i] = parseUUID(session.ID)
		at[session.ID] = i
	}
	rows, err := h.Queries.ListChatBranchSources(ctx, ids)
	if err != nil {
		return err
	}
	for _, row := range rows {
		i, ok := at[uuidToString(row.ChatSessionID)]
		if !ok {
			continue
		}
		sessions[i].BranchedFrom = &ChatBranchResponse{
			ChatSessionID: uuidToString(row.SourceSessionID),
			MessageID:     uuidToString(row.SourceMessageID),
			Title:         row.SourceTitle,
			Preview:       chatLastMessagePreview(row.SourceContent),
			Unavailable:   !row.SourceExists,
		}
	}
	return nil
}

// branchableChatTasks is the subset of runs a new chat can continue from. A
// failed read hides the action instead of failing the messages.
func (h *Handler) branchableChatTasks(ctx context.Context, taskIDs []pgtype.UUID) map[pgtype.UUID]bool {
	if len(taskIDs) == 0 {
		return nil
	}
	ids, err := h.Queries.ListBranchableChatTasks(ctx, taskIDs)
	if err != nil {
		slog.Error("failed to load branchable chat tasks", "error", err)
		return nil
	}
	branchable := make(map[pgtype.UUID]bool, len(ids))
	for _, id := range ids {
		branchable[id] = true
	}
	return branchable
}
