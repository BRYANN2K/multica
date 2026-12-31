package handler

import (
	"cmp"
	"context"
	"encoding/base64"
	"fmt"
	"log/slog"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/multica-ai/multica/server/internal/issuestatus"
	"github.com/multica-ai/multica/server/internal/issueworkflow"
	"github.com/multica-ai/multica/server/internal/logger"
	"github.com/multica-ai/multica/server/internal/projectaccess"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
)

// The live view of workflows: where every task stands. One query reads the
// state of the tasks in scope; counting and paging happen here, and the
// details of only the tasks shown are read after.

// Task states, in the order they need eyes.
const (
	taskStateFailed  = "failed"
	taskStateWaits   = "waits"
	taskStateWorking = "working"
	taskStateQueued  = "queued"
	taskStateIdle    = "idle"
)

var taskStates = []string{taskStateFailed, taskStateWaits, taskStateWorking, taskStateQueued, taskStateIdle}

func taskStateRank(state string) int {
	if i := slices.Index(taskStates, state); i >= 0 {
		return i
	}
	return len(taskStates)
}

const (
	defaultLiveDays     = 30
	maxLiveDays         = 365
	defaultTasksPerStep = 20
	maxTasksPerStep     = 100
	defaultTaskPage     = 50
	maxTaskPage         = 200
	// A median of fewer stays says little.
	minPassagesForMedian = 3
)

type factoryTaskResponse struct {
	ID             string  `json:"id"`
	Identifier     string  `json:"identifier"`
	Title          string  `json:"title"`
	ProjectID      *string `json:"project_id"`
	StatusKey      string  `json:"status_key"`
	LaneKey        *string `json:"lane_key"`
	State          string  `json:"state"`
	AssigneeType   *string `json:"assignee_type"`
	AssigneeID     *string `json:"assignee_id"`
	RunningAgentID *string `json:"running_agent_id"`
	EnteredAt      string  `json:"entered_at"`
	Returns        int     `json:"returns"`
}

type factoryStepLiveResponse struct {
	StatusKey     string                `json:"status_key"`
	Total         int                   `json:"total"`
	ByState       map[string]int        `json:"by_state"`
	MedianSeconds *float64              `json:"median_seconds"`
	Passages      int                   `json:"passages"`
	Returns       int                   `json:"returns"`
	AgentIDs      []string              `json:"agent_ids"`
	Tasks         []factoryTaskResponse `json:"tasks"`
}

// taskStateRow is one task in scope with its state.
type taskStateRow struct {
	ID           pgtype.UUID
	ProjectID    pgtype.UUID
	WorkflowID   pgtype.UUID
	Status       string
	State        string
	EnteredAt    time.Time
	RunningAgent pgtype.UUID
}

// taskScope selects the tasks a live read covers.
type taskScope struct {
	workspaceID pgtype.UUID
	hidden      projectaccess.Hidden
	// workflow, when set, keeps the tasks that follow it: those carrying it,
	// and those of its projects that carry no other known workflow.
	workflow      pgtype.UUID
	knownIDs      []pgtype.UUID
	projectIDs    []pgtype.UUID
	withNoProject bool
	// Optional filters.
	ids      []pgtype.UUID
	project  pgtype.UUID
	status   string
	search   string
	terminal []string
	// personSteps are statuses whose step waits for a person.
	personSteps []string
}

