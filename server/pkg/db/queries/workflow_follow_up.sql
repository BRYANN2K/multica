-- name: GetIssueContinuation :one
-- What could still move an issue on after a run on it ended. Each column is
-- one way the work resumes by itself, or one party it is known to wait for;
-- an issue with none of them stays where it is until somebody notices.
SELECT
    EXISTS (
        SELECT 1 FROM agent_task_queue t
        WHERE t.issue_id = i.id
          AND t.status IN ('queued', 'dispatched', 'running', 'waiting_local_directory', 'deferred')
    )::boolean AS has_open_run,
    EXISTS (
        SELECT 1 FROM issue_wakeup w
        WHERE w.issue_id = i.id AND w.enabled AND w.system_rule IS NULL
    )::boolean AS has_wakeup,
    issue_has_open_blockers(i.workspace_id, i.id)::boolean AS blocked,
    EXISTS (
        SELECT 1 FROM issue child
        WHERE child.parent_issue_id = i.id AND child.workspace_id = i.workspace_id
          AND child.status NOT IN ('done', 'cancelled')
          AND NOT EXISTS (
              SELECT 1 FROM issue_status s
              WHERE s.workspace_id = child.workspace_id AND s.key = child.status AND s.category IN ('done', 'closed')
          )
    )::boolean AS has_open_children,
    (EXISTS (
        SELECT 1 FROM comment c
        WHERE c.issue_id = i.id AND c.question IS NOT NULL
          AND c.question_answered_at IS NULL AND c.deleted_at IS NULL
    ) OR EXISTS (
        SELECT 1 FROM app_action_request r
        WHERE r.workspace_id = i.workspace_id AND r.issue_id = i.id AND r.status = 'pending'
    ))::boolean AS has_open_question
FROM issue i
WHERE i.id = @issue_id;

-- name: ListAgentCommentContentsForTask :many
SELECT content FROM comment
WHERE source_task_id = sqlc.arg(task_id)::uuid AND author_type = 'agent' AND deleted_at IS NULL;

-- name: ClaimStepFollowUp :execrows
-- Marks a finished run as the one whose step gets the automatic follow-up.
-- No row means the step already had its follow-up: entering a step stamps
-- issue.status_changed_at, so an issue that comes back to it starts over.
UPDATE agent_task_queue t
SET context = COALESCE(t.context, '{}'::jsonb) || '{"step_follow_up":true}'::jsonb
FROM issue i
WHERE t.id = @task_id AND i.id = t.issue_id
  AND NOT EXISTS (
      SELECT 1 FROM agent_task_queue earlier
      WHERE earlier.issue_id = t.issue_id
        AND earlier.context ? 'step_follow_up'
        AND earlier.completed_at >= i.status_changed_at
  );

-- name: HasStepStalledNotice :one
SELECT EXISTS (
    SELECT 1 FROM inbox_item n JOIN issue i ON i.id = n.issue_id
    WHERE n.issue_id = @issue_id AND n.type = 'step_stalled' AND n.created_at >= i.status_changed_at
)::boolean;
