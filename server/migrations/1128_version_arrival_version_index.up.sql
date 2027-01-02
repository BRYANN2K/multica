CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_version_arrival_version
    ON version_arrival (version_id);
