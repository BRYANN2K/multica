CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_issue_handoff_key
    ON issue_handoff (workspace_id, dedupe_key);
