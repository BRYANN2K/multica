-- name: ListBranchableChatTasks :many
-- The runs a chat can continue from: they ended well, their provider session
-- can be cut at their turn, and their agent or their discussion still works on
-- the machine that holds that session.
SELECT q.id
FROM agent_task_queue q
JOIN agent a ON a.id = q.agent_id AND a.archived_at IS NULL
JOIN chat_session cs ON cs.id = q.chat_session_id
WHERE q.id = ANY(@task_ids::uuid[])
  AND (a.runtime_id = q.runtime_id
    -- Or the discussion sent the run to a runtime of its own, which the chat's
    -- member may still use (the rule of RuntimeAllowsUser).
    OR (q.context->'chat_model'->>'runtime_id' = q.runtime_id::text AND EXISTS (
        SELECT 1 FROM agent_runtime r
        JOIN member lender ON lender.workspace_id = r.workspace_id AND lender.user_id = r.owner_id AND lender.role <> 'guest'
        WHERE r.id = q.runtime_id AND r.workspace_id = cs.workspace_id
          AND (r.owner_id = cs.creator_id OR r.visibility = 'public' OR cs.creator_id = ANY(r.shared_with)))))
  AND q.status = 'completed'
  AND COALESCE(q.result->>'session_id', '') <> ''
  AND COALESCE(q.result->>'turn_point', '') <> '';

-- name: GetChatBranchPoint :one
-- Same conditions as ListBranchableChatTasks, from the answer the member chose.
SELECT q.agent_id, q.runtime_id,
       (q.result->>'session_id')::text AS provider_session_id,
       (q.result->>'turn_point')::text AS turn_point,
       COALESCE(q.result->>'work_dir', '')::text AS work_dir,
       q.context
FROM chat_message m
JOIN agent_task_queue q ON q.id = m.task_id
JOIN agent a ON a.id = q.agent_id AND a.archived_at IS NULL
JOIN chat_session cs ON cs.id = m.chat_session_id
WHERE m.id = @message_id AND m.chat_session_id = @chat_session_id
  AND (a.runtime_id = q.runtime_id
    -- Or the discussion sent the run to a runtime of its own, which the chat's
    -- member may still use (the rule of RuntimeAllowsUser).
    OR (q.context->'chat_model'->>'runtime_id' = q.runtime_id::text AND EXISTS (
        SELECT 1 FROM agent_runtime r
        JOIN member lender ON lender.workspace_id = r.workspace_id AND lender.user_id = r.owner_id AND lender.role <> 'guest'
        WHERE r.id = q.runtime_id AND r.workspace_id = cs.workspace_id
          AND (r.owner_id = cs.creator_id OR r.visibility = 'public' OR cs.creator_id = ANY(r.shared_with)))))
  AND m.role = 'assistant'
  AND q.status = 'completed'
  AND COALESCE(q.result->>'session_id', '') <> ''
  AND COALESCE(q.result->>'turn_point', '') <> '';

-- name: CreateChatBranch :exec
INSERT INTO chat_branch (chat_session_id, workspace_id, source_session_id, source_message_id, provider_session_id, turn_point)
VALUES ($1, $2, $3, $4, $5, $6);

-- name: GetChatBranch :one
SELECT * FROM chat_branch WHERE chat_session_id = $1;

-- name: ListChatBranchSources :many
-- What a chat shows of the one it came from. A deleted source leaves its
-- columns empty, and the chat still says that it is a branch.
SELECT b.chat_session_id, b.source_session_id, b.source_message_id,
       (s.id IS NOT NULL)::boolean AS source_exists,
       COALESCE(s.title, '')::text AS source_title,
       COALESCE(m.content, '')::text AS source_content
FROM chat_branch b
LEFT JOIN chat_session s ON s.id = b.source_session_id AND s.workspace_id = b.workspace_id
LEFT JOIN chat_message m ON m.id = b.source_message_id AND m.chat_session_id = b.source_session_id
WHERE b.chat_session_id = ANY(@chat_session_ids::uuid[]);

-- name: DeleteChatBranch :exec
DELETE FROM chat_branch WHERE chat_session_id = $1;

-- name: DeleteChatBranchesBySystemRuntimeAgents :exec
DELETE FROM chat_branch
WHERE chat_session_id IN (
    SELECT cs.id FROM chat_session cs JOIN agent a ON a.id = cs.agent_id
    WHERE a.runtime_id = $1 AND a.kind = 'system'
);
