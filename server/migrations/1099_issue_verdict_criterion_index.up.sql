CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS idx_issue_verdict_issue_criterion
    ON issue_verdict (issue_id, criterion_key);
