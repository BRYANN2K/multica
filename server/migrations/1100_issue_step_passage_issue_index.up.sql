CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_issue_step_passage_issue
    ON issue_step_passage (issue_id, status_key, entered_at);
