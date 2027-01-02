-- Workflow lanes, gates, drafts, holds, verdicts and step history.
--
-- No foreign keys: every insert reads its issue FOR KEY SHARE, so a delete of
-- the issue either waits for it or leaves nothing to write.

-- name: SetIssueWorkflowFactory :one
UPDATE issue_workflow SET factory = sqlc.arg('factory')::jsonb, updated_at = now()
WHERE id = sqlc.arg('id')::uuid
  AND workspace_id = sqlc.arg('workspace_id')::uuid
RETURNING *;

-- name: SetIssueWorkflowDraft :one
-- A draft changes nothing tasks see, so updated_at stays.
UPDATE issue_workflow SET draft = sqlc.narg('draft')::jsonb
WHERE id = sqlc.arg('id')::uuid
  AND workspace_id = sqlc.arg('workspace_id')::uuid
RETURNING *;

-- name: SwapIssueWorkflowDraft :one
-- Writes the draft only if what the writer started from is still there: the
-- draft it replaces (by its stamp; no draft at all is nothing to lose) and the
-- published version. A null expectation is not checked.
UPDATE issue_workflow SET draft = sqlc.narg('draft')::jsonb
WHERE id = sqlc.arg('id')::uuid
  AND workspace_id = sqlc.arg('workspace_id')::uuid
  AND (sqlc.narg('expected_draft')::text IS NULL OR draft IS NULL OR draft->>'updated_at' = sqlc.narg('expected_draft')::text)
  AND (sqlc.narg('expected_version')::timestamptz IS NULL OR updated_at = sqlc.narg('expected_version')::timestamptz)
RETURNING *;

-- name: LockIssueWorkflow :exec
-- Holds draft writes back while the workflow is being saved.
SELECT id FROM issue_workflow
WHERE id = sqlc.arg('id')::uuid AND workspace_id = sqlc.arg('workspace_id')::uuid
FOR NO KEY UPDATE;

-- name: SetIssueLane :one
-- Returns no row when the issue already is on the lane.
UPDATE issue SET
    lane_key = sqlc.narg('lane_key')::text,
    revision = revision + 1,
    updated_at = now()
WHERE id = sqlc.arg('id')::uuid
  AND workspace_id = sqlc.arg('workspace_id')::uuid
  AND lane_key IS DISTINCT FROM sqlc.narg('lane_key')::text
RETURNING *;

-- name: SetIssueWorkflowOverride :one
UPDATE issue SET workflow_id = sqlc.narg('workflow_id')::uuid
WHERE id = sqlc.arg('id')::uuid
  AND workspace_id = sqlc.arg('workspace_id')::uuid
RETURNING *;

-- name: ClearIssueWorkflowOverrides :exec
-- The deleted workflow's sub-issues follow their project's again.
UPDATE issue SET workflow_id = NULL
WHERE workspace_id = sqlc.arg('workspace_id')::uuid
  AND workflow_id = sqlc.arg('workflow_id')::uuid;

-- name: GetIssueWorkflowState :one
SELECT * FROM issue_workflow_state
WHERE issue_id = sqlc.arg('issue_id')::uuid
  AND workspace_id = sqlc.arg('workspace_id')::uuid;

-- name: HoldIssueWorkflow :exec
INSERT INTO issue_workflow_state (
    issue_id, workspace_id, hold_reason, hold_status_key, hold_returns, hold_max_returns, hold_person_id, held_at
)
SELECT i.id, i.workspace_id, sqlc.arg('reason')::text, sqlc.arg('status_key')::text,
       sqlc.arg('returns')::integer, sqlc.arg('max_returns')::integer, sqlc.narg('person_id')::uuid, now()
FROM issue i
WHERE i.id = sqlc.arg('issue_id')::uuid
  AND i.workspace_id = sqlc.arg('workspace_id')::uuid
FOR KEY SHARE
ON CONFLICT (issue_id) DO UPDATE SET
    hold_reason = excluded.hold_reason,
    hold_status_key = excluded.hold_status_key,
    hold_returns = excluded.hold_returns,
    hold_max_returns = excluded.hold_max_returns,
    hold_person_id = excluded.hold_person_id,
    held_at = excluded.held_at;

-- name: ReleaseIssueWorkflowHold :execrows
-- Returns are counted again from now, after a returns hold only: letting a task
-- go that waited for a model forgives none.
UPDATE issue_workflow_state SET hold_reason = '', held_at = NULL,
    released_at = CASE WHEN hold_reason = 'returns_limit' THEN clock_timestamp() ELSE released_at END
WHERE issue_id = sqlc.arg('issue_id')::uuid
  AND workspace_id = sqlc.arg('workspace_id')::uuid
  AND hold_reason <> '';

-- name: ClaimIssueGate :execrows
-- One writer acts on one result of the checks: no row means it was acted on.
INSERT INTO issue_workflow_state (issue_id, workspace_id, gate_fingerprint)
SELECT i.id, i.workspace_id, sqlc.arg('fingerprint')::text
FROM issue i
WHERE i.id = sqlc.arg('issue_id')::uuid
  AND i.workspace_id = sqlc.arg('workspace_id')::uuid
FOR KEY SHARE
ON CONFLICT (issue_id) DO UPDATE SET gate_fingerprint = excluded.gate_fingerprint
WHERE issue_workflow_state.gate_fingerprint <> excluded.gate_fingerprint;

