CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS uq_version_arrival_pull_request
    ON version_arrival (workspace_id, project_id, pull_request_id);
