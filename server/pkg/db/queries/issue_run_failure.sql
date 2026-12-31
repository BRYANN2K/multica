-- name: ListWorkspaceIssueRunFailures :many
-- The open issues of a workspace whose latest run that ended well or badly
-- ended badly, newest first. The agent task snapshot keeps one outcome per
-- agent, so a failure leaves it as soon as that agent finishes something else.
--
-- A cancelled run is no outcome: it does not hide the failure before it. A run
-- that waits or works, or a retry that is planned, leaves the issue out.
--
-- issue is read through (workspace_id, status), then each issue costs one row of
-- idx_agent_task_queue_issue_latest and one probe of
-- idx_agent_task_queue_issue_unfinished.
SELECT t.*
FROM issue i
JOIN LATERAL (
    SELECT atq.id, atq.agent_id, atq.status, atq.created_at, atq.completed_at
    FROM agent_task_queue atq
    WHERE atq.issue_id = i.id
      AND atq.status IN ('completed', 'failed')
    ORDER BY atq.created_at DESC, atq.id DESC
    LIMIT 1
) latest ON TRUE
JOIN agent_task_queue t ON t.id = latest.id
JOIN agent a ON a.id = latest.agent_id AND a.workspace_id = i.workspace_id
WHERE i.workspace_id = sqlc.arg('workspace_id')::uuid
  AND i.status = ANY(sqlc.arg('statuses')::text[])
  AND latest.status = 'failed'
  AND NOT EXISTS (
      SELECT 1 FROM agent_task_queue busy
      WHERE busy.issue_id = i.id
        AND busy.status IN ('queued', 'deferred', 'dispatched', 'running', 'waiting_local_directory')
        AND (busy.status <> 'deferred' OR busy.retry_of_task_id IS NOT NULL)
  )
ORDER BY latest.completed_at DESC NULLS LAST, latest.created_at DESC, latest.id DESC
LIMIT sqlc.arg('max_rows')::int;
