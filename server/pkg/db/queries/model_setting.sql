-- Which model the runs of a task use (migration 1113). The settings of a
-- workflow are in issue_workflow.factory; a run carries what was resolved for
-- it in context->'run_model', and context->'model_wait' while it waits for a
-- plan (its fire_at says until when).

-- name: SetIssueModelSetting :exec
INSERT INTO issue_workflow_state (issue_id, workspace_id, model_settings)
SELECT i.id, i.workspace_id, jsonb_build_object(sqlc.arg('status_key')::text, sqlc.arg('setting')::jsonb)
FROM issue i
WHERE i.id = sqlc.arg('issue_id')::uuid
  AND i.workspace_id = sqlc.arg('workspace_id')::uuid
FOR KEY SHARE
ON CONFLICT (issue_id) DO UPDATE
SET model_settings = COALESCE(issue_workflow_state.model_settings, '{}'::jsonb) || excluded.model_settings;

-- name: ClearIssueModelSetting :exec
UPDATE issue_workflow_state
SET model_settings = NULLIF(model_settings - sqlc.arg('status_key')::text, '{}'::jsonb)
WHERE issue_id = sqlc.arg('issue_id')::uuid
  AND workspace_id = sqlc.arg('workspace_id')::uuid;

-- name: SetTaskRunModel :exec
-- What was resolved for a run, copied onto it when it is claimed.
UPDATE agent_task_queue
SET context = jsonb_set(COALESCE(context, '{}'::jsonb), '{run_model}', sqlc.arg('run_model')::jsonb)
WHERE id = sqlc.arg('id');

-- name: PatchTaskRunModel :one
-- What the daemon reports about the models of a run: merged over what was
-- resolved, key by key.
UPDATE agent_task_queue
SET context = jsonb_set(COALESCE(context, '{}'::jsonb), '{run_model}',
        COALESCE(context->'run_model', '{}'::jsonb) || sqlc.arg('patch')::jsonb)
WHERE id = sqlc.arg('id')
RETURNING *;

-- name: HoldClaimedTaskForModel :one
-- A claimed run no model could start goes back to the queue until fire_at, and
-- resolves its model again when it is claimed then.
UPDATE agent_task_queue
SET status = 'queued',
    dispatched_at = NULL,
    prepare_lease_expires_at = NULL,
    fire_at = sqlc.arg('until')::timestamptz,
    context = (COALESCE(context, '{}'::jsonb) - 'run_model')
        || jsonb_build_object('model_wait', sqlc.arg('model_wait')::jsonb)
WHERE id = sqlc.arg('id') AND status = 'dispatched'
RETURNING *;

-- name: DeferQueuedTaskForModel :one
-- The same for the run that takes over from one whose plan ran out on the way.
UPDATE agent_task_queue
SET fire_at = sqlc.arg('until')::timestamptz,
    context = (COALESCE(context, '{}'::jsonb) - 'run_model')
        || jsonb_build_object('model_wait', sqlc.arg('model_wait')::jsonb)
WHERE id = sqlc.arg('id') AND status = 'queued'
RETURNING *;

-- name: ReleaseModelWaits :many
-- A changed choice is tried at once: waiting runs may be claimed again, and wait
-- again if the new rows cannot run either. A NULL issue_id releases the
-- workspace's.
UPDATE agent_task_queue t
SET fire_at = now()
FROM agent a
WHERE a.id = t.agent_id
  AND a.workspace_id = sqlc.arg('workspace_id')::uuid
  AND t.status = 'queued'
  AND t.fire_at > now()
  AND t.context->'model_wait' IS NOT NULL
  AND (sqlc.narg('issue_id')::uuid IS NULL OR t.issue_id = sqlc.narg('issue_id')::uuid)
RETURNING t.*;

-- name: GetIssueCodeWriter :one
-- The run of the task that last changed files, and what it ran on: what the
-- daemon reported, else the model of it that wrote the most.
SELECT t.id,
       (t.context->'run_model'->'ran')::jsonb AS ran,
       COALESCE(u.provider, r.provider, '')::text AS provider,
       COALESCE(u.model, '')::text AS model
FROM agent_task_queue t
JOIN run_file_change f ON f.task_id = t.id AND f.workspace_id = sqlc.arg('workspace_id')::uuid
LEFT JOIN agent_runtime r ON r.id = t.runtime_id
LEFT JOIN LATERAL (
    SELECT tu.provider, tu.model FROM task_usage tu
    WHERE tu.task_id = t.id
    ORDER BY tu.output_tokens DESC, tu.model
    LIMIT 1
) u ON TRUE
WHERE t.issue_id = sqlc.arg('issue_id')::uuid
  AND t.id <> sqlc.arg('task_id')::uuid
  AND jsonb_typeof(f.manifest->'files') = 'array'
  AND f.manifest->'files' <> '[]'::jsonb
ORDER BY COALESCE(t.started_at, t.created_at) DESC, t.id DESC
LIMIT 1;

-- name: GetSessionRunModel :one
-- What the run that left this provider session ran on, when it was chosen for
-- it.
SELECT (context->'run_model'->'ran')::jsonb AS ran
FROM agent_task_queue
WHERE agent_id = sqlc.arg('agent_id')
  AND issue_id = sqlc.arg('issue_id')
  AND session_id = sqlc.arg('session_id')::text
  AND id <> sqlc.arg('task_id')::uuid
  AND status IN ('completed', 'failed', 'cancelled')
ORDER BY completed_at DESC
LIMIT 1;

-- name: GetLastExhaustedRun :one
-- The run a task held for a model is waiting to start again.
SELECT id FROM agent_task_queue
WHERE issue_id = sqlc.arg('issue_id')
  AND context->'run_model'->'exhausted' IS NOT NULL
  AND status IN ('failed', 'cancelled')
ORDER BY completed_at DESC
LIMIT 1;