// readTaskStates reads the state of every task in scope. State, first match:
// failed (the last run failed and nothing happened since), waits (an open
// question, an approval, a hold, or a person's step), working, queued, idle.
// A finished or cancelled task is idle.
func (h *Handler) readTaskStates(ctx context.Context, scope taskScope) ([]taskStateRow, error) {
	args := []any{scope.workspaceID, scope.terminal, scope.personSteps}
	arg := func(v any) string {
		args = append(args, v)
		return "$" + strconv.Itoa(len(args))
	}
	where := []string{"i.workspace_id = $1", "i.triage_state IS NULL"}
	if hidden := scope.hidden.Param(); hidden != nil {
		where = append(where, "NOT (COALESCE(i.project_id, '00000000-0000-0000-0000-000000000000'::uuid) = ANY("+arg(hidden)+"::uuid[]))")
	}
	if scope.workflow.Valid {
		own := arg(scope.workflow)
		known := arg(scope.knownIDs)
		projects := "i.project_id = ANY(" + arg(scope.projectIDs) + "::uuid[])"
		if scope.withNoProject {
			projects = "(" + projects + " OR i.project_id IS NULL)"
		}
		where = append(where, "(i.workflow_id = "+own+"::uuid OR ((i.workflow_id IS NULL OR NOT (i.workflow_id = ANY("+known+"::uuid[]))) AND "+projects+"))")
	}
	if scope.ids != nil {
		where = append(where, "i.id = ANY("+arg(scope.ids)+"::uuid[])")
	}
	if scope.project.Valid {
		where = append(where, "i.project_id = "+arg(scope.project)+"::uuid")
	}
	if scope.status != "" {
		where = append(where, "i.status = "+arg(scope.status)+"::text")
	}
	if scope.search != "" {
		pattern := arg("%" + escapeLike(strings.ToLower(scope.search)) + "%")
		clause := "LOWER(i.title) LIKE " + pattern
		if number, ok := identifierNumber(scope.search); ok {
			clause = "(" + clause + " OR i.number = " + arg(number) + "::int)"
		}
		where = append(where, clause)
	}

	query := `
WITH scope AS MATERIALIZED (
    SELECT i.id, i.project_id, i.workflow_id, i.status, i.status_changed_at
    FROM issue i
    WHERE ` + strings.Join(where, " AND ") + `
),
active AS (
    SELECT q.issue_id,
           bool_or(q.status IN ('running', 'dispatched')) AS working,
           (array_agg(q.agent_id) FILTER (WHERE q.status IN ('running', 'dispatched')))[1] AS running_agent_id
    FROM agent_task_queue q
    JOIN scope s ON s.id = q.issue_id
    WHERE q.status IN ('queued', 'deferred', 'dispatched', 'running', 'waiting_local_directory')
    GROUP BY q.issue_id
),
asked AS (
    SELECT c.issue_id FROM comment c
    WHERE c.workspace_id = $1 AND c.question IS NOT NULL AND c.question_answered_at IS NULL AND c.deleted_at IS NULL
    UNION
    SELECT a.issue_id FROM app_action_request a
    WHERE a.workspace_id = $1 AND a.status = 'pending' AND a.issue_id IS NOT NULL AND a.expires_at > now()
    UNION
    SELECT w.issue_id FROM issue_workflow_state w
    WHERE w.workspace_id = $1 AND w.hold_reason <> ''
)
SELECT s.id, s.project_id, s.workflow_id, s.status, s.status_changed_at, active.running_agent_id,
       CASE
           WHEN s.status = ANY($2::text[]) THEN 'idle'
           WHEN last.status = 'failed' AND last.completed_at >= s.status_changed_at THEN 'failed'
           WHEN asked.issue_id IS NOT NULL OR s.status = ANY($3::text[]) THEN 'waits'
           WHEN active.working THEN 'working'
           WHEN active.issue_id IS NOT NULL THEN 'queued'
           ELSE 'idle'
       END AS state
FROM scope s
LEFT JOIN active ON active.issue_id = s.id
LEFT JOIN asked ON asked.issue_id = s.id
LEFT JOIN LATERAL (
    SELECT q.status, q.completed_at FROM agent_task_queue q
    WHERE q.issue_id = s.id
    ORDER BY q.created_at DESC, q.id DESC
    LIMIT 1
) last ON NOT (s.status = ANY($2::text[]))`

	rows, err := h.DB.Query(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("read task states: %w", err)
	}
	defer rows.Close()
	out := []taskStateRow{}
	for rows.Next() {
		var row taskStateRow
		var entered pgtype.Timestamptz
		if err := rows.Scan(&row.ID, &row.ProjectID, &row.WorkflowID, &row.Status, &entered, &row.RunningAgent, &row.State); err != nil {
			return nil, fmt.Errorf("scan task state: %w", err)
		}
		row.EnteredAt = entered.Time
		out = append(out, row)
	}
	return out, rows.Err()
}

// identifierNumber reads the number of "ABC-12", "#12" or "12".
func identifierNumber(q string) (int32, bool) {
	q = strings.TrimPrefix(strings.TrimSpace(q), "#")
	if i := strings.LastIndexByte(q, '-'); i >= 0 {
		q = q[i+1:]
	}
	n, err := strconv.ParseInt(q, 10, 32)
	return int32(n), err == nil && n > 0
}

