-- Going back: stop the newer server, run this, and only then start the older one.
-- The older server claims a run only on its agent's runtime, so a run sent
-- elsewhere would wait for ever.
-- `migrate down` rolls back every migration, so run by hand: the down file of
-- 1110 on its own, then this one with `psql --single-transaction` (its timeouts
-- need one), then delete the two rows from schema_migrations.
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '10s';
-- An automation whose chat turn is cancelled here fails with it; the older
-- server's reconciler then releases its quota reservation.
WITH cancelled AS (
UPDATE agent_task_queue t
SET status = 'cancelled', completed_at = now(), prepare_lease_expires_at = NULL,
    cancelled_by_type = 'system', cancelled_by_id = NULL, cancelled_by_name = NULL,
    error = 'This run was waiting for a runtime chosen for its discussion. The server was rolled back and cannot send it there; send the message again.'
FROM agent a
WHERE a.id = t.agent_id
  AND t.status IN ('queued', 'deferred')
  AND t.context->'chat_model'->>'runtime_id' = t.runtime_id::text
  AND a.runtime_id IS DISTINCT FROM t.runtime_id
RETURNING t.autopilot_run_id, t.error
)
UPDATE autopilot_run run
SET status = 'failed', completed_at = now(), failure_reason = cancelled.error
FROM cancelled
WHERE run.id = cancelled.autopilot_run_id
  AND run.issue_id IS NULL
  AND run.status NOT IN ('completed', 'failed', 'skipped');
ALTER TABLE chat_session DROP COLUMN IF EXISTS model_override;
