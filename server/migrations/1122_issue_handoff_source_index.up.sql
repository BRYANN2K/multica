CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_issue_handoff_source
    ON issue_handoff (source_issue_id);
