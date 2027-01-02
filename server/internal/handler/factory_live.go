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
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/multica-ai/multica/server/internal/issuestatus"
	"github.com/multica-ai/multica/server/internal/issueworkflow"
	"github.com/multica-ai/multica/server/internal/logger"
	"github.com/multica-ai/multica/server/internal/projectaccess"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
)

// The live view of workflows: where every task stands. The database works out
// the state of the tasks in scope, then counts or pages them, and the details
// of only the tasks shown are read after.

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
	// Path is the tasks this one came from and those that came out of it, in
	// order with itself among them; empty for a task that was never passed.
	Path []handoffPathNode `json:"path"`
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
	ids     []pgtype.UUID
	project pgtype.UUID
	status  string
	search  string
	// agent keeps the tasks assigned to it or with a run of its in progress.
	agent pgtype.UUID
	// lane keeps the tasks that take it; see laneFilter.
	lane     *laneFilter
	terminal []string
	// personSteps are statuses whose step waits for a person.
	personSteps []string
}

// taskStatesQuery opens a query with "states", a row per task in scope and its
// state. State, first match: failed (the last run failed and nothing happened
// since), waits (an open question, an approval, a hold, or a person's step),
// working, queued, idle. A finished or cancelled task is idle. Callers add
// their own parameters to args.
func taskStatesQuery(scope taskScope) (query string, args *sqlArgs) {
	args = &sqlArgs{scope.workspaceID, scope.terminal, scope.personSteps}
	arg := args.add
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
	if scope.agent.Valid {
		agent := arg(scope.agent)
		where = append(where, "((i.assignee_type = 'agent' AND i.assignee_id = "+agent+"::uuid) OR EXISTS ("+
			"SELECT 1 FROM agent_task_queue r WHERE r.issue_id = i.id AND r.agent_id = "+agent+"::uuid"+
			" AND r.status IN ('queued', 'deferred', 'dispatched', 'running', 'waiting_local_directory')))")
	}
	if scope.lane != nil {
		clause := "i.lane_key = " + arg(scope.lane.key) + "::text"
		if scope.lane.others != nil {
			clause = "(" + clause + " OR i.lane_key IS NULL OR NOT (i.lane_key = ANY(" + arg(scope.lane.others) + "::text[])))"
		}
		where = append(where, clause)
	}
	if scope.search != "" {
		pattern := arg("%" + escapeLike(strings.ToLower(scope.search)) + "%")
		clause := "LOWER(i.title) LIKE " + pattern
		if number, ok := identifierNumber(scope.search); ok {
			clause = "(" + clause + " OR i.number = " + arg(number) + "::int)"
		}
		where = append(where, clause)
	}

	query = `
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
),
states AS MATERIALIZED (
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
        WHERE q.issue_id = s.id AND NOT (s.status = ANY($2::text[]))
        ORDER BY q.created_at DESC, q.id DESC
        LIMIT 1
    ) last ON true
)`
	return query, args
}

// sqlArgs are the parameters of a query built in pieces.
type sqlArgs []any

// add appends a parameter and returns its placeholder.
func (a *sqlArgs) add(v any) string {
	*a = append(*a, v)
	return "$" + strconv.Itoa(len(*a))
}

// readFactory runs the reads of the factory screens with Postgres's JIT off:
// the planner prices these queries high enough to compile them, which takes
// longer than running them.
func (h *Handler) readFactory(ctx context.Context, read func(pgx.Tx) error) error {
	tx, err := h.TxStarter.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	if _, err := tx.Exec(ctx, "SET LOCAL jit = off"); err != nil {
		return err
	}
	return read(tx)
}

// queryRows runs one factory read and scans its rows.
func (h *Handler) queryRows(ctx context.Context, query string, args []any, scan func(pgx.Rows) error) error {
	return h.readFactory(ctx, func(tx pgx.Tx) error {
		rows, err := tx.Query(ctx, query, args...)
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
	})
}

