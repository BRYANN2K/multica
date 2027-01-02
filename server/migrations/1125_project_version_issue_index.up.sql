CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS uq_project_version_issue
    ON project_version (issue_id);
