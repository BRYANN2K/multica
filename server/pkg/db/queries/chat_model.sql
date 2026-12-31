-- The model of a discussion (migration 1109). CreateChatTask copies it onto
-- each run as context->'chat_model', with its runtime_id only when the run goes
-- to a runtime that is not the agent's.

-- name: SetChatSessionModel :one
-- NULL goes back to the agent's model. updated_at is left alone, so choosing a
-- model does not reorder the discussions.
UPDATE chat_session
SET model_override = sqlc.narg('model_override')
WHERE id = sqlc.arg('id')
RETURNING *;

-- name: HasPinnedChatTask :one
SELECT EXISTS (
    SELECT 1 FROM agent_task_queue
    WHERE agent_id = @agent_id
      AND runtime_id = @runtime_id
      AND status = 'queued'
      AND context->'chat_model'->>'runtime_id' = runtime_id::text
);

-- name: HasPinnedChatRunOnRuntime :one
-- Whether the discussion's choice ever sent one of its runs to this runtime.
SELECT EXISTS (
    SELECT 1 FROM agent_task_queue
    WHERE chat_session_id = @chat_session_id
      AND runtime_id = @runtime_id
      AND context->'chat_model'->>'runtime_id' = runtime_id::text
);

-- name: GetChatSessionRunModel :one
-- The model the discussion chose for the run that left this provider session.
-- A choice made for another tool than the run's runtime was ignored, so it does
-- not count.
SELECT COALESCE(t.context->'chat_model'->>'provider' = r.provider, t.context->'chat_model' IS NOT NULL)::boolean AS chosen,
       COALESCE(t.context->'chat_model'->>'model', '')::text AS model,
       COALESCE(t.context->'chat_model'->>'thinking_level', '')::text AS thinking_level
FROM agent_task_queue t
LEFT JOIN agent_runtime r ON r.id = t.runtime_id
WHERE t.chat_session_id = @chat_session_id
  AND t.session_id = sqlc.arg('session_id')::text
  AND t.status IN ('completed', 'failed', 'cancelled')
ORDER BY t.completed_at DESC
LIMIT 1;

-- name: RerouteWaitingChatRuns :many
-- The runs of a discussion no daemon has been given, waiting on a runtime that
-- is not online or is going away (gone_runtime_ids), take the discussion's
-- current choice, as CreateChatTask would give it to a new message. They keep
-- their place in the queue. A run held for two-step verification is queued
-- again, so it is asked about the machine it lands on.
-- Keep the pin in step with CreateChatTask.
WITH target AS MATERIALIZED (
    SELECT cs.id AS chat_session_id, a.id AS agent_id,
           COALESCE(pin.runtime_id, a.runtime_id) AS runtime_id, pin.chat_model
    FROM chat_session cs
    JOIN agent a ON a.id = cs.agent_id AND a.archived_at IS NULL
    LEFT JOIN LATERAL (
        SELECT r.id AS runtime_id,
               jsonb_strip_nulls(jsonb_build_object(
                   'runtime_id', CASE WHEN r.id IS DISTINCT FROM a.runtime_id THEN r.id END,
                   'provider', r.provider,
                   'model', cs.model_override->>'model',
                   'thinking_level', cs.model_override->>'thinking_level',
                   'service_tier', cs.model_override->>'service_tier')) AS chat_model
        FROM agent_runtime r
        WHERE r.id = COALESCE((cs.model_override->>'runtime_id')::uuid, a.runtime_id)
          AND r.workspace_id = a.workspace_id
          AND r.provider = cs.model_override->>'provider'
          AND cs.model_override->>'agent_id' = a.id::text
          AND r.id <> ALL(@gone_runtime_ids::uuid[])
          AND (r.id = a.runtime_id
               OR (r.owner_id IS NOT NULL AND a.owner_id IS NOT NULL
                   AND (r.owner_id = a.owner_id OR r.visibility = 'public' OR a.owner_id = ANY(r.shared_with))
                   AND EXISTS (SELECT 1 FROM member m
                               WHERE m.workspace_id = r.workspace_id AND m.user_id = r.owner_id AND m.role <> 'guest')))
    ) pin ON TRUE
    WHERE cs.id = @chat_session_id
)
UPDATE agent_task_queue t
SET runtime_id = target.runtime_id,
    context = CASE WHEN target.chat_model IS NULL
                   THEN NULLIF(t.context - 'chat_model' - 'two_factor_hold', '{}'::jsonb)
                   ELSE (COALESCE(t.context, '{}'::jsonb) - 'two_factor_hold') || jsonb_build_object('chat_model', target.chat_model)
              END,
    status = CASE WHEN t.context->>'two_factor_hold' IS NOT NULL THEN 'queued' ELSE t.status END,
    -- A provider session stays with the runtime that recorded it.
    session_id = CASE WHEN t.runtime_id = target.runtime_id THEN t.session_id END