// scanTaskState reads the seven columns of a "states" row, after lead.
func scanTaskState(rows pgx.Rows, row *taskStateRow, lead ...any) error {
	var entered pgtype.Timestamptz
	var state pgtype.Text
	var status pgtype.Text
	if err := rows.Scan(append(lead, &row.ID, &row.ProjectID, &row.WorkflowID, &status, &entered, &row.RunningAgent, &state)...); err != nil {
		return err
	}
	row.Status, row.State, row.EnteredAt = status.String, state.String, entered.Time
	return nil
}

const taskStateColumns = "id, project_id, workflow_id, status, status_changed_at, running_agent_id, state"

// readTaskStates reads the state of every task in scope, for callers that name
// the tasks they ask about.
func (h *Handler) readTaskStates(ctx context.Context, scope taskScope) ([]taskStateRow, error) {
	query, args := taskStatesQuery(scope)
	out := []taskStateRow{}
	err := h.queryRows(ctx, query+"\nSELECT "+taskStateColumns+" FROM states", *args, func(rows pgx.Rows) error {
		var row taskStateRow
		if err := scanTaskState(rows, &row); err != nil {
			return err
		}
		out = append(out, row)
		return nil
	})
	if err != nil {
		return nil, fmt.Errorf("read task states: %w", err)
	}
	return out, nil
}

// taskGroup counts the tasks of one project, workflow, status and state.
type taskGroup struct {
	row   taskStateRow
	count int
}

// countTaskStates counts the tasks in scope without reading them one by one.
func (h *Handler) countTaskStates(ctx context.Context, scope taskScope) ([]taskGroup, error) {
	query, args := taskStatesQuery(scope)
	out := []taskGroup{}
	err := h.queryRows(ctx, query+`
SELECT project_id, workflow_id, status, state, COUNT(*)::int FROM states
GROUP BY project_id, workflow_id, status, state`, *args, func(rows pgx.Rows) error {
		var g taskGroup
		if err := rows.Scan(&g.row.ProjectID, &g.row.WorkflowID, &g.row.Status, &g.row.State, &g.count); err != nil {
			return err
		}
		out = append(out, g)
		return nil
	})
	if err != nil {
		return nil, fmt.Errorf("count task states: %w", err)
	}
	return out, nil
}

// liveTasks is what the live view of one workflow needs: a count per status and
// state, the tasks to show on each status, and every task in scope.
type liveTasks struct {
	counts []liveCount
	shown  []taskStateRow
	ids    []pgtype.UUID
}

type liveCount struct {
	status, state string
	count         int
	agents        []pgtype.UUID
}

func (h *Handler) readLiveTasks(ctx context.Context, scope taskScope, perStep int) (liveTasks, error) {
	query, args := taskStatesQuery(scope)
	rank := "array_position(" + args.add(taskStates) + "::text[], state)"
	keep := args.add(perStep)
	out := liveTasks{}
	err := h.queryRows(ctx, query+`,
ranked AS (
    SELECT states.*, row_number() OVER (PARTITION BY status ORDER BY `+rank+`, status_changed_at, id) AS place
    FROM states
)
SELECT NULL::uuid[], 0, NULL::uuid[], `+taskStateColumns+` FROM ranked WHERE place <= `+keep+`::int
UNION ALL
SELECT array_agg(id), COUNT(*)::int,
       array_agg(DISTINCT running_agent_id) FILTER (WHERE running_agent_id IS NOT NULL),
       NULL, NULL, NULL, status, NULL, NULL, state
FROM states
GROUP BY status, state`, *args, func(rows pgx.Rows) error {
		var ids, agents []pgtype.UUID
		var count int
		var row taskStateRow
		if err := scanTaskState(rows, &row, &ids, &count, &agents); err != nil {
			return err
		}
		if !row.ID.Valid {
			out.counts = append(out.counts, liveCount{status: row.Status, state: row.State, count: count, agents: agents})
			out.ids = append(out.ids, ids...)
			return nil
		}
		out.shown = append(out.shown, row)
		return nil
	})
	if err != nil {
		return liveTasks{}, fmt.Errorf("read live tasks: %w", err)
	}
	return out, nil
}