// compareTaskRows orders tasks by what needs eyes first, then the oldest.
func compareTaskRows(a, b taskStateRow) int {
	return cmp.Or(
		cmp.Compare(taskStateRank(a.State), taskStateRank(b.State)),
		a.EnteredAt.Compare(b.EnteredAt),
		slices.Compare(a.ID.Bytes[:], b.ID.Bytes[:]),
	)
}

// factoryTasks reads what a card of each row shows, in the rows' order.
func (h *Handler) factoryTasks(ctx context.Context, wsUUID pgtype.UUID, rows []taskStateRow, def issueworkflow.Definition) ([]factoryTaskResponse, error) {
	out := make([]factoryTaskResponse, 0, len(rows))
	if len(rows) == 0 {
		return out, nil
	}
	ids := make([]pgtype.UUID, len(rows))
	for i, row := range rows {
		ids[i] = row.ID
	}
	details, err := h.DB.Query(ctx, `
SELECT i.id, i.number, i.title, i.lane_key, i.assignee_type, i.assignee_id,
       ARRAY(SELECT p.from_status_key FROM issue_step_passage p
             WHERE p.issue_id = i.id AND p.status_key = i.status)::text[]
FROM issue i
WHERE i.workspace_id = $1 AND i.id = ANY($2::uuid[])`, wsUUID, ids)
	if err != nil {
		return nil, fmt.Errorf("read task details: %w", err)
	}
	defer details.Close()
	type detail struct {
		number       int32
		title        string
		lane         pgtype.Text
		assigneeType pgtype.Text
		assigneeID   pgtype.UUID
		from         []string
	}
	byID := make(map[[16]byte]detail, len(ids))
	for details.Next() {
		var id pgtype.UUID
		var d detail
		if err := details.Scan(&id, &d.number, &d.title, &d.lane, &d.assigneeType, &d.assigneeID, &d.from); err != nil {
			return nil, fmt.Errorf("scan task details: %w", err)
		}
		byID[id.Bytes] = d
	}
	if err := details.Err(); err != nil {
		return nil, err
	}
	prefix := h.getIssuePrefix(ctx, wsUUID)
	order := def.Order()
	for _, row := range rows {
		d, ok := byID[row.ID.Bytes]
		if !ok {
			continue
		}
		returns := 0
		for _, from := range d.from {
			if at, listed := order[from]; listed && isReturn(from, at, order[row.Status]) {
				returns++
			}
		}
		out = append(out, factoryTaskResponse{
			ID:             uuidToString(row.ID),
			Identifier:     prefix + "-" + strconv.Itoa(int(d.number)),
			Title:          d.title,
			ProjectID:      uuidToPtr(row.ProjectID),
			StatusKey:      row.Status,
			LaneKey:        textToPtr(d.lane),
			State:          row.State,
			AssigneeType:   textToPtr(d.assigneeType),
			AssigneeID:     uuidToPtr(d.assigneeID),
			RunningAgentID: uuidToPtr(row.RunningAgent),
			EnteredAt:      row.EnteredAt.UTC().Format(time.RFC3339Nano),
			Returns:        returns,
		})
	}
	return out, nil
}

// isReturn reports whether entering the step at position to from the status
// from at position at is coming back.
func isReturn(from string, at, to int) bool {
	switch from {
	case issuestatus.Blocked, issuestatus.Done, issuestatus.Cancelled:
		return false
	}
	return at > to
}

// factoryContext is what live reads of one workspace share.
type factoryContext struct {
	workspaceID pgtype.UUID
	hidden      projectaccess.Hidden
	workflows   []db.IssueWorkflow
	byWorkflow  map[string][]string
	terminal    []string
}

