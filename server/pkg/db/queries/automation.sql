-- Automations that open tasks from findings, and the ones app events start.

-- name: SetAutopilotFindingPolicy :one
UPDATE autopilot SET finding_policy = sqlc.narg('finding_policy')::jsonb, updated_at = now()
WHERE id = sqlc.arg('id') AND workspace_id = sqlc.arg('workspace_id')
RETURNING *;

-- name: SetAutopilotModelSetting :one
-- NULL follows the agent again.
UPDATE autopilot SET model_setting = sqlc.narg('model_setting')::jsonb, updated_at = now()
WHERE id = sqlc.arg('id') AND workspace_id = sqlc.arg('workspace_id')
RETURNING *;

-- name: MarkAutopilotDraft :one
UPDATE autopilot SET status = 'paused', pause_reason = 'draft', updated_at = now()
WHERE id = sqlc.arg('id') AND workspace_id = sqlc.arg('workspace_id')
RETURNING *;

-- name: LockAutopilotRunForReport :one
-- Held by a report while it writes, so that the run cannot end under it.
SELECT * FROM autopilot_run WHERE id = $1 FOR SHARE;

-- name: LockAutopilotRunForSettle :one
SELECT * FROM autopilot_run WHERE id = $1 FOR NO KEY UPDATE;

-- name: UpsertAutopilotFinding :one
-- The same key reported again by one run replaces what it said.
INSERT INTO autopilot_finding (
    autopilot_id, key, run_id, workspace_id, project_id, title, body, severity, source, reporter_user_id
)
VALUES (
    sqlc.arg('autopilot_id'), sqlc.arg('key'), sqlc.arg('run_id'), sqlc.arg('workspace_id'),
    sqlc.narg('project_id'), sqlc.arg('title'), sqlc.arg('body'), sqlc.arg('severity'), sqlc.arg('source'),
    sqlc.narg('reporter_user_id')
)
ON CONFLICT (autopilot_id, key, run_id) DO UPDATE SET
    title = excluded.title, body = excluded.body, severity = excluded.severity, source = excluded.source
RETURNING *;

-- name: ListAutopilotRunFindings :many
-- Worst first, then as reported.
SELECT * FROM autopilot_finding
WHERE autopilot_id = $1 AND run_id = $2
ORDER BY array_position(ARRAY['critical', 'high', 'medium', 'low'], severity), created_at, key;

-- name: ListAutopilotFindingsForRuns :many
SELECT * FROM autopilot_finding
WHERE autopilot_id = sqlc.arg('autopilot_id') AND run_id = ANY(sqlc.arg('run_ids')::uuid[])
ORDER BY array_position(ARRAY['critical', 'high', 'medium', 'low'], severity), created_at, key;

-- name: GetAutopilotFindingsByKey :many
-- The tasks this key has had, newest decision first.
SELECT f.run_id, f.severity, f.issue_id, i.status AS issue_status
FROM autopilot_finding f
JOIN issue i ON i.id = f.issue_id AND i.workspace_id = f.workspace_id
WHERE f.autopilot_id = sqlc.arg('autopilot_id') AND f.key = sqlc.arg('key')
  AND f.project_id IS NOT DISTINCT FROM sqlc.narg('project_id')::uuid
ORDER BY f.decided_at DESC, f.run_id DESC;

-- name: CountOpenedAutopilotFindings :one
SELECT count(*) FROM autopilot_finding
WHERE autopilot_id = $1 AND run_id = $2 AND outcome = 'opened';

-- name: DecideAutopilotFinding :execrows
UPDATE autopilot_finding SET outcome = sqlc.arg('outcome'), issue_id = sqlc.narg('issue_id'), decided_at = clock_timestamp()
WHERE autopilot_id = sqlc.arg('autopilot_id') AND key = sqlc.arg('key') AND run_id = sqlc.arg('run_id')
  AND outcome IS NULL;

-- name: MarkAutopilotFindingFollowedUp :exec
UPDATE autopilot_finding SET followed_up_at = now()
WHERE autopilot_id = $1 AND key = $2 AND run_id = $3;

-- name: GetIssueAutopilotFinding :one
-- The worst thing reported about an issue.
SELECT * FROM autopilot_finding
WHERE autopilot_id = $1 AND issue_id = $2
ORDER BY array_position(ARRAY['critical', 'high', 'medium', 'low'], severity), decided_at DESC
LIMIT 1;

