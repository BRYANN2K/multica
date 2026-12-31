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

-- name: ListPinnedChatClaimCandidates :many
-- Discussion runs queued on a runtime that is not their agent's, which
-- ListClaimCandidateAgents cannot see: it reads each agent's own runtime.
SELECT DISTINCT atq.agent_id, atq.runtime_id
FROM agent_task_queue atq
JOIN agent a ON a.id = atq.agent_id
WHERE atq.runtime_id = ANY(@runtime_ids::uuid[])
  AND atq.status = 'queued'
  AND atq.context->'chat_model'->>'runtime_id' = atq.runtime_id::text
  AND a.runtime_id IS DISTINCT FROM atq.runtime_id;

-- name: HasPinnedChatTask :one
SELECT EXISTS (
    SELECT 1 FROM agent_task_queue
    WHERE agent_id = @agent_id
      AND runtime_id = @runtime_id
      AND status = 'queued'
      AND context->'chat_model'->>'runtime_id' = runtime_id::text
);

-- name: GetChatSessionRunModel :one
-- The model the discussion chose for the run that left this provider session.
SELECT (context->'chat_model' IS NOT NULL)::boolean AS chosen,
       COALESCE(context->'chat_model'->>'model', '')::text AS model,
       COALESCE(context->'chat_model'->>'thinking_level', '')::text AS thinking_level
FROM agent_task_queue
WHERE chat_session_id = @chat_session_id
  AND session_id = sqlc.arg('session_id')::text
  AND status IN ('completed', 'failed', 'cancelled')
ORDER BY completed_at DESC
LIMIT 1;
