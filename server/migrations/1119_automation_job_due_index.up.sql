CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_autopilot_job_due ON autopilot_job (due_at) WHERE done_at IS NULL;