-- name: HasTaskForIssueSince :one
SELECT EXISTS (
    SELECT 1 FROM agent_task_queue WHERE issue_id = sqlc.arg('issue_id') AND created_at >= sqlc.arg('since')::timestamptz
);

-- name: SetAutopilotRunFindingsSummary :exec
UPDATE autopilot_run SET findings_summary = sqlc.arg('summary')::jsonb WHERE id = sqlc.arg('id');

-- name: FailAutopilotRunUnchecked :exec
-- The agent ended its run saying it could not do the check.
UPDATE autopilot_run SET status = 'failed', failure_reason = sqlc.arg('reason')::text, completed_at = COALESCE(completed_at, now())
WHERE id = sqlc.arg('id') AND status = 'completed';

-- name: InsertAutopilotJob :execrows
INSERT INTO autopilot_job (scope_id, subject_id, kind, workspace_id, autopilot_id, lineage, payload, due_at)
VALUES (
    sqlc.arg('scope_id'), sqlc.arg('subject_id'), sqlc.arg('kind'), sqlc.arg('workspace_id'),
    sqlc.arg('autopilot_id'), COALESCE(sqlc.narg('lineage')::uuid[], '{}'), sqlc.narg('payload')::jsonb,
    sqlc.arg('due_at')
)
ON CONFLICT (scope_id, subject_id) DO NOTHING;

-- name: GetStepEntry :one
-- The current stay of a task on its status.
SELECT status_key, entered_at FROM issue_step_passage
WHERE issue_id = $1 AND left_at IS NULL
ORDER BY entered_at DESC LIMIT 1;

-- name: GetAutopilotJob :one
SELECT * FROM autopilot_job WHERE scope_id = $1 AND subject_id = $2;

-- name: ClaimDueAutopilotJobs :many
-- A claim is a lease: a worker that stops leaves the job to be claimed again.
WITH due AS (
    SELECT scope_id, subject_id FROM autopilot_job
    WHERE done_at IS NULL AND due_at <= now()
      AND (sqlc.narg('workspace_id')::uuid IS NULL OR workspace_id = sqlc.narg('workspace_id'))
    ORDER BY due_at
    LIMIT sqlc.arg('max')::int
    FOR UPDATE SKIP LOCKED
)
UPDATE autopilot_job j SET due_at = now() + make_interval(secs => sqlc.arg('lease_seconds')::int)
FROM due
WHERE j.scope_id = due.scope_id AND j.subject_id = due.subject_id
RETURNING j.*;

-- name: FinishAutopilotJob :exec
UPDATE autopilot_job SET done_at = now(), run_id = sqlc.narg('run_id'), note = sqlc.narg('note')
WHERE scope_id = sqlc.arg('scope_id') AND subject_id = sqlc.arg('subject_id');

-- name: ScheduleAutopilotJob :exec
UPDATE autopilot_job SET due_at = sqlc.arg('due_at')
WHERE scope_id = sqlc.arg('scope_id') AND subject_id = sqlc.arg('subject_id') AND done_at IS NULL;

-- name: MarkAutopilotLineage :exec
INSERT INTO autopilot_lineage (subject_id, autopilot_id, workspace_id, born)
SELECT DISTINCT sqlc.arg('subject_id')::uuid, unnest(sqlc.arg('autopilot_ids')::uuid[]), sqlc.arg('workspace_id')::uuid, sqlc.arg('born')::boolean
ON CONFLICT (subject_id, autopilot_id) DO UPDATE SET born = autopilot_lineage.born OR excluded.born;

-- name: ListAutopilotLineage :many
SELECT autopilot_id, born FROM autopilot_lineage
WHERE workspace_id = sqlc.arg('workspace_id') AND subject_id = ANY(sqlc.arg('subject_ids')::uuid[]);

-- name: ListIssueBirthLineage :many
-- What led to the runs that opened an issue directly.
SELECT DISTINCT unnest(lineage)::uuid AS autopilot_id FROM autopilot_run WHERE issue_id = $1;

-- name: ListAgentActiveTasks :many
SELECT * FROM agent_task_queue WHERE agent_id = $1 AND status IN ('dispatched', 'running');

