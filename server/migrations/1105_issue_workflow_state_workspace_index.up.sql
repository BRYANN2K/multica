CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_issue_workflow_state_workspace
    ON issue_workflow_state (workspace_id);
