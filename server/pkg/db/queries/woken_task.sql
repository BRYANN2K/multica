-- name: ExplainUnclaimedTasks :many
-- Why a claim left each of these tasks behind, for the logs and for the
-- daemon's decision to ask again. Diagnosis only: ClaimAgentTask stays the
-- authority. A fence added there and not here reads as 'claimable', which the
-- daemon asks about a bounded number of times. The reasons are listed in
-- pkg/protocol/woken_task.go.
SELECT atq.id, (CASE
    WHEN atq.status <> 'queued' THEN 'status_' || atq.status
    WHEN a.runtime_id IS DISTINCT FROM atq.runtime_id
         AND atq.context->'chat_model'->>'runtime_id' IS DISTINCT FROM atq.runtime_id::text THEN 'agent_moved'
    WHEN r.status <> 'online' THEN 'runtime_offline'
    WHEN atq.fire_at > now() THEN 'model_wait'
    WHEN atq.context->>'wakeup_id' IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM issue_wakeup w
        WHERE w.id = (atq.context->>'wakeup_id')::uuid AND w.disabled_at IS NULL
          AND w.revision = (atq.context->>'wakeup_revision')::bigint
    ) THEN 'wakeup_disabled'
    WHEN EXISTS (
        SELECT 1 FROM agent_task_queue checking
        WHERE checking.agent_id = atq.agent_id
          AND checking.runtime_id = atq.runtime_id
          AND checking.failure_reason = 'cleanup_unconfirmed'
          AND checking.status = 'failed'
          AND checking.result->>'process_cleanup_confirmed' IS DISTINCT FROM 'true'
          AND (checking.result->>'process_cleanup_check_until')::timestamptz > now()
          AND NOT EXISTS (
              SELECT 1 FROM agent_task_queue manual
              WHERE manual.agent_id = atq.agent_id
                AND manual.runtime_id = atq.runtime_id
                AND manual.rerun_of_task_id IS NOT NULL
                AND manual.retry_of_task_id IS NULL
                AND manual.created_at > checking.completed_at
                AND (manual.id = atq.id OR manual.status = 'completed')
          )
    ) THEN 'cleanup_check'
    WHEN EXISTS (
        SELECT 1 FROM agent_task_queue active
        WHERE active.agent_id = atq.agent_id
          AND active.status IN ('dispatched', 'running', 'waiting_local_directory')
          AND (
            (atq.issue_id IS NOT NULL AND active.issue_id = atq.issue_id)
            OR (atq.chat_session_id IS NOT NULL AND active.chat_session_id = atq.chat_session_id)
            OR (atq.doc_id IS NOT NULL AND active.doc_id = atq.doc_id)
            OR (
              atq.issue_id IS NULL
              AND atq.chat_session_id IS NULL
              AND atq.autopilot_run_id IS NULL
              AND atq.doc_id IS NULL
              AND active.issue_id IS NULL
              AND active.chat_session_id IS NULL
              AND active.autopilot_run_id IS NULL
              AND active.doc_id IS NULL
            )
          )
    ) THEN 'conversation_busy'
    WHEN EXISTS (
        SELECT 1 FROM agent_task_queue ahead
        WHERE ahead.chat_session_id = atq.chat_session_id
          AND ahead.agent_id = atq.agent_id
          AND (ahead.runtime_id = atq.runtime_id
               OR ((ahead.context->'chat_model'->>'runtime_id' IS NOT NULL
                    OR atq.context->'chat_model'->>'runtime_id' IS NOT NULL)
                   AND EXISTS (SELECT 1 FROM agent_runtime other
                               WHERE other.id = ahead.runtime_id AND other.status = 'online')))
          AND ahead.status = 'queued'
          AND (-ahead.priority, ahead.created_at, ahead.id) < (-atq.priority, atq.created_at, atq.id)
    ) THEN 'behind_in_chat'
    WHEN (
        SELECT count(*) FROM agent_task_queue running
        WHERE running.agent_id = atq.agent_id
          AND running.status IN ('dispatched', 'running', 'waiting_local_directory')
    ) >= a.max_concurrent_tasks THEN 'agent_at_capacity'
    WHEN r.max_concurrent_tasks IS NOT NULL AND (
        SELECT count(*) FROM agent_task_queue running
        WHERE running.runtime_id = atq.runtime_id
          AND running.status IN ('dispatched', 'running', 'waiting_local_directory')
    ) >= r.max_concurrent_tasks THEN 'runtime_at_capacity'
    ELSE 'claimable'
END)::text AS reason
FROM agent_task_queue atq
JOIN agent a ON a.id = atq.agent_id
JOIN agent_runtime r ON r.id = atq.runtime_id
WHERE atq.id = ANY(@task_ids::uuid[])
  AND atq.runtime_id = ANY(@runtime_ids::uuid[]);
