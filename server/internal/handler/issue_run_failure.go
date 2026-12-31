package handler

import (
	"log/slog"
	"net/http"

	"github.com/multica-ai/multica/server/internal/issuestatus"
	"github.com/multica-ai/multica/server/internal/logger"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
)

// maxIssueRunFailures bounds one answer. The newest failures come first.
const maxIssueRunFailures = 500

// ListWorkspaceIssueRunFailures returns, for each open issue whose latest run
// failed and that nothing works on, that run. The agent task snapshot holds one
// outcome per agent, so it forgets a failure as soon as the same agent finishes
// something else.
//
// A run is shown under the same rules as in the snapshot: its agent must be
// visible to the caller, and a run of a hidden project or doc is left out.
func (h *Handler) ListWorkspaceIssueRunFailures(w http.ResponseWriter, r *http.Request) {
	workspaceID := h.resolveWorkspaceID(r)
	member, ok := h.workspaceMember(w, r, workspaceID)
	if !ok {
		return
	}
	fail := func(what string, err error) {
		slog.Warn("issue run failures: "+what, append(logger.RequestAttrs(r), "error", err)...)
		writeError(w, http.StatusInternalServerError, "failed to list run failures")
	}
	wsUUID := parseUUID(workspaceID)

	statuses, err := issuestatus.ExpandCategories(r.Context(), h.Queries, wsUUID, []string{"unstarted", "started"})
	if err != nil {
		fail("expand status categories", err)
		return
	}
	// On primary, like the snapshot: the rows carry a run's error text, which a
	// lagging replica could still return after an admin purged that run's log.
	tasks, err := h.Queries.ListWorkspaceIssueRunFailures(r.Context(), db.ListWorkspaceIssueRunFailuresParams{
		WorkspaceID: wsUUID,
		Statuses:    statuses,
		MaxRows:     maxIssueRunFailures,
	})
	if err != nil {
		fail("list", err)
		return
	}

	actorType, actorID := h.resolveActor(r, requestUserID(r), workspaceID)
	allowed, ok := h.accessibleAgentIDs(r.Context(), workspaceID, actorType, actorID, member.Role)
	if !ok {
		writeError(w, http.StatusInternalServerError, "failed to resolve agent access")
		return
	}
	resp := make([]AgentTaskResponse, 0, len(tasks))
	kept := make([]db.AgentTaskQueue, 0, len(tasks))
	for _, t := range tasks {
		if _, ok := allowed[uuidToString(t.AgentID)]; !ok {
			continue
		}
		resp = append(resp, taskToResponse(t, workspaceID))
		kept = append(kept, t)
	}
	if err := h.redactHiddenDocTasks(r.Context(), wsUUID, h.privateViewerID(r), kept, resp); err != nil {
		fail("resolve doc visibility", err)
		return
	}
	if err := h.redactHiddenProjectTasks(r, workspaceID, kept, resp); err != nil {
		fail("resolve project access", err)
		return
	}
	// A redacted row names no issue: it says nothing to anyone.
	shown := resp[:0]
	for _, task := range resp {
		if !task.Restricted {
			shown = append(shown, task)
		}
	}
	h.hydrateSnapshotIssueMetadata(r.Context(), workspaceID, shown)
	h.hydrateTaskAttributions(r.Context(), attributionsOf(shown))

	writeJSON(w, http.StatusOK, map[string]any{"tasks": shown})
}