func (h *Handler) loadFactoryContext(w http.ResponseWriter, r *http.Request) (factoryContext, bool) {
	var fc factoryContext
	workspaceID := h.resolveWorkspaceID(r)
	wsUUID, ok := parseUUIDOrBadRequest(w, workspaceID, "workspace id")
	if !ok {
		return fc, false
	}
	if _, ok := h.requireWorkspaceMember(w, r, workspaceID, "workspace not found"); !ok {
		return fc, false
	}
	hidden, ok := h.requestHiddenProjects(w, r, workspaceID)
	if !ok {
		return fc, false
	}
	fail := func(err error) (factoryContext, bool) {
		slog.Warn("factory read failed", append(logger.RequestAttrs(r), "error", err)...)
		writeError(w, http.StatusInternalServerError, "failed to read the workflows")
		return fc, false
	}
	ctx := r.Context()
	if _, err := issueworkflow.EnsureDefault(ctx, h.Queries, wsUUID); err != nil {
		return fail(err)
	}
	rows, err := h.Queries.ListIssueWorkflows(ctx, wsUUID)
	if err != nil {
		return fail(err)
	}
	byWorkflow, err := h.projectIDsByWorkflow(ctx, wsUUID, rows, func(p db.Project) bool { return hidden.CanSeeProject(p.ID) })
	if err != nil {
		return fail(err)
	}
	catalog, err := h.workflowStatusCatalog(ctx, h.Queries, wsUUID)
	if err != nil {
		return fail(err)
	}
	fc = factoryContext{workspaceID: wsUUID, hidden: hidden, workflows: rows, byWorkflow: byWorkflow, terminal: []string{}}
	for key, entry := range catalog {
		if entry.Category == issuestatus.CategoryDone || entry.Category == issuestatus.CategoryClosed {
			fc.terminal = append(fc.terminal, key)
		}
	}
	return fc, true
}

// scopeFor is the scope of one workflow's tasks.
func (fc factoryContext) scopeFor(row db.IssueWorkflow, def issueworkflow.Definition) taskScope {
	scope := taskScope{
		workspaceID: fc.workspaceID, hidden: fc.hidden, terminal: fc.terminal,
		workflow: row.ID, withNoProject: row.IsDefault,
		knownIDs: []pgtype.UUID{}, projectIDs: []pgtype.UUID{}, personSteps: personSteps(def),
	}
	for _, w := range fc.workflows {
		scope.knownIDs = append(scope.knownIDs, w.ID)
	}
	for _, id := range fc.byWorkflow[uuidToString(row.ID)] {
		if uuid, err := parseUUIDString(id); err == nil {
			scope.projectIDs = append(scope.projectIDs, uuid)
		}
	}
	return scope
}

func personSteps(def issueworkflow.Definition) []string {
	keys := []string{}
	for _, s := range def.Steps {
		switch s.Handler.Type {
		case issueworkflow.HandlerMember, issueworkflow.HandlerProjectLead, issueworkflow.HandlerCreator:
			keys = append(keys, s.StatusKey)
		}
	}
	return keys
}

// factoryWorkflow resolves the workflow in the path among the context's.
func (fc factoryContext) factoryWorkflow(w http.ResponseWriter, r *http.Request) (db.IssueWorkflow, issueworkflow.Definition, bool) {
	id, ok := parseUUIDOrBadRequest(w, chi.URLParam(r, "id"), "workflow id")
	if !ok {
		return db.IssueWorkflow{}, issueworkflow.Definition{}, false
	}
	for _, row := range fc.workflows {
		if row.ID != id {
			continue
		}
		def, err := issueworkflow.Decode(row)
		if err != nil {
			writeError(w, http.StatusInternalServerError, "failed to read workflow")
			return db.IssueWorkflow{}, issueworkflow.Definition{}, false
		}
		return row, def, true
	}
	writeErrorCode(w, http.StatusNotFound, "workflow_not_found", "workflow not found")
	return db.IssueWorkflow{}, issueworkflow.Definition{}, false
}

// queryInt reads a bounded integer parameter; absent or malformed is fallback.
func queryInt(r *http.Request, name string, fallback, low, high int) int {
	v, err := strconv.Atoi(r.URL.Query().Get(name))
	if err != nil {
		return fallback
	}
	return min(max(v, low), high)
}

func optionalProject(w http.ResponseWriter, r *http.Request) (pgtype.UUID, bool) {
	raw := r.URL.Query().Get("project_id")
	if raw == "" {
		return pgtype.UUID{}, true
	}
	return parseUUIDOrBadRequest(w, raw, "project_id")
}

type stepStats struct {
	passages int
	returns  int
	median   *float64
}

