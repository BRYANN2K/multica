CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS idx_issue_workflow_state_issue
    ON issue_workflow_state (issue_id);
