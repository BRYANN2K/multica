CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_issue_verdict_workspace
    ON issue_verdict (workspace_id);