FROM target
WHERE t.chat_session_id = target.chat_session_id
  AND t.agent_id = target.agent_id
  AND t.status IN ('queued', 'deferred')
  AND target.runtime_id <> ALL(@gone_runtime_ids::uuid[])
  AND (t.runtime_id = ANY(@gone_runtime_ids::uuid[])
       OR NOT EXISTS (SELECT 1 FROM agent_runtime waiting WHERE waiting.id = t.runtime_id AND waiting.status = 'online'))
  AND lock_task_owner_rows(t.agent_id, NULL, target.runtime_id)
RETURNING t.*;

-- name: ListChatSessionsWaitingOnRuntimes :many
-- Discussions with a run no daemon has been given on one of these runtimes,
-- while their agent is bound to another.
SELECT DISTINCT t.chat_session_id
FROM agent_task_queue t
JOIN agent a ON a.id = t.agent_id
WHERE t.runtime_id = ANY(@runtime_ids::uuid[])
  AND t.status IN ('queued', 'deferred')
  AND t.chat_session_id IS NOT NULL
  AND a.archived_at IS NULL
  AND a.runtime_id <> ALL(@runtime_ids::uuid[]);

-- name: ListOtherRuntimesWaitingInChat :many
-- Where else a discussion has a message waiting, so that the end of a run can
-- wake that runtime too.
SELECT DISTINCT runtime_id
FROM agent_task_queue
WHERE chat_session_id = @chat_session_id
  AND status = 'queued'
  AND runtime_id <> @runtime_id;

-- name: LockChatSessionsChoosingRuntimes :exec
-- Taken with a runtime teardown's or merge's other session locks, before the
-- runtime is locked against enqueues.
SELECT id FROM chat_session
WHERE workspace_id = ANY(ARRAY(SELECT r.workspace_id FROM agent_runtime r WHERE r.id = ANY(@runtime_ids::uuid[])))
  AND model_override->>'runtime_id' = ANY((@runtime_ids::uuid[])::text[])
ORDER BY id
FOR NO KEY UPDATE;

-- name: LockChatSessionsChoosingRuntimesNoWait :exec
-- The same for retirement and GC, which hold the runtime already.
SELECT id FROM chat_session
WHERE workspace_id = ANY(ARRAY(SELECT r.workspace_id FROM agent_runtime r WHERE r.id = ANY(@runtime_ids::uuid[])))
  AND model_override->>'runtime_id' = ANY((@runtime_ids::uuid[])::text[])
ORDER BY id
FOR NO KEY UPDATE NOWAIT;

-- name: ClearChatModelsOnRuntime :many
-- A deleted runtime takes the choices that name it: those discussions go back
-- to their agent's model.
UPDATE chat_session
SET model_override = NULL
WHERE workspace_id = @workspace_id
  AND model_override->>'runtime_id' = (@runtime_id::uuid)::text
RETURNING *;

-- name: RepointChatModelRuntime :many
-- A merged runtime keeps the choices that named the old row.
UPDATE chat_session
SET model_override = jsonb_set(model_override, '{runtime_id}', to_jsonb((@new_runtime_id::uuid)::text))
WHERE workspace_id = (SELECT r.workspace_id FROM agent_runtime r WHERE r.id = @new_runtime_id::uuid)
  AND model_override->>'runtime_id' = (@old_runtime_id::uuid)::text
RETURNING *;