-- name: CountIssueStepReturns :one
-- How many times the issue came back to status_key from a later step since a
-- person last let it go.
SELECT COUNT(*)::integer
FROM issue_step_passage p
LEFT JOIN issue_workflow_state s ON s.issue_id = p.issue_id
WHERE p.issue_id = sqlc.arg('issue_id')::uuid
  AND p.workspace_id = sqlc.arg('workspace_id')::uuid
  AND p.status_key = sqlc.arg('status_key')::text
  AND p.from_status_key = ANY(sqlc.arg('later_status_keys')::text[])
  AND (s.released_at IS NULL OR p.entered_at > s.released_at);

-- name: ListIssueVerdicts :many
SELECT * FROM issue_verdict
WHERE issue_id = sqlc.arg('issue_id')::uuid
  AND workspace_id = sqlc.arg('workspace_id')::uuid
ORDER BY position, created_at, id;

-- name: UpsertIssueVerdict :one
-- failures counts the fails in a row on the criterion; unknown leaves it.
INSERT INTO issue_verdict (
    workspace_id, issue_id, criterion, criterion_key, position, result, note,
    status_key, author_type, author_id, failures, kind, blocking
)
SELECT i.workspace_id, i.id, sqlc.arg('criterion')::text, sqlc.arg('criterion_key')::text,
       COALESCE(sqlc.narg('position')::integer,
                (SELECT COALESCE(MAX(v.position) + 1, 0) FROM issue_verdict v WHERE v.issue_id = i.id)),
       sqlc.arg('result')::text, sqlc.arg('note')::text, i.status,
       sqlc.arg('author_type')::text, sqlc.arg('author_id')::uuid,
       CASE WHEN sqlc.arg('result')::text = 'fail' THEN 1 ELSE 0 END,
       sqlc.arg('kind')::text, sqlc.arg('blocking')::boolean
FROM issue i
WHERE i.id = sqlc.arg('issue_id')::uuid
  AND i.workspace_id = sqlc.arg('workspace_id')::uuid
FOR KEY SHARE
ON CONFLICT (issue_id, criterion_key) DO UPDATE SET
    criterion = excluded.criterion,
    position = COALESCE(sqlc.narg('position')::integer, issue_verdict.position),
    result = excluded.result,
    note = excluded.note,
    status_key = excluded.status_key,
    author_type = excluded.author_type,
    author_id = excluded.author_id,
    blocking = excluded.blocking,
    failures = CASE excluded.result
        WHEN 'fail' THEN issue_verdict.failures + 1
        WHEN 'pass' THEN 0
        ELSE issue_verdict.failures
    END,
    updated_at = now()
RETURNING *;

-- name: DeleteWorkspaceIssueStepPassages :exec
DELETE FROM issue_step_passage WHERE workspace_id = sqlc.arg('workspace_id')::uuid;

-- name: DeleteWorkspaceIssueWorkflowStates :exec
DELETE FROM issue_workflow_state WHERE workspace_id = sqlc.arg('workspace_id')::uuid;

-- name: DeleteWorkspaceIssueVerdicts :exec
DELETE FROM issue_verdict WHERE workspace_id = sqlc.arg('workspace_id')::uuid;

-- name: ListVCSFailedContexts :many
SELECT context FROM vcs_commit_status
WHERE connection_id = sqlc.arg('connection_id')::uuid
  AND sha = sqlc.arg('sha')::text
  AND state = 'failed'
ORDER BY context;

-- name: GetLastIssueStepAmong :one
-- The last of the given statuses the issue was on.
SELECT status_key FROM issue_step_passage
WHERE issue_id = sqlc.arg('issue_id')::uuid
  AND workspace_id = sqlc.arg('workspace_id')::uuid
  AND status_key = ANY(sqlc.arg('status_keys')::text[])
ORDER BY entered_at DESC, left_at DESC NULLS FIRST
LIMIT 1;

-- name: HasIssueBeenOnStep :one
-- Whether the issue was on one of the given statuses since it is in its
-- project. What it did in another one does not count.
SELECT EXISTS (
    SELECT 1 FROM issue_step_passage p
    WHERE p.issue_id = sqlc.arg('issue_id')::uuid
      AND p.workspace_id = sqlc.arg('workspace_id')::uuid
      AND p.status_key = ANY(sqlc.arg('status_keys')::text[])
      AND (p.left_at IS NULL OR p.left_at > COALESCE((
          SELECT max(a.created_at) FROM activity_log a
          WHERE a.issue_id = p.issue_id AND a.action = 'project_changed'
      ), '-infinity'::timestamptz))
)::boolean;

-- name: IsAgentPlacementWithPullRequest :one
-- Whether an issue an agent created has a pull request, was never on one of the
-- given statuses, and was never placed by a member.
SELECT (
    EXISTS (SELECT 1 FROM issue_pull_request l WHERE l.issue_id = sqlc.arg('issue_id')::uuid)
    AND NOT EXISTS (
        SELECT 1 FROM issue_step_passage p
        WHERE p.issue_id = sqlc.arg('issue_id')::uuid
          AND p.workspace_id = sqlc.arg('workspace_id')::uuid
          AND p.status_key = ANY(sqlc.arg('status_keys')::text[])
    )
    AND NOT EXISTS (
        SELECT 1 FROM activity_log a
        WHERE a.issue_id = sqlc.arg('issue_id')::uuid
          AND a.actor_type = 'member'
          AND a.action IN ('status_changed', 'project_changed')
    )
)::boolean;
