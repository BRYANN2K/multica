package handler

import (
	"encoding/json"
	"io"
	"net/http"

	"github.com/go-chi/chi/v5"
)

// DaemonPrewarmNotifier sends the hint that a message is being written, so the
// conversation's daemon can start its agent ahead.
type DaemonPrewarmNotifier interface {
	NotifyPrewarm(runtimeID, chatSessionID string, idleSeconds int)
}

const (
	prewarmIdleDefaultSeconds = 120
	prewarmIdleMaxSeconds     = 900
)

// PrewarmChatSession handles POST /api/chat/sessions/{sessionId}/prewarm. The
// client calls it, under its own setting, when the person starts to write. It
// creates no run and no message; the daemon sends nothing to the model.
func (h *Handler) PrewarmChatSession(w http.ResponseWriter, r *http.Request) {
	userID, ok := requireUserID(w, r)
	if !ok {
		return
	}
	workspaceID := ctxWorkspaceID(r.Context())
	session, ok := h.gateChatSessionForUser(w, r, userID, workspaceID, chi.URLParam(r, "sessionId"))
	if !ok {
		return
	}
	var req struct {
		IdleSeconds int `json:"idle_seconds"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil && err != io.EOF {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	if req.IdleSeconds <= 0 {
		req.IdleSeconds = prewarmIdleDefaultSeconds
	}
	req.IdleSeconds = min(req.IdleSeconds, prewarmIdleMaxSeconds)

	agent, err := h.Queries.GetAgent(r.Context(), session.AgentID)
	if err != nil {
		writeError(w, http.StatusNotFound, "agent not found")
		return
	}
	// Only the machine that ran the last turn holds the session.
	runtimeID := session.RuntimeID
	if !runtimeID.Valid {
		runtimeID = agent.RuntimeID
	}
	if runtimeID.Valid && session.Status == "active" {
		notifier := h.DaemonPrewarm
		if notifier == nil && h.DaemonHub != nil {
			notifier = h.DaemonHub
		}
		if notifier != nil {
			notifier.NotifyPrewarm(uuidToString(runtimeID), uuidToString(session.ID), req.IdleSeconds)
		}
	}
	w.WriteHeader(http.StatusAccepted)
}