// readStepStats reads how long tasks stayed on each step and how often they
// came back, over the window.
func (h *Handler) readStepStats(ctx context.Context, wsUUID pgtype.UUID, ids []pgtype.UUID, since time.Time, order map[string]int) (map[string]*stepStats, error) {
	stats := map[string]*stepStats{}
	at := func(key string) *stepStats {
		if stats[key] == nil {
			stats[key] = &stepStats{}
		}
		return stats[key]
	}
	if len(ids) == 0 {
		return stats, nil
	}
	rows, err := h.DB.Query(ctx, `
SELECT status_key, from_status_key, COUNT(*)::int
FROM issue_step_passage
WHERE workspace_id = $1 AND entered_at >= $2 AND issue_id = ANY($3::uuid[])
GROUP BY status_key, from_status_key`, wsUUID, since, ids)
	if err != nil {
		return nil, fmt.Errorf("read passages: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var status, from string
		var n int
		if err := rows.Scan(&status, &from, &n); err != nil {
			return nil, err
		}
		s := at(status)
		s.passages += n
		fromAt, fromListed := order[from]
		to, listed := order[status]
		if fromListed && listed && isReturn(from, fromAt, to) {
			s.returns += n
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	medians, err := h.DB.Query(ctx, `
SELECT status_key, percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM left_at - entered_at))::float8
FROM issue_step_passage
WHERE workspace_id = $1 AND entered_at >= $2 AND left_at IS NOT NULL AND issue_id = ANY($3::uuid[])
GROUP BY status_key
HAVING COUNT(*) >= $4`, wsUUID, since, ids, minPassagesForMedian)
	if err != nil {
		return nil, fmt.Errorf("read step medians: %w", err)
	}
	defer medians.Close()
	for medians.Next() {
		var status string
		var median float64
		if err := medians.Scan(&status, &median); err != nil {
			return nil, err
		}
		at(status).median = &median
	}
	return stats, medians.Err()
}

func emptyByState() map[string]int {
	out := make(map[string]int, len(taskStates))
	for _, s := range taskStates {
		out[s] = 0
	}
	return out
}

// GetFactoryLive is GET /api/issue-workflows/{id}/live.
func (h *Handler) GetFactoryLive(w http.ResponseWriter, r *http.Request) {
	fc, ok := h.loadFactoryContext(w, r)
	if !ok {
		return
	}
	row, def, ok := fc.factoryWorkflow(w, r)
	if !ok {
		return
	}
	project, ok := optionalProject(w, r)
	if !ok {
		return
	}
	days := queryInt(r, "days", defaultLiveDays, 1, maxLiveDays)
	perStep := queryInt(r, "per_step", defaultTasksPerStep, 0, maxTasksPerStep)
	scope := fc.scopeFor(row, def)
	scope.project = project

	fail := func(err error) {
		slog.Warn("GetFactoryLive failed", append(logger.RequestAttrs(r), "error", err)...)
		writeError(w, http.StatusInternalServerError, "failed to read the workflow's tasks")
	}
	ctx := r.Context()
	tasks, err := h.readTaskStates(ctx, scope)
	if err != nil {
		fail(err)
		return
	}
	slices.SortFunc(tasks, compareTaskRows)

	order := def.Order()
	steps := make([]factoryStepLiveResponse, len(def.Steps))
	for i, s := range def.Steps {
		steps[i] = factoryStepLiveResponse{StatusKey: s.StatusKey, ByState: emptyByState(), AgentIDs: []string{}}
	}
	lost := 0
	shown := []taskStateRow{}
	ids := make([]pgtype.UUID, 0, len(tasks))
	kept := make([]int, len(steps))
	for _, t := range tasks {
		ids = append(ids, t.ID)
		i, listed := order[t.Status]
		if !listed {
			lost++
			continue
		}
		steps[i].Total++
		steps[i].ByState[t.State]++
		if t.RunningAgent.Valid {
			if agent := uuidToString(t.RunningAgent); !slices.Contains(steps[i].AgentIDs, agent) {
				steps[i].AgentIDs = append(steps[i].AgentIDs, agent)
			}
		}
		if kept[i] < perStep {
			kept[i]++
			shown = append(shown, t)
		}
	}
	since := time.Now().Add(-time.Duration(days) * 24 * time.Hour)
	stats, err := h.readStepStats(ctx, fc.workspaceID, ids, since, order)
	if err != nil {
		fail(err)
		return
	}
	cards, err := h.factoryTasks(ctx, fc.workspaceID, shown, def)
	if err != nil {
		fail(err)
		return
	}
	for i := range steps {
		steps[i].Tasks = []factoryTaskResponse{}
		if s := stats[steps[i].StatusKey]; s != nil {
			steps[i].Passages, steps[i].Returns, steps[i].MedianSeconds = s.passages, s.returns, s.median
		}
	}
	for _, card := range cards {
		i := order[card.StatusKey]
		steps[i].Tasks = append(steps[i].Tasks, card)
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"workflow_id":  uuidToString(row.ID),
		"steps":        steps,
		"lost":         lost,
		"days":         days,
		"generated_at": time.Now().UTC().Format(time.RFC3339Nano),
	})
}

// A cursor names the last task of the page by the values the list is ordered
// by, so a page stays right while tasks move.
func encodeTaskCursor(row taskStateRow) string {
	raw := fmt.Sprintf("%d|%d|%s", taskStateRank(row.State), row.EnteredAt.UnixNano(), uuidToString(row.ID))
	return base64.RawURLEncoding.EncodeToString([]byte(raw))
}

func decodeTaskCursor(cursor string) (taskStateRow, bool) {
	raw, err := base64.RawURLEncoding.DecodeString(cursor)
	if err != nil {
		return taskStateRow{}, false
	}
	parts := strings.Split(string(raw), "|")
	if len(parts) != 3 {
		return taskStateRow{}, false
	}
	rank, rankErr := strconv.Atoi(parts[0])
	nanos, nanosErr := strconv.ParseInt(parts[1], 10, 64)
	id, idErr := parseUUIDString(parts[2])
	if rankErr != nil || nanosErr != nil || idErr != nil || rank < 0 || rank >= len(taskStates) {
		return taskStateRow{}, false
	}
	return taskStateRow{ID: id, State: taskStates[rank], EnteredAt: time.Unix(0, nanos)}, true
}

// pageTaskRows is the page of sorted rows that follows the cursor, and the
// cursor of the next one, empty on the last.
func pageTaskRows(rows []taskStateRow, after *taskStateRow, limit int) ([]taskStateRow, string) {
	start := 0
	if after != nil {
		at, found := slices.BinarySearchFunc(rows, *after, compareTaskRows)
		if found {
			at++
		}
		start = at
	}
	end := min(start+limit, len(rows))
	page := rows[start:end]
	if end == len(rows) || len(page) == 0 {
		return page, ""
	}
	return page, encodeTaskCursor(page[len(page)-1])
}

// ListFactoryTasks is GET /api/issue-workflows/{id}/tasks.
func (h *Handler) ListFactoryTasks(w http.ResponseWriter, r *http.Request) {
	fc, ok := h.loadFactoryContext(w, r)
	if !ok {
		return
	}
	row, def, ok := fc.factoryWorkflow(w, r)
	if !ok {
		return
	}
	project, ok := optionalProject(w, r)
	if !ok {
		return
	}
	query := r.URL.Query()
	state := query.Get("state")
	if state != "" && !slices.Contains(taskStates, state) {
		writeError(w, http.StatusBadRequest, "state must be one of: "+strings.Join(taskStates, ", "))
		return
	}
	var after *taskStateRow
	if raw := query.Get("cursor"); raw != "" {
		cursor, ok := decodeTaskCursor(raw)
		if !ok {
			writeError(w, http.StatusBadRequest, "invalid cursor")
			return
		}
		after = &cursor
	}
	limit := queryInt(r, "limit", defaultTaskPage, 1, maxTaskPage)
	scope := fc.scopeFor(row, def)
	scope.project = project
	scope.status = query.Get("status_key")
	scope.search = strings.TrimSpace(query.Get("q"))

	fail := func(err error) {
		slog.Warn("ListFactoryTasks failed", append(logger.RequestAttrs(r), "error", err)...)
		writeError(w, http.StatusInternalServerError, "failed to list the workflow's tasks")
	}
	tasks, err := h.readTaskStates(r.Context(), scope)
	if err != nil {
		fail(err)
		return
	}
	if state != "" {
		tasks = slices.DeleteFunc(tasks, func(t taskStateRow) bool { return t.State != state })
	}
	slices.SortFunc(tasks, compareTaskRows)
	page, next := pageTaskRows(tasks, after, limit)
	cards, err := h.factoryTasks(r.Context(), fc.workspaceID, page, def)
	if err != nil {
		fail(err)
		return
	}
	var nextCursor *string
	if next != "" {
		nextCursor = &next
	}
	writeJSON(w, http.StatusOK, map[string]any{"tasks": cards, "total": len(tasks), "next_cursor": nextCursor})
}

type factorySummaryStep struct {
	StatusKey string         `json:"status_key"`
	Total     int            `json:"total"`
	ByState   map[string]int `json:"by_state"`
}

type factorySummaryResponse struct {
	WorkflowID string               `json:"workflow_id"`
	Steps      []factorySummaryStep `json:"steps"`
	Open       int                  `json:"open"`
	Waits      int                  `json:"waits"`
	Failed     int                  `json:"failed"`
	Working    int                  `json:"working"`
}

// ListFactorySummaries is GET /api/issue-workflows/live: one line per
// workflow, from a single read of the workspace's tasks.
func (h *Handler) ListFactorySummaries(w http.ResponseWriter, r *http.Request) {
	fc, ok := h.loadFactoryContext(w, r)
	if !ok {
		return
	}
	judge := fc.judge()
	summaries := make([]factorySummaryResponse, len(judge.workflows))
	for at, judged := range judge.workflows {
		steps := make([]factorySummaryStep, len(judged.def.Steps))
		for i, step := range judged.def.Steps {
			steps[i] = factorySummaryStep{StatusKey: step.StatusKey, ByState: emptyByState()}
		}
		summaries[at] = factorySummaryResponse{WorkflowID: judged.id, Steps: steps}
	}
	tasks, err := h.readTaskStates(r.Context(), taskScope{
		workspaceID: fc.workspaceID, hidden: fc.hidden, terminal: fc.terminal, personSteps: []string{},
	})
	if err != nil {
		slog.Warn("ListFactorySummaries failed", append(logger.RequestAttrs(r), "error", err)...)
		writeError(w, http.StatusInternalServerError, "failed to read the workflows' tasks")
		return
	}
	for _, t := range tasks {
		at, state, open := judge.task(t)
		if at < 0 {
			continue
		}
		s := &summaries[at]
		if open {
			s.Open++
		}
		switch state {
		case taskStateWaits:
			s.Waits++
		case taskStateFailed:
			s.Failed++
		case taskStateWorking:
			s.Working++
		}
		if i, listed := judge.workflows[at].order[t.Status]; listed {
			s.Steps[i].Total++
			s.Steps[i].ByState[state]++
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"workflows": summaries})
}

// taskJudge places each task of a read across workflows in its own one, whose
// person steps then make it wait.
type taskJudge struct {
	workflows []judgedWorkflow
	byID      map[string]int
	byProject map[string]int
	byDefault int
	terminal  []string
}

type judgedWorkflow struct {
	id     string
	def    issueworkflow.Definition
	order  map[string]int
	person []string
}

func (fc factoryContext) judge() taskJudge {
	j := taskJudge{byID: map[string]int{}, byProject: map[string]int{}, byDefault: -1, terminal: fc.terminal}
	for _, row := range fc.workflows {
		def, err := issueworkflow.Decode(row)
		if err != nil {
			continue
		}
		at, id := len(j.workflows), uuidToString(row.ID)
		j.byID[id] = at
		if row.IsDefault {
			j.byDefault = at
		}
		for _, project := range fc.byWorkflow[id] {
			j.byProject[project] = at
		}
		j.workflows = append(j.workflows, judgedWorkflow{id: id, def: def, order: def.Order(), person: personSteps(def)})
	}
	return j
}

// task returns the task's workflow (-1 for none), its state under that
// workflow, and whether it is still open.
func (j taskJudge) task(t taskStateRow) (int, string, bool) {
	open := !slices.Contains(j.terminal, t.Status)
	at, ok := j.byID[uuidToString(t.WorkflowID)]
	if !ok {
		if !t.ProjectID.Valid {
			at = j.byDefault
		} else if at, ok = j.byProject[uuidToString(t.ProjectID)]; !ok {
			return -1, t.State, open
		}
	}
	state := t.State
	if at >= 0 && open && state != taskStateFailed && slices.Contains(j.workflows[at].person, t.Status) {
		state = taskStateWaits
	}
	return at, state, open
}
