-- Serves the list every daemon polls, and the workspace teardown.
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_chat_pull_request_workspace ON chat_pull_request (workspace_id);
