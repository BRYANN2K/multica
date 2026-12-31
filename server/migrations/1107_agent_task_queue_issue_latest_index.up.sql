CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_agent_task_queue_issue_latest
    ON agent_task_queue (issue_id, created_at DESC, id DESC) INCLUDE (status, completed_at)
    WHERE issue_id IS NOT NULL;
