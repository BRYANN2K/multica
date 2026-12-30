package handler

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"github.com/multica-ai/multica/server/internal/service"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
)

// maxChatPullRequestRefs bounds how many pull requests one look may name.
const maxChatPullRequestRefs = 50

type chatPullRequestRef struct {
	RepoOwner string `json:"repo_owner"`
	RepoName  string `json:"repo_name"`
	Number    int32  `json:"number"`
}

// ChatPullRequestResponse is one pull request a chat talks about. PullRequest
// is null until a daemon has read it, or when nobody here can.
type ChatPullRequestResponse struct {
	chatPullRequestRef
	Opened      bool                       `json:"opened"`
	HeadSHA     string                     `json:"head_sha,omitempty"`
	PullRequest *GitHubPullRequestResponse `json:"pull_request"`
}

// ChatSessionPullRequests (POST /api/chat/sessions/{sessionId}/pull-requests)
// takes the pull requests the open chat names, and returns every one the chat
// knows with its live state. A new one is read by the caller's own daemon.
func (h *Handler) ChatSessionPullRequests(w http.ResponseWriter, r *http.Request) {
	userID, ok := requireUserID(w, r)
	if !ok {
		return
	}
	session, ok := h.gatePublicChatSessionForUser(w, r, userID, ctxWorkspaceID(r.Context()), chi.URLParam(r, "sessionId"))
	if !ok {
		return
	}
	var body struct {
		Refs []chatPullRequestRef `json:"refs"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 64<<10)).Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	ws, err := h.Queries.GetWorkspace(r.Context(), session.WorkspaceID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to list pull requests")
		return
	}
	if !githubFeaturesEnabled(ws) {
		writeJSON(w, http.StatusOK, []ChatPullRequestResponse{})
		return
	}
	if len(body.Refs) > maxChatPullRequestRefs {
		body.Refs = body.Refs[len(body.Refs)-maxChatPullRequestRefs:]
	}
	before, err := h.Queries.ListChatPullRequests(r.Context(), session.ID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to list pull requests")
		return
	}
	known := make(map[chatPullRequestRef]bool, len(before))
	for _, row := range before {
		known[chatPullRequestRef{row.NamedOwner, row.NamedRepo, row.NamedNumber}] = true
	}
	added := false
	for _, ref := range body.Refs {
		ref.RepoOwner, ref.RepoName = strings.ToLower(strings.TrimSpace(ref.RepoOwner)), strings.ToLower(strings.TrimSpace(ref.RepoName))
		if !validGitHubName(ref.RepoOwner) || !validGitHubName(ref.RepoName) || ref.Number <= 0 {
			writeError(w, http.StatusBadRequest, "refs must name a repository and a pull request number")
			return
		}
		if err := h.Queries.NameChatPullRequest(r.Context(), db.NameChatPullRequestParams{
			ChatSessionID: session.ID, WorkspaceID: session.WorkspaceID, RepoOwner: ref.RepoOwner, RepoName: ref.RepoName, PrNumber: ref.Number,
		}); err != nil {
			writeError(w, http.StatusInternalServerError, "failed to list pull requests")
			return
		}
		added = added || !known[ref]
	}
	rows := before
	if added {
		if rows, err = h.Queries.ListChatPullRequests(r.Context(), session.ID); err != nil {
			writeError(w, http.StatusInternalServerError, "failed to list pull requests")
			return
		}
		h.hintLocalPRs(session.CreatorID, session.WorkspaceID)
	}
	out := make([]ChatPullRequestResponse, 0, len(rows))
	for _, row := range rows {
		out = append(out, h.chatPullRequestToResponse(row))
	}
	writeJSON(w, http.StatusOK, out)
}

func (h *Handler) hintLocalPRs(userID, workspaceID pgtype.UUID) {
	if h.DaemonLocalPRs != nil {
		h.DaemonLocalPRs.NotifyLocalPRsChanged(uuidToString(userID), uuidToString(workspaceID))
	}
}

// validGitHubName accepts what GitHub allows in an owner or repository name.
func validGitHubName(s string) bool {
	if s == "" || len(s) > 100 {
		return false
	}
	for _, c := range s {
		if (c < 'a' || c > 'z') && (c < '0' || c > '9') && c != '-' && c != '_' && c != '.' {
			return false
		}
	}
	return true
}

func (h *Handler) chatPullRequestToResponse(row db.ListChatPullRequestsRow) ChatPullRequestResponse {
	out := ChatPullRequestResponse{
		chatPullRequestRef: chatPullRequestRef{RepoOwner: row.NamedOwner, RepoName: row.NamedRepo, Number: row.NamedNumber},
		Opened:             row.Opened,
		HeadSHA:            row.HeadSha.String,
	}
	if !row.ID.Valid {
		return out
	}
	pr := issuePullRequestRowToResponse(db.ListPullRequestsByIssueRow{
		ID: row.ID, WorkspaceID: row.WorkspaceID, InstallationID: row.InstallationID.Int64, RepoOwner: row.RepoOwner.String, RepoName: row.RepoName.String,
		PrNumber: row.PrNumber.Int32, Title: row.Title.String, State: row.State.String, HtmlUrl: row.HtmlUrl.String, Branch: row.Branch,
		AuthorLogin: row.AuthorLogin, AuthorAvatarUrl: row.AuthorAvatarUrl, MergedAt: row.MergedAt, ClosedAt: row.ClosedAt,
		PrCreatedAt: row.PrCreatedAt, PrUpdatedAt: row.PrUpdatedAt, HeadSha: row.HeadSha.String, MergeableState: row.MergeableState,
		Additions: row.Additions.Int32, Deletions: row.Deletions.Int32, ChangedFiles: row.ChangedFiles.Int32,
		ApiMergeable: row.ApiMergeable, ApiMergeStateStatus: row.ApiMergeStateStatus, ChecksRollupState: row.ChecksRollupState,
		SnapshotHeadSha: row.SnapshotHeadSha.String, SnapshotFetchedAt: row.SnapshotFetchedAt,
		ChecksTotal: row.ChecksTotal, ChecksPassed: row.ChecksPassed, ChecksFailed: row.ChecksFailed, ChecksRunning: row.ChecksRunning,
		FailedCheckNames: row.FailedCheckNames,
	}, h.PRRefresh.Enabled() || row.InstallationID.Int64 == 0)
	out.PullRequest = &pr
	return out
}

// WatchChatSessionPullRequest (PUT .../pull-requests/watch) starts or changes
// the watch of one pull request. Only a person may call it: it can approve a
// merge.
func (h *Handler) WatchChatSessionPullRequest(w http.ResponseWriter, r *http.Request) {
	userID, ok := requireUserID(w, r)
	if !ok {
		return
	}
	session, ok := h.gatePublicChatSessionForUser(w, r, userID, ctxWorkspaceID(r.Context()), chi.URLParam(r, "sessionId"))
	if !ok {
		return
	}
	var in service.ChatPullRequestWatchInput
	if err := json.NewDecoder(io.LimitReader(r.Body, 16<<10)).Decode(&in); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	requester, ok := parseUUIDOrBadRequest(w, userID, "user id")
	if !ok {
		return
	}
	saved, err := h.chatWakeups().SetWatch(r.Context(), session.ID, requester, db.AgentTaskQueue{}, in)
	if err != nil {
		chatWakeupError(w, err)
		return
	}
	h.maybeRefreshPRForChatWakeup(r.Context(), saved.WorkspaceID, saved.Condition)
	h.hintLocalPRs(session.CreatorID, session.WorkspaceID)
	writeJSON(w, http.StatusOK, chatWakeupToResponse(saved))
}

// noteChatTurnPullRequest attaches a pull request to the chat whose turn just
// touched it with `gh`, and watches one it opened. Best effort: the mirror of
// the pull request is already saved.
func (h *Handler) noteChatTurnPullRequest(ctx context.Context, ws db.Workspace, owner pgtype.UUID, taskID string, item daemonSyncGitHubPRItem) {
	if taskID == "" {
		return
	}
	id, err := parseStrictUUID(taskID)
	if err != nil {
		return
	}
	task, err := h.Queries.GetAgentTask(ctx, id)
	if err != nil || !task.ChatSessionID.Valid {
		return
	}
	session, err := h.Queries.GetChatSession(ctx, task.ChatSessionID)
	if err != nil || session.WorkspaceID != ws.ID || session.CreatorID != owner || session.IsProjectChannel {
		return
	}
	if err := h.chatWakeups().WatchOpened(ctx, task, item.RepoOwner, item.RepoName, item.Number, item.Opened); err != nil {
		slog.InfoContext(ctx, "chat pull request: not watched", "task_id", taskID, "repo", item.RepoOwner+"/"+item.RepoName, "number", item.Number, "error", err)
	}
}
