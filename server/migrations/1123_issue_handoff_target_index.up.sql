CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_issue_handoff_target
    ON issue_handoff (target_issue_id);