-- name: ListAutopilotEventTriggers :many
SELECT sqlc.embed(t), sqlc.embed(a)
FROM autopilot_trigger t
JOIN autopilot a ON a.id = t.autopilot_id
WHERE a.workspace_id = $1 AND a.status <> 'archived' AND t.kind = 'event'
ORDER BY t.id;

-- name: ListRecentStepEvents :many
-- Recent stays on a step a trigger waits for. The caller writes the jobs that
-- are missing, which only a server stopped between the move and its listeners
-- leaves behind.
SELECT p.issue_id, p.status_key, p.entered_at, a.workspace_id, t.id AS trigger_id, a.id AS autopilot_id
FROM autopilot_trigger t
JOIN autopilot a ON a.id = t.autopilot_id AND a.status = 'active'
JOIN issue_step_passage p ON p.workspace_id = a.workspace_id AND p.status_key = t.app_event->>'status_key'
WHERE t.kind = 'event' AND t.enabled AND t.app_event->>'type' = 'step_reached'
  AND p.entered_at > GREATEST(t.created_at, sqlc.arg('since')::timestamptz)
  AND p.entered_at < sqlc.arg('until')::timestamptz
ORDER BY p.entered_at
LIMIT 500;

-- name: ListMissedMergeEvents :many
SELECT DISTINCT pr.id AS pull_request_id, pr.workspace_id
FROM autopilot_trigger t
JOIN autopilot a ON a.id = t.autopilot_id AND a.status = 'active'
JOIN github_pull_request pr ON pr.workspace_id = a.workspace_id AND pr.state = 'merged'
WHERE t.kind = 'event' AND t.enabled AND t.app_event->>'type' = 'release_merged'
  AND pr.merged_at > GREATEST(t.created_at, sqlc.arg('since')::timestamptz)
  AND pr.merged_at < sqlc.arg('until')::timestamptz
  AND NOT EXISTS (SELECT 1 FROM autopilot_job j WHERE j.scope_id = t.id AND j.subject_id = pr.id)
LIMIT 100;

-- name: HasActiveAutopilotRun :one
SELECT EXISTS (
    SELECT 1 FROM autopilot_run WHERE autopilot_id = $1 AND status IN ('pending', 'running')
);

-- name: ListLatestAutopilotRuns :many
SELECT sqlc.embed(r)
FROM autopilot a
CROSS JOIN LATERAL (
    SELECT id FROM autopilot_run WHERE autopilot_id = a.id ORDER BY created_at DESC LIMIT 1
) last
JOIN autopilot_run r ON r.id = last.id
WHERE a.workspace_id = $1 AND a.status <> 'archived';

-- name: ListRecentAutopilotRuns :many
SELECT * FROM autopilot_run WHERE autopilot_id = $1 ORDER BY created_at DESC LIMIT $2;

-- name: SetProjectUnattendedMerge :one
UPDATE project SET unattended_merge_allowed = sqlc.arg('allowed'), updated_at = now()
WHERE id = sqlc.arg('id') AND workspace_id = sqlc.arg('workspace_id')
RETURNING *;

-- name: DeleteWorkspaceAutomationRecords :exec
WITH findings AS (
    DELETE FROM autopilot_finding WHERE autopilot_finding.workspace_id = $1
), jobs AS (
    DELETE FROM autopilot_job WHERE autopilot_job.workspace_id = $1
)
DELETE FROM autopilot_lineage WHERE autopilot_lineage.workspace_id = $1;

-- name: RaiseIssuePriority :one
-- Only ever raises: a finding that got worse.
UPDATE issue SET priority = sqlc.arg('priority')::text, revision = revision + 1,
    updated_at = now(), last_activity_at = now()
WHERE id = sqlc.arg('id') AND workspace_id = sqlc.arg('workspace_id')
  AND array_position(ARRAY['urgent', 'high', 'medium', 'low', 'none'], priority)
    > array_position(ARRAY['urgent', 'high', 'medium', 'low', 'none'], sqlc.arg('priority')::text)
RETURNING *;

-- name: ListEnabledAppEventTriggers :many
-- What starts the automations of a workspace from inside the app, so a list row
-- can say it.
SELECT t.autopilot_id, t.app_event
FROM autopilot_trigger t
JOIN autopilot a ON a.id = t.autopilot_id
WHERE a.workspace_id = $1 AND t.enabled AND t.kind = 'event' AND t.app_event IS NOT NULL
ORDER BY t.created_at, t.id;