// pageTaskStates reads the page of tasks in scope that follows the cursor, in
// the order of compareTaskRows, the cursor of the next one (empty on the last)
// and how many tasks there are in all.
func (h *Handler) pageTaskStates(ctx context.Context, scope taskScope, state string, after *taskStateRow, limit int) ([]taskStateRow, string, int, error) {
	query, args := taskStatesQuery(scope)
	rank := "array_position(" + args.add(taskStates) + "::text[], state)"
	filter := ""
	if state != "" {
		filter = " WHERE state = " + args.add(state) + "::text"
	}
	follows := ""
	if after != nil {
		follows = " WHERE (rank, status_changed_at, id) > (" +
			args.add(taskStateRank(after.State)+1) + "::int, " + args.add(after.EnteredAt) + "::timestamptz, " + args.add(after.ID) + "::uuid)"
	}
	// One more than the page, to know whether another follows.
	size := args.add(limit + 1)
	page, total := []taskStateRow{}, 0
	err := h.queryRows(ctx, query+`,
picked AS MATERIALIZED (
    SELECT states.*, `+rank+` AS rank FROM states`+filter+`
)
SELECT total.n, page.id, page.project_id, page.workflow_id, page.status, page.status_changed_at, page.running_agent_id, page.state
FROM (SELECT COUNT(*)::int AS n FROM picked) total
LEFT JOIN LATERAL (
    SELECT rank, `+taskStateColumns+` FROM picked`+follows+`
    ORDER BY rank, status_changed_at, id LIMIT `+size+`::int
) page ON true
ORDER BY page.rank, page.status_changed_at, page.id`, *args, func(rows pgx.Rows) error {
		var row taskStateRow
		if err := scanTaskState(rows, &row, &total); err != nil {
			return err
		}
		if row.ID.Valid {
			page = append(page, row)
		}
		return nil
	})
	if err != nil {
		return nil, "", 0, fmt.Errorf("page task states: %w", err)
	}
	if len(page) <= limit {
		return page, "", total, nil
	}
	page = page[:limit]
	return page, encodeTaskCursor(page[limit-1]), total, nil
}

// laneFilter selects the tasks that take one lane. A task nobody sorted, or
// sorted into a lane since removed, takes the default one, so the default
// lane's filter also keeps every task outside the workflow's lanes.
type laneFilter struct {
	key string
	// others are all the workflow's lane keys, set for the default lane only.
	others []string
}

