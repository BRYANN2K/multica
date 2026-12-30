-- name: NameChatPullRequest :exec
-- A chat names a pull request, or shows it again. The time is written at most
-- every ten minutes, so a chat left open does not write on each look.
INSERT INTO chat_pull_request (chat_session_id, workspace_id, repo_owner, repo_name, pr_number, opened)
VALUES (@chat_session_id, @workspace_id, lower(@repo_owner::text), lower(@repo_name::text), @pr_number, @opened)
ON CONFLICT (chat_session_id, repo_owner, repo_name, pr_number) DO UPDATE
SET opened = chat_pull_request.opened OR EXCLUDED.opened, seen_at = now()
WHERE (EXCLUDED.opened AND NOT chat_pull_request.opened)
   OR chat_pull_request.seen_at < now() - interval '10 minutes';

-- name: ListChatPullRequests :many
-- What one chat talks about, with the state its pull requests were last read
-- in. The columns follow ListPullRequestsByIssue, so both draw the same card.
SELECT
    c.repo_owner AS named_owner, c.repo_name AS named_repo, c.pr_number AS named_number, c.opened,
    pr.id, pr.workspace_id, pr.installation_id, pr.repo_owner, pr.repo_name,
    pr.pr_number, pr.title, pr.state, pr.html_url, pr.branch, pr.author_login,
    pr.author_avatar_url, pr.merged_at, pr.closed_at, pr.pr_created_at,
    pr.pr_updated_at, pr.head_sha, pr.mergeable_state,
    pr.additions, pr.deletions, pr.changed_files,
    pr.api_mergeable, pr.api_merge_state_status, pr.checks_rollup_state,
    pr.snapshot_head_sha, pr.snapshot_fetched_at,
    k.total AS checks_total, k.passed AS checks_passed, k.failed AS checks_failed,
    k.running AS checks_running, k.failed_names AS failed_check_names, k.running_names AS running_check_names
FROM chat_pull_request c
LEFT JOIN github_pull_request pr ON pr.workspace_id = c.workspace_id
    AND lower(pr.repo_owner) = c.repo_owner AND lower(pr.repo_name) = c.repo_name AND pr.pr_number = c.pr_number
CROSS JOIN LATERAL (
    SELECT
        COUNT(*)::bigint AS total,
        COUNT(*) FILTER (WHERE r.status = 'completed' AND r.conclusion IN ('success','neutral','skipped'))::bigint AS passed,
        COUNT(*) FILTER (WHERE r.status = 'completed' AND r.conclusion IN
            ('failure','cancelled','timed_out','action_required','startup_failure','stale','error'))::bigint AS failed,
        COUNT(*) FILTER (WHERE r.status <> 'completed' OR r.conclusion IS NULL)::bigint AS running,
        COALESCE(array_agg(r.name ORDER BY r.ordinal) FILTER (WHERE r.status = 'completed' AND r.conclusion IN
            ('failure','cancelled','timed_out','action_required','startup_failure','stale','error')), '{}')::text[] AS failed_names,
        COALESCE(array_agg(r.name ORDER BY r.ordinal) FILTER (WHERE r.status <> 'completed' OR r.conclusion IS NULL), '{}')::text[] AS running_names
    FROM github_pull_request_check_run r
    WHERE r.pr_id = pr.id AND r.head_sha = pr.snapshot_head_sha AND pr.snapshot_head_sha <> ''
) k
WHERE c.chat_session_id = @chat_session_id
ORDER BY c.created_at DESC, c.pr_number DESC
LIMIT 100;

-- name: GetWatchedPullRequest :one
-- The facts a watch decides on.
SELECT pr.state, pr.head_sha, pr.snapshot_head_sha, pr.title, pr.html_url, pr.installation_id,
    COALESCE(pr.api_mergeable, '')::text AS mergeable,
    COALESCE(pr.api_merge_state_status, '')::text AS merge_state,
    COALESCE(pr.checks_rollup_state, '')::text AS checks,
    k.total, k.running, k.failed_names, k.failed_runs
FROM github_pull_request pr
CROSS JOIN LATERAL (
    SELECT COUNT(*)::bigint AS total,
        COUNT(*) FILTER (WHERE r.status <> 'completed' OR r.conclusion IS NULL)::bigint AS running,
        COALESCE(array_agg(r.name ORDER BY r.ordinal) FILTER (WHERE r.status = 'completed' AND r.conclusion IN
            ('failure','cancelled','timed_out','action_required','startup_failure','stale','error')), '{}')::text[] AS failed_names,
        -- Changes when a failed check ran again and failed again.
        COALESCE(md5(string_agg(r.name || ' ' || COALESCE(r.details_url, ''), ',' ORDER BY r.name, r.ordinal) FILTER (WHERE r.status = 'completed' AND r.conclusion IN
            ('failure','cancelled','timed_out','action_required','startup_failure','stale','error'))), '')::text AS failed_runs
    FROM github_pull_request_check_run r
    WHERE r.pr_id = pr.id AND r.head_sha = pr.snapshot_head_sha
) k
WHERE pr.workspace_id = @workspace_id
  AND lower(pr.repo_owner) = lower(@repo_owner::text) AND lower(pr.repo_name) = lower(@repo_name::text)
  AND pr.pr_number = @pr_number
ORDER BY pr.updated_at DESC
LIMIT 1;

-- name: FindActiveChatPullRequestWatch :one
SELECT * FROM chat_wakeup
WHERE chat_session_id = @chat_session_id AND status = 'active'
  AND condition->>'type' = 'pull_request' AND condition->>'event' = 'watch'
  AND lower(condition->>'repo') = lower(@repo::text) AND (condition->>'number')::int = @pr_number::int
ORDER BY created_at DESC
LIMIT 1
FOR UPDATE;

-- name: SetChatPullRequestWatch :one
UPDATE chat_wakeup
SET condition = @condition, condition_state = @condition_state, expires_at = @expires_at,
    next_eval_at = now(), last_error = NULL, updated_at = now()
WHERE id = @id AND status = 'active'
RETURNING *;

-- name: CheckInChatPullRequestWatch :one
UPDATE chat_wakeup
SET last_check_note = @note, last_checked_at = now(), last_checkin_task_id = @task_id, updated_at = now()
WHERE id = @id AND status = 'active' AND condition->>'event' = 'watch'
  AND last_task_id = @expected_last_task_id
RETURNING *;

-- name: DeleteChatPullRequests :exec
DELETE FROM chat_pull_request WHERE chat_session_id = $1;

-- name: DeleteChatPullRequestsBySystemRuntimeAgents :exec
DELETE FROM chat_pull_request
WHERE chat_session_id IN (
    SELECT cs.id FROM chat_session cs JOIN agent a ON a.id = cs.agent_id
    WHERE a.runtime_id = $1 AND a.kind = 'system'
);

-- name: ChatTurnRanDuringPullRequestEnd :one
-- Whether a turn of this chat was running when its pull request was merged or
-- closed: that turn did it, and tells the person itself.
SELECT EXISTS (
    SELECT 1 FROM github_pull_request pr
    JOIN agent_task_queue t ON t.chat_session_id = @chat_session_id
    WHERE pr.workspace_id = @workspace_id
      AND lower(pr.repo_owner || '/' || pr.repo_name) = lower(@repo::text) AND pr.pr_number = @pr_number
      AND t.started_at <= COALESCE(pr.merged_at, pr.closed_at)
      AND (t.completed_at IS NULL OR t.completed_at >= COALESCE(pr.merged_at, pr.closed_at))
)::boolean;
