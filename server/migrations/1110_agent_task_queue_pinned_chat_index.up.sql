-- The runs a discussion sent to a runtime that is not their agent's
-- (migration 1109), for the claim poll: only those rows, so it stays small
-- whatever else is queued.
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_agent_task_queue_pinned_chat
    ON agent_task_queue (runtime_id, agent_id)
    WHERE status = 'queued' AND (context->'chat_model'->>'runtime_id') = runtime_id::text;
