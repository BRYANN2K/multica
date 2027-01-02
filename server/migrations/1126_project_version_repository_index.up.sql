CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_project_version_repository
    ON project_version (workspace_id, project_id, repository);
