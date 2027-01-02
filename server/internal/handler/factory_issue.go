package handler

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/multica-ai/multica/server/internal/issuestatus"
	"github.com/multica-ai/multica/server/internal/logger"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
	"github.com/multica-ai/multica/server/pkg/protocol"
)

const (
	maxVerdictsPerWrite = 100
	maxCriterionRunes   = 1000
	maxVerdictNoteRunes = 4000
	maxCardFactIssues   = 200
)

// SetIssueLaneRequest sorts a task into a lane of its workflow; null returns
// it to the default lane.
type SetIssueLaneRequest struct {
	LaneKey *string `json:"lane_key"`
}

// SetIssueLane is PUT /api/issues/{id}/lane.
func (h *Handler) SetIssueLane(w http.ResponseWriter, r *http.Request) {
	issue, ok := h.loadIssueForUser(w, r, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	userID, ok := requireUserID(w, r)
	if !ok {
		return
	}
	var req SetIssueLaneRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	lane := pgtype.Text{}
	if req.LaneKey != nil {
		lane.String = strings.TrimSpace(*req.LaneKey)
		lane.Valid = lane.String != ""
	}
	ctx := r.Context()
	if lane.Valid {
		def, _, err := h.workflowDefinition(ctx, issue)
		if err != nil {
			slog.Warn("SetIssueLane workflow failed", append(logger.RequestAttrs(r), "error", err)...)
			writeError(w, http.StatusInternalServerError, "failed to set the lane")
			return
		}
		if !hasLane(def, lane.String) {
			keys := []string{}
			if def != nil {
				for _, l := range def.Lanes {
					keys = append(keys, l.Key)
				}
			}
			message := "the workflow of this task has no lanes"
			if len(keys) > 0 {
				message = "unknown lane; use one of: " + strings.Join(keys, ", ")
			}
			writeErrorCode(w, http.StatusBadRequest, "unknown_lane", message)
			return
		}
	}
	updated, err := h.setLane(h.withWakeupActor(r).Context(), issue, lane)
	switch {
	case writeIssueWorkflowError(w, err):
		return
	case errors.Is(err, pgx.ErrNoRows):
		// Already on that lane.
	case err != nil:
		slog.Warn("SetIssueLane failed", append(logger.RequestAttrs(r), "error", err)...)
		writeError(w, http.StatusInternalServerError, "failed to set the lane")
		return
	default:
		actorType, actorID := h.resolveActor(r, userID, uuidToString(issue.WorkspaceID))
		h.releaseModelWaits(ctx, issue.WorkspaceID, issue.ID)
		h.publishIssueSnapshots(ctx, []db.Issue{updated}, actorType, actorID)
	}
	writeJSON(w, http.StatusOK, map[string]any{"issue_id": uuidToString(issue.ID), "lane_key": textToPtr(lane)})
}

type issueVerdictResponse struct {
	ID         string `json:"id"`
	IssueID    string `json:"issue_id"`
	Criterion  string `json:"criterion"`
	Position   int32  `json:"position"`
	Result     string `json:"result"`
	Note       string `json:"note"`
	StatusKey  string `json:"status_key"`
	AuthorType string `json:"author_type"`
	AuthorID   string `json:"author_id"`
	Failures   int32  `json:"failures"`
	UpdatedAt  string `json:"updated_at"`
	// Kind and Blocking say what a line beyond the criteria is.
	Kind     string `json:"kind"`
	Blocking bool   `json:"blocking"`
}

// What a line records: a criterion of the task, a case tried beyond them, or
// something that bothered whoever tried the task.
const (
	verdictCriterion = "criterion"
	verdictCase      = "case"
	verdictAnnoyance = "annoyance"
)

// IssueVerdictInput is one criterion checked. The criterion's text names it:
// writing the same text again replaces its verdict.
type IssueVerdictInput struct {
	Criterion string `json:"criterion"`
	Position  *int32 `json:"position,omitempty"`
	Result    string `json:"result"`
	Note      string `json:"note"`
	// Kind is criterion when left out.
	Kind string `json:"kind"`
	// Blocking marks a failed case that keeps the task from going on.
	Blocking bool `json:"blocking"`
}

type SetIssueVerdictsRequest struct {
	Verdicts []IssueVerdictInput `json:"verdicts"`
}

// criterionKey is what makes two writings of a criterion the same one: case
// and spacing do not.
func criterionKey(kind, criterion string) string {
	text := strings.ToLower(strings.Join(strings.Fields(criterion), " "))
	if kind != verdictCriterion {
		// A case may be worded as a criterion is: it stays a line of its own.
		text = kind + "\n" + text
	}
	sum := sha256.Sum256([]byte(text))
	return hex.EncodeToString(sum[:])
}

func (h *Handler) writeIssueVerdicts(w http.ResponseWriter, r *http.Request, issue db.Issue) {
	rows, err := h.Queries.ListIssueVerdicts(r.Context(), db.ListIssueVerdictsParams{IssueID: issue.ID, WorkspaceID: issue.WorkspaceID})
	if err != nil {
		slog.Warn("list verdicts failed", append(logger.RequestAttrs(r), "error", err)...)
		writeError(w, http.StatusInternalServerError, "failed to list verdicts")
		return
	}
	// Apart, so that an app that only knows criteria shows no case as one.
	criteria, cases := []issueVerdictResponse{}, []issueVerdictResponse{}
	for _, v := range rows {
		line := issueVerdictResponse{
			ID: uuidToString(v.ID), IssueID: uuidToString(v.IssueID), Criterion: v.Criterion, Position: v.Position,
			Result: v.Result, Note: v.Note, StatusKey: v.StatusKey, AuthorType: v.AuthorType,
			AuthorID: uuidToString(v.AuthorID), Failures: v.Failures, UpdatedAt: timestampToString(v.UpdatedAt),
			Kind: v.Kind, Blocking: v.Blocking,
		}
		if v.Kind == verdictCriterion {
			criteria = append(criteria, line)
		} else {
			cases = append(cases, line)
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"verdicts": criteria, "cases": cases})
}

// ListIssueVerdicts is GET /api/issues/{id}/verdicts.
func (h *Handler) ListIssueVerdicts(w http.ResponseWriter, r *http.Request) {
	issue, ok := h.loadIssueForUser(w, r, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	h.writeIssueVerdicts(w, r, issue)
}

// SetIssueVerdicts is PUT /api/issues/{id}/verdicts. Criteria it does not name
// keep their verdict.
func (h *Handler) SetIssueVerdicts(w http.ResponseWriter, r *http.Request) {
	issue, ok := h.loadIssueForUser(w, r, chi.URLParam(r, "id"))
	if !ok {
		return
	}
	userID, ok := requireUserID(w, r)
	if !ok {
		return
	}
	var req SetIssueVerdictsRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	if len(req.Verdicts) == 0 || len(req.Verdicts) > maxVerdictsPerWrite {
		writeError(w, http.StatusBadRequest, "send between 1 and 100 verdicts")
		return
	}
	for i := range req.Verdicts {
		v := &req.Verdicts[i]
		v.Criterion = strings.TrimSpace(sanitizeNullBytes(v.Criterion))
		v.Note = strings.TrimSpace(sanitizeNullBytes(v.Note))
		if v.Kind == "" {
			v.Kind = verdictCriterion
		}
		if v.Kind == verdictAnnoyance && v.Result == "" {
			v.Result = "unknown"
		}
		switch {
		case v.Criterion == "" || utf8.RuneCountInString(v.Criterion) > maxCriterionRunes:
			writeError(w, http.StatusBadRequest, "criterion must be 1-1000 characters")
			return
		case utf8.RuneCountInString(v.Note) > maxVerdictNoteRunes:
			writeError(w, http.StatusBadRequest, "note must be at most 4000 characters")
			return
		case v.Kind != verdictCriterion && v.Kind != verdictCase && v.Kind != verdictAnnoyance:
			writeError(w, http.StatusBadRequest, "kind must be criterion, case or annoyance")
			return
		case v.Blocking && (v.Kind != verdictCase || v.Result != "fail"):
			writeError(w, http.StatusBadRequest, "only a case that failed can block")
			return
		case v.Result != "pass" && v.Result != "fail" && v.Result != "unknown" && v.Result != "running":
			writeError(w, http.StatusBadRequest, "result must be pass, fail, running or unknown")
			return
		}
	}
	actorType, actorID := h.resolveActor(r, userID, uuidToString(issue.WorkspaceID))
	author, ok := parseUUIDOrBadRequest(w, actorID, "author id")
	if !ok {
		return
	}
	ctx := r.Context()
	fail := func(err error) {
		slog.Warn("set verdicts failed", append(logger.RequestAttrs(r), "error", err)...)
		writeError(w, http.StatusInternalServerError, "failed to record verdicts")
	}
	tx, err := h.TxStarter.Begin(ctx)
	if err != nil {
		fail(err)
		return
	}
	defer tx.Rollback(ctx)
	qtx := h.Queries.WithTx(tx)
	for _, v := range req.Verdicts {
		position := pgtype.Int4{}
		if v.Position != nil {
			position = pgtype.Int4{Int32: max(*v.Position, 0), Valid: true}
		}
		if _, err := qtx.UpsertIssueVerdict(ctx, db.UpsertIssueVerdictParams{
			IssueID: issue.ID, WorkspaceID: issue.WorkspaceID, Criterion: v.Criterion,
			CriterionKey: criterionKey(v.Kind, v.Criterion), Position: position, Result: v.Result, Note: v.Note,
			AuthorType: actorType, AuthorID: author, Kind: v.Kind, Blocking: v.Blocking,
		}); err != nil {
			fail(err)
			return
		}
	}
	if err := tx.Commit(ctx); err != nil {
		fail(err)
		return
	}
	h.publish(protocol.EventVerdictChanged, uuidToString(issue.WorkspaceID), actorType, actorID, map[string]any{
		"issue_id": uuidToString(issue.ID),
	})
	h.writeIssueVerdicts(w, r, issue)
}

// GetWindowCounts is GET /api/window/counts: the numbers beside each mode of
// the app, for the caller.
func (h *Handler) GetWindowCounts(w http.ResponseWriter, r *http.Request) {
	workspaceID := h.resolveWorkspaceID(r)
	wsUUID, ok := parseUUIDOrBadRequest(w, workspaceID, "workspace id")
	if !ok {
		return
	}
	member, ok := h.requireWorkspaceMember(w, r, workspaceID, "workspace not found")
	if !ok {
		return
	}
	hidden, ok := h.requestHiddenProjects(w, r, workspaceID)
	if !ok {
		return
	}
	ctx := r.Context()
	fail := func(err error) {
		slog.Warn("GetWindowCounts failed", append(logger.RequestAttrs(r), "error", err)...)
		writeError(w, http.StatusInternalServerError, "failed to count")
	}
	catalog, err := h.workflowStatusCatalog(ctx, h.Queries, wsUUID)
	if err != nil {
		fail(err)
		return
	}
	terminal, started := []string{}, []string{}
	for key, entry := range catalog {
		switch entry.Category {
		case issuestatus.CategoryDone, issuestatus.CategoryClosed:
			terminal = append(terminal, key)
		case issuestatus.CategoryStarted:
			started = append(started, key)
		}
	}
	var waiting, toReview, openTasks, working int
	err = h.DB.QueryRow(ctx, `
WITH visible AS MATERIALIZED (
    SELECT i.id, i.status, i.assignee_type, i.assignee_id, i.creator_type, i.creator_id, i.requester_user_id
    FROM issue i
    WHERE i.workspace_id = $1 AND i.triage_state IS NULL
      AND NOT (i.status = ANY($3::text[]))
      AND NOT (COALESCE(i.project_id, '00000000-0000-0000-0000-000000000000'::uuid) = ANY($5::uuid[]))
),
mine AS (
    SELECT id FROM visible
    WHERE (assignee_type = 'member' AND assignee_id = $2)
       OR (creator_type = 'member' AND creator_id = $2)
       OR requester_user_id = $2
),
waiting AS (
    SELECT id FROM visible WHERE assignee_type = 'member' AND assignee_id = $2 AND status = ANY($4::text[])
    UNION
    SELECT c.issue_id FROM comment c JOIN mine m ON m.id = c.issue_id
    WHERE c.workspace_id = $1 AND c.question IS NOT NULL AND c.question_answered_at IS NULL AND c.deleted_at IS NULL
    UNION
    SELECT a.issue_id FROM app_action_request a JOIN visible v ON v.id = a.issue_id
    WHERE a.workspace_id = $1 AND a.status = 'pending' AND a.expires_at > now() AND a.approver_user_id = $2
    UNION
    SELECT w.issue_id FROM issue_workflow_state w JOIN visible v ON v.id = w.issue_id
    WHERE w.workspace_id = $1 AND w.hold_reason <> '' AND w.hold_person_id = $2
)
SELECT
    (SELECT COUNT(*)::int FROM waiting),
    (SELECT COUNT(*)::int FROM (
        SELECT pr.id FROM mine m
        JOIN issue_pull_request l ON l.issue_id = m.id
        JOIN github_pull_request pr ON pr.id = l.pull_request_id
        WHERE pr.workspace_id = $1 AND pr.state = 'open'
        UNION
        SELECT pr.id FROM mine m
        JOIN issue_vcs_pull_request l ON l.issue_id = m.id
        JOIN vcs_pull_request pr ON pr.id = l.pull_request_id
        WHERE pr.workspace_id = $1 AND pr.state = 'open'
    ) reviews),
    (SELECT COUNT(*)::int FROM visible),
    (SELECT COUNT(DISTINCT q.issue_id)::int FROM agent_task_queue q
     JOIN visible v ON v.id = q.issue_id
     WHERE q.status IN ('running', 'dispatched'))`,
		wsUUID, member.UserID, terminal, started, hidden.IDs()).Scan(&waiting, &toReview, &openTasks, &working)
	if err != nil {
		fail(err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"waiting": waiting, "to_review": toReview, "open_tasks": openTasks, "working": working,
	})
}

type cardHold struct {
	Reason     string  `json:"reason"`
	StatusKey  string  `json:"status_key"`
	Returns    int32   `json:"returns"`
	MaxReturns int32   `json:"max_returns"`
	Since      string  `json:"since"`
	PersonID   *string `json:"person_id"`
}

type cardQuestion struct {
	CommentID  string `json:"comment_id"`
	Title      string `json:"title"`
	AuthorType string `json:"author_type"`
	AuthorID   string `json:"author_id"`
	CreatedAt  string `json:"created_at"`
}

type cardPullRequests struct {
	Open             int      `json:"open"`
	Merged           int      `json:"merged"`
	Total            int      `json:"total"`
	ChecksTotal      int      `json:"checks_total"`
	ChecksPassed     int      `json:"checks_passed"`
	ChecksFailed     int      `json:"checks_failed"`
	ChecksRunning    int      `json:"checks_running"`
	FailedCheckNames []string `json:"failed_check_names"`
	MergedAt         *string  `json:"merged_at"`
}

type cardVerdicts struct {
	Total int `json:"total"`
	Pass  int `json:"pass"`
	Fail  int `json:"fail"`
}

type cardRun struct {
	State   string  `json:"state"`
	AgentID *string `json:"agent_id"`
	Since   string  `json:"since"`
}

type cardFacts struct {
	IssueID string    `json:"issue_id"`
	LaneKey *string   `json:"lane_key"`
	Hold    *cardHold `json:"hold"`
	// ReturnsSince is when a person last let the task go: the returns limit
	// counts from there. Null when nobody did.
	ReturnsSince *string           `json:"returns_since"`
	Question     *cardQuestion     `json:"question"`
	PullRequests *cardPullRequests `json:"pull_requests"`
	Verdicts     *cardVerdicts     `json:"verdicts"`
	Run          *cardRun          `json:"run"`
	// SourceIssueID is the task this one was continued from, when the caller
	// can see it. Lists do not carry the source context.
	SourceIssueID *string `json:"source_issue_id"`
}

// GetIssueCardFacts is POST /api/issues/card-facts: what the cards of many
// tasks show, read at once. Tasks the caller cannot see are left out.
func (h *Handler) GetIssueCardFacts(w http.ResponseWriter, r *http.Request) {
	var req struct {
		IssueIDs []string `json:"issue_ids"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<16)).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request body")
		return
	}
	if len(req.IssueIDs) > maxCardFactIssues {
		writeError(w, http.StatusBadRequest, "ask for at most 200 issues at once")
		return
	}
	ids, ok := parseUUIDSliceOrBadRequest(w, req.IssueIDs, "issue_ids")
	if !ok {
		return
	}
	fc, ok := h.loadFactoryContext(w, r)
	if !ok {
		return
	}
	if len(ids) == 0 {
		writeJSON(w, http.StatusOK, map[string]any{"facts": []cardFacts{}})
		return
	}
	facts, err := h.readCardFacts(r.Context(), fc, ids)
	if err != nil {
		slog.Warn("GetIssueCardFacts failed", append(logger.RequestAttrs(r), "error", err)...)
		writeError(w, http.StatusInternalServerError, "failed to read the cards")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"facts": facts})
}

func (h *Handler) readCardFacts(ctx context.Context, fc factoryContext, ids []pgtype.UUID) ([]*cardFacts, error) {
	states, err := h.readTaskStates(ctx, taskScope{
		workspaceID: fc.workspaceID, hidden: fc.hidden, terminal: fc.terminal, personSteps: []string{}, ids: ids,
	})
	if err != nil {
		return nil, err
	}
	out := make([]*cardFacts, len(states))
	byID := make(map[[16]byte]*cardFacts, len(states))
	visible := make([]pgtype.UUID, len(states))
	judge := fc.judge()
	for i, t := range states {
		_, state, _ := judge.task(t)
		out[i] = &cardFacts{IssueID: uuidToString(t.ID)}
		if state != taskStateIdle {
			out[i].Run = &cardRun{State: state, AgentID: uuidToPtr(t.RunningAgent), Since: t.EnteredAt.UTC().Format(time.RFC3339Nano)}
		}
		byID[t.ID.Bytes] = out[i]
		visible[i] = t.ID
	}
	if len(visible) == 0 {
		return out, nil
	}
	// each reads one batch query, a row per task or per pull request.
	each := func(query string, scan func(pgx.Rows) error, args ...any) error {
		rows, err := h.DB.Query(ctx, query, args...)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			if err := scan(rows); err != nil {
				return err
			}
		}
		return rows.Err()
	}

	err = each(`SELECT id, lane_key FROM issue WHERE workspace_id = $1 AND id = ANY($2::uuid[])`, func(rows pgx.Rows) error {
		var id pgtype.UUID
		var lane pgtype.Text
		if err := rows.Scan(&id, &lane); err != nil {
			return err
		}
		byID[id.Bytes].LaneKey = textToPtr(lane)
		return nil
	}, fc.workspaceID, visible)
	if err != nil {
		return nil, err
	}

	err = each(`
SELECT DISTINCT ON (link.issue_id) link.issue_id, s.id
FROM (
    SELECT issue_id, source_issue_id, 0 AS rank, attached_at AS at
    FROM issue_source_context
    WHERE workspace_id = $1 AND issue_id = ANY($2::uuid[]) AND state = 'attached'
    UNION ALL
    -- Passed on from another studio. A question goes back to where the task came from.
    SELECT target_issue_id, source_issue_id, 1, created_at
    FROM issue_handoff
    WHERE workspace_id = $1 AND target_issue_id = ANY($2::uuid[]) AND kind <> 'question'
) link
JOIN issue s ON s.id = link.source_issue_id AND s.workspace_id = $1
WHERE `+hiddenProjectPredicate("s.project_id", "$3")+`
ORDER BY link.issue_id, link.rank, link.at, s.id`, func(rows pgx.Rows) error {
		var id, source pgtype.UUID
		if err := rows.Scan(&id, &source); err != nil {
			return err
		}
		byID[id.Bytes].SourceIssueID = uuidToPtr(source)
		return nil
	}, fc.workspaceID, visible, fc.hidden.IDs())
	if err != nil {
		return nil, err
	}

	// When the run behind the state began.
	err = each(`
SELECT DISTINCT ON (q.issue_id) q.issue_id, q.agent_id, COALESCE(q.started_at, q.completed_at, q.created_at)
FROM agent_task_queue q
WHERE q.issue_id = ANY($1::uuid[])
ORDER BY q.issue_id, q.created_at DESC, q.id DESC`, func(rows pgx.Rows) error {
		var id, agent pgtype.UUID
		var since pgtype.Timestamptz
		if err := rows.Scan(&id, &agent, &since); err != nil {
			return err
		}
		run := byID[id.Bytes].Run
		if run == nil || run.State == taskStateWaits {
			return nil
		}
		if run.AgentID == nil {
			run.AgentID = uuidToPtr(agent)
		}
		run.Since = timestampToString(since)
		return nil
	}, visible)
	if err != nil {
		return nil, err
	}

	err = each(`
SELECT issue_id, hold_reason, hold_status_key, hold_returns, hold_max_returns, hold_person_id, held_at, released_at
FROM issue_workflow_state
WHERE workspace_id = $1 AND issue_id = ANY($2::uuid[]) AND (hold_reason <> '' OR released_at IS NOT NULL)`, func(rows pgx.Rows) error {
		var id, person pgtype.UUID
		var hold cardHold
		var held, released pgtype.Timestamptz
		if err := rows.Scan(&id, &hold.Reason, &hold.StatusKey, &hold.Returns, &hold.MaxReturns, &person, &held, &released); err != nil {
			return err
		}
		if released.Valid {
			// Full precision: moves are compared with it.
			since := released.Time.UTC().Format(time.RFC3339Nano)
			byID[id.Bytes].ReturnsSince = &since
		}
		if hold.Reason == "" {
			return nil
		}
		hold.PersonID, hold.Since = uuidToPtr(person), timestampToString(held)
		byID[id.Bytes].Hold = &hold
		return nil
	}, fc.workspaceID, visible)
	if err != nil {
		return nil, err
	}

	err = each(`
SELECT DISTINCT ON (c.issue_id) c.issue_id, c.id, c.content, c.author_type, c.author_id, c.created_at
FROM comment c
WHERE c.workspace_id = $1 AND c.issue_id = ANY($2::uuid[])
  AND c.question IS NOT NULL AND c.question_answered_at IS NULL AND c.deleted_at IS NULL
ORDER BY c.issue_id, c.created_at DESC`, func(rows pgx.Rows) error {
		var id, comment, author pgtype.UUID
		var content, authorType string
		var created pgtype.Timestamptz
		if err := rows.Scan(&id, &comment, &content, &authorType, &author, &created); err != nil {
			return err
		}
		byID[id.Bytes].Question = &cardQuestion{
			CommentID: uuidToString(comment), Title: firstLineOf(content, 200),
			AuthorType: authorType, AuthorID: uuidToString(author), CreatedAt: timestampToString(created),
		}
		return nil
	}, fc.workspaceID, visible)
	if err != nil {
		return nil, err
	}

	err = each(`
SELECT issue_id, COUNT(*)::int,
       COUNT(*) FILTER (WHERE result = 'pass')::int,
       COUNT(*) FILTER (WHERE result = 'fail')::int
FROM issue_verdict
WHERE workspace_id = $1 AND issue_id = ANY($2::uuid[]) AND kind = 'criterion'
GROUP BY issue_id`, func(rows pgx.Rows) error {
		var id pgtype.UUID
		var v cardVerdicts
		if err := rows.Scan(&id, &v.Total, &v.Pass, &v.Fail); err != nil {
			return err
		}
		byID[id.Bytes].Verdicts = &v
		return nil
	}, fc.workspaceID, visible)
	if err != nil {
		return nil, err
	}

	// One row per linked pull request, of either source, with the checks of
	// its current head.
	err = each(`
SELECT l.issue_id, pr.state, pr.merged_at,
       COALESCE(c.total, 0), COALESCE(c.passed, 0), COALESCE(c.failed, 0), COALESCE(c.running, 0),
       COALESCE(c.names, '{}')
FROM issue_pull_request l
JOIN github_pull_request pr ON pr.id = l.pull_request_id AND pr.workspace_id = $1
LEFT JOIN LATERAL (
    SELECT COUNT(*)::int AS total,
           COUNT(*) FILTER (WHERE cr.status = 'completed' AND cr.conclusion IN ('success', 'neutral', 'skipped'))::int AS passed,
           COUNT(*) FILTER (WHERE cr.status = 'completed' AND cr.conclusion IN
               ('failure', 'cancelled', 'timed_out', 'action_required', 'startup_failure', 'stale', 'error'))::int AS failed,
           COUNT(*) FILTER (WHERE cr.status <> 'completed' OR cr.conclusion IS NULL)::int AS running,
           array_agg(cr.name) FILTER (WHERE cr.status = 'completed' AND cr.conclusion IN
               ('failure', 'cancelled', 'timed_out', 'action_required', 'startup_failure', 'stale', 'error'))::text[] AS names
    FROM github_pull_request_check_run cr
    WHERE cr.pr_id = pr.id AND cr.head_sha = pr.snapshot_head_sha AND pr.snapshot_head_sha <> ''
) c ON true
WHERE l.issue_id = ANY($2::uuid[])
UNION ALL
SELECT l.issue_id, pr.state, pr.merged_at,
       COALESCE(c.total, 0), COALESCE(c.passed, 0), COALESCE(c.failed, 0), COALESCE(c.running, 0),
       COALESCE(c.names, '{}')
FROM issue_vcs_pull_request l
JOIN vcs_pull_request pr ON pr.id = l.pull_request_id AND pr.workspace_id = $1
LEFT JOIN LATERAL (
    SELECT COUNT(*)::int AS total,
           COUNT(*) FILTER (WHERE cs.state = 'passed')::int AS passed,
           COUNT(*) FILTER (WHERE cs.state = 'failed')::int AS failed,
           COUNT(*) FILTER (WHERE cs.state = 'pending')::int AS running,
           array_agg(cs.context) FILTER (WHERE cs.state = 'failed')::text[] AS names
    FROM vcs_commit_status cs
    WHERE cs.connection_id = pr.connection_id AND cs.sha = pr.head_sha AND pr.head_sha <> ''
) c ON true
WHERE l.issue_id = ANY($2::uuid[])`, func(rows pgx.Rows) error {
		var id pgtype.UUID
		var state string
		var merged pgtype.Timestamptz
		var total, passed, failed, running int
		var names []string
		if err := rows.Scan(&id, &state, &merged, &total, &passed, &failed, &running, &names); err != nil {
			return err
		}
		card := byID[id.Bytes]
		if card.PullRequests == nil {
			card.PullRequests = &cardPullRequests{FailedCheckNames: []string{}}
		}
		p := card.PullRequests
		p.Total++
		switch state {
		case "open", "draft":
			p.Open++
			p.ChecksTotal += total
			p.ChecksPassed += passed
			p.ChecksFailed += failed
			p.ChecksRunning += running
			for _, name := range names {
				if !slices.Contains(p.FailedCheckNames, name) {
					p.FailedCheckNames = append(p.FailedCheckNames, name)
				}
			}
		case "merged":
			p.Merged++
			if at := timestampToPtr(merged); at != nil && (p.MergedAt == nil || *at > *p.MergedAt) {
				p.MergedAt = at
			}
		}
		return nil
	}, fc.workspaceID, visible)
	if err != nil {
		return nil, err
	}
	return out, nil
}

// firstLineOf is the first non-empty line of text, cut to limit characters.
func firstLineOf(text string, limit int) string {
	for _, line := range strings.Split(text, "\n") {
		if line = strings.TrimSpace(line); line == "" {
			continue
		}
		if runes := []rune(line); len(runes) > limit {
			return string(runes[:limit-1]) + "…"
		}
		return line
	}
	return ""
}
