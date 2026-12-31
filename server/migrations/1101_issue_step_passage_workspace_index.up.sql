CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_issue_step_passage_workspace
    ON issue_step_passage (workspace_id, entered_at);
