CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_issue_workspace_workflow
    ON issue (workspace_id, workflow_id)
    WHERE workflow_id IS NOT NULL;
