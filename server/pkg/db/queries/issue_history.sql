-- name: ListHistoryIssues :many
-- The issues of one workspace among the ids asked for, with the project that
-- decides who may see each.
SELECT id, project_id FROM issue
WHERE workspace_id = sqlc.arg('workspace_id') AND id = ANY(sqlc.arg('issue_ids')::uuid[]);

-- name: ListHistoryComments :many
-- ListCommentsForIssue for many issues at once: the newest per_issue comments
-- of each, oldest first.
SELECT id, issue_id, author_type, author_id, content, type, created_at, updated_at, parent_id, workspace_id, resolved_at, resolved_by_type, resolved_by_id, source_task_id, quick_action_id, via_plugin_id, revision, recovery_settled_at, deleted_at, suppressed_agent_ids, pinned_at, pinned_by_type, pinned_by_id, actor_source, actor_source_label, question, question_answer, question_answered_at, question_answer_comment_id, reply_actions, notice FROM comment
WHERE id IN (
    SELECT ranked.id FROM (
        SELECT c.id, row_number() OVER (PARTITION BY c.issue_id ORDER BY c.created_at DESC, c.id DESC) AS place
        FROM comment c
        WHERE c.issue_id = ANY(sqlc.arg('issue_ids')::uuid[]) AND c.workspace_id = sqlc.arg('workspace_id')
    ) AS ranked
    WHERE ranked.place <= sqlc.arg('per_issue')::int
)
ORDER BY created_at ASC, id ASC;

-- name: ListHistoryActivities :many
-- ListActivitiesForIssue for many issues at once, the same actions left out.
SELECT id, workspace_id, issue_id, actor_type, actor_id, action, details, created_at FROM activity_log
WHERE id IN (
    SELECT ranked.id FROM (
        SELECT a.id, row_number() OVER (PARTITION BY a.issue_id ORDER BY a.created_at DESC, a.id DESC) AS place
        FROM activity_log a
        WHERE a.issue_id = ANY(sqlc.arg('issue_ids')::uuid[])
          AND a.action NOT IN ('task_completed', 'task_failed')
    ) AS ranked
    WHERE ranked.place <= sqlc.arg('per_issue')::int
)
ORDER BY created_at ASC, id ASC;

-- name: ListHistoryTasks :many
-- The runs of many issues, in the narrow shape of ListIssueTimelineTasks.
SELECT atq.id, atq.agent_id, atq.issue_id, atq.status, atq.priority,
       atq.dispatched_at, atq.started_at, atq.completed_at,
       CASE WHEN jsonb_typeof(atq.result->'comment') = 'string'
            THEN jsonb_build_object('comment', atq.result->'comment')
       END::jsonb AS result,
       atq.error, atq.created_at, atq.context, atq.runtime_id, atq.work_dir,
       atq.trigger_comment_id, atq.chat_session_id, atq.autopilot_run_id,
       atq.attempt, atq.max_attempts, atq.parent_task_id, atq.failure_reason,
       atq.trigger_summary, atq.is_leader_task, atq.squad_id, atq.escalation_for_task_id,
       atq.originator_user_id, atq.coalesced_comment_ids, atq.delivered_comment_ids,
       atq.originator_source, atq.delegated_from_task_id, atq.retry_of_task_id,
       atq.rerun_of_task_id, atq.rule_version_id, atq.trigger_evidence_kind,
       atq.trigger_evidence_ref_id, atq.accountable_user_id, atq.branch_name,
       atq.durable_work_dir, atq.cancelled_by_type, atq.cancelled_by_id,
       atq.cancelled_by_name, atq.usage_squad_id, atq.doc_id, atq.doc_thread_id,
       atq.doc_comment_id, atq.transcript_purged_at, atq.transcript_purged_by,
       i.title AS issue_title, i.number AS issue_number, w.issue_prefix
FROM agent_task_queue atq
JOIN issue i ON i.id = atq.issue_id
JOIN workspace w ON w.id = i.workspace_id
WHERE atq.issue_id = ANY(sqlc.arg('issue_ids')::uuid[]) AND i.workspace_id = sqlc.arg('workspace_id')
ORDER BY atq.created_at DESC, atq.id;

-- name: ListHistoryTopModels :many
-- The model that wrote the most in each run.
SELECT DISTINCT ON (task_id) task_id, model FROM task_usage
WHERE task_id = ANY(sqlc.arg('task_ids')::uuid[])
ORDER BY task_id, output_tokens DESC, model;