func laneFilterFor(def issueworkflow.Definition, key string) *laneFilter {
	filter := &laneFilter{key: key}
	if lane, ok := def.LaneOf(""); ok && lane.Key == key {
		filter.others = []string{}
		for _, l := range def.Lanes {
			filter.others = append(filter.others, l.Key)
		}
	}
	return filter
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
func (h *Handler) factoryTasks(ctx context.Context, wsUUID pgtype.UUID, rows []taskStateRow, def issueworkflow.Definition, hidden projectaccess.Hidden) ([]factoryTaskResponse, error) {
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
	details.Close()
	paths, err := h.readHandoffPaths(ctx, wsUUID, ids, hidden)
	if err != nil {
		return nil, fmt.Errorf("read task paths: %w", err)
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
		path := paths[row.ID]
		if len(path) < 2 {
			path = []handoffPathNode{}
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
			Path:           path,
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
	// Counts and medians from one read of the passages.
	err := h.queryRows(ctx, `
WITH stays AS MATERIALIZED (
    SELECT status_key, from_status_key, EXTRACT(EPOCH FROM left_at - entered_at)::float8 AS seconds
    FROM issue_step_passage
    WHERE workspace_id = $1 AND entered_at >= $2 AND issue_id = ANY($3::uuid[])
)
SELECT status_key, from_status_key, COUNT(*)::int, NULL::float8 FROM stays
GROUP BY status_key, from_status_key
UNION ALL
SELECT status_key, NULL, 0, percentile_cont(0.5) WITHIN GROUP (ORDER BY seconds) FROM stays
WHERE seconds IS NOT NULL
GROUP BY status_key
HAVING COUNT(*) >= $4`, []any{wsUUID, since, ids, minPassagesForMedian}, func(rows pgx.Rows) error {
		var status string
		var from pgtype.Text
		var n int
		var median pgtype.Float8
		if err := rows.Scan(&status, &from, &n, &median); err != nil {
			return err
		}
		s := at(status)
		if median.Valid {
			s.median = &median.Float64
			return nil
		}
		s.passages += n
		fromAt, fromListed := order[from.String]
		to, listed := order[status]
		if fromListed && listed && isReturn(from.String, fromAt, to) {
			s.returns += n
		}
		return nil
	})
	if err != nil {
		return nil, fmt.Errorf("read passages: %w", err)
	}
	return stats, nil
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
	tasks, err := h.readLiveTasks(ctx, scope, perStep)
	if err != nil {
		fail(err)
		return
	}
	// The union keeps no order.
	shown := tasks.shown
	slices.SortFunc(shown, compareTaskRows)

	order := def.Order()
	steps := make([]factoryStepLiveResponse, len(def.Steps))
	for i, s := range def.Steps {
		steps[i] = factoryStepLiveResponse{StatusKey: s.StatusKey, ByState: emptyByState(), AgentIDs: []string{}}
	}
	lost := 0
	for _, c := range tasks.counts {
		i, listed := order[c.status]
		if !listed {
			lost += c.count
			continue
		}
		steps[i].Total += c.count
		steps[i].ByState[c.state] += c.count
		for _, id := range c.agents {
			if agent := uuidToString(id); !slices.Contains(steps[i].AgentIDs, agent) {
				steps[i].AgentIDs = append(steps[i].AgentIDs, agent)
			}
		}
	}
	shown = slices.DeleteFunc(shown, func(t taskStateRow) bool { _, listed := order[t.Status]; return !listed })
	since := time.Now().Add(-time.Duration(days) * 24 * time.Hour)
	stats, err := h.readStepStats(ctx, fc.workspaceID, tasks.ids, since, order)
	if err != nil {
		fail(err)
		return
	}
	cards, err := h.factoryTasks(ctx, fc.workspaceID, shown, def, fc.hidden)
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
	if raw := query.Get("agent_id"); raw != "" {
		if scope.agent, ok = parseUUIDOrBadRequest(w, raw, "agent_id"); !ok {
			return
		}
	}
	if lane := query.Get("lane_key"); lane != "" {
		scope.lane = laneFilterFor(def, lane)
	}

	fail := func(err error) {
		slog.Warn("ListFactoryTasks failed", append(logger.RequestAttrs(r), "error", err)...)
		writeError(w, http.StatusInternalServerError, "failed to list the workflow's tasks")
	}
	page, next, total, err := h.pageTaskStates(r.Context(), scope, state, after, limit)
	if err != nil {
		fail(err)
		return
	}
	cards, err := h.factoryTasks(r.Context(), fc.workspaceID, page, def, fc.hidden)
	if err != nil {
		fail(err)
		return
	}
	var nextCursor *string
	if next != "" {
		nextCursor = &next
	}
	writeJSON(w, http.StatusOK, map[string]any{"tasks": cards, "total": total, "next_cursor": nextCursor})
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
	groups, err := h.countTaskStates(r.Context(), taskScope{
		workspaceID: fc.workspaceID, hidden: fc.hidden, terminal: fc.terminal, personSteps: []string{},
	})
	if err != nil {
		slog.Warn("ListFactorySummaries failed", append(logger.RequestAttrs(r), "error", err)...)
		writeError(w, http.StatusInternalServerError, "failed to read the workflows' tasks")
		return
	}
	for _, g := range groups {
		at, state, open := judge.task(g.row)
		if at < 0 {
			continue
		}
		s := &summaries[at]
		if open {
			s.Open += g.count
		}
		switch state {
		case taskStateWaits:
			s.Waits += g.count
		case taskStateFailed:
			s.Failed += g.count
		case taskStateWorking:
			s.Working += g.count
		}
		if i, listed := judge.workflows[at].order[g.row.Status]; listed {
			s.Steps[i].Total += g.count
			s.Steps[i].ByState[state] += g.count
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
