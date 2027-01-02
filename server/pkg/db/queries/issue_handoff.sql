-- =====================
-- Links between tasks: passed on, findings, questions back, versions
-- =====================

-- name: LockIssueHandoffKey :exec
-- One act at a time for one key: two clicks, a retry or two machines.
SELECT pg_advisory_xact_lock(hashtextextended(sqlc.arg('key')::text, 0));

-- name: CreateIssueHandoff :one
INSERT INTO issue_handoff (
    workspace_id, kind, source_issue_id, target_issue_id, dedupe_key, from_studio, to_studio,
    from_status_key, contract, question, actor_type, actor_id
) VALUES (
    sqlc.arg('workspace_id'), sqlc.arg('kind'), sqlc.narg('source_issue_id'), sqlc.arg('target_issue_id'),
    sqlc.arg('dedupe_key'), sqlc.narg('from_studio'), sqlc.narg('to_studio'), sqlc.arg('from_status_key'),
    sqlc.narg('contract'), sqlc.arg('question'), sqlc.arg('actor_type'), sqlc.narg('actor_id')
) RETURNING *;

-- name: FindLiveIssueHandoff :one
-- The act a key already did, while its task still stands for it: a cancelled
-- one releases the key, and with while_open a finished one does too.
SELECT h.* FROM issue_handoff h
JOIN issue i ON i.id = h.target_issue_id AND i.workspace_id = h.workspace_id
WHERE h.workspace_id = sqlc.arg('workspace_id') AND h.dedupe_key = sqlc.arg('dedupe_key')
  AND i.status <> 'cancelled'
  AND NOT (sqlc.arg('while_open')::boolean AND i.status = 'done')
  AND NOT EXISTS (
    SELECT 1 FROM issue_status s
    WHERE s.workspace_id = i.workspace_id AND s.key = i.status
      AND (s.category = 'closed' OR (sqlc.arg('while_open')::boolean AND s.category = 'done'))
  )
ORDER BY h.created_at DESC, h.id DESC
LIMIT 1;

-- name: ListIssueHandoffsOfIssue :many
SELECT * FROM issue_handoff
WHERE workspace_id = sqlc.arg('workspace_id')
  AND (target_issue_id = sqlc.arg('issue_id')::uuid OR source_issue_id = sqlc.arg('issue_id')::uuid)
ORDER BY created_at, id;

-- name: ListIssueHandoffPaths :many
-- Where each task came from and what came out of it, for many tasks at once:
-- a page asks once. Questions are not followed, they can loop back; a version
-- is followed from the task it takes, never back to all it takes.
WITH RECURSIVE up AS (
    SELECT r.id::uuid AS root, r.id::uuid AS issue_id, 0 AS depth, ''::text AS kind
    FROM unnest(sqlc.arg('issue_ids')::uuid[]) AS r(id)
  UNION
    SELECT up.root, h.source_issue_id, up.depth - 1, h.kind
    FROM up
    JOIN issue_handoff h ON h.target_issue_id = up.issue_id
    WHERE h.workspace_id = sqlc.arg('workspace_id') AND h.kind IN ('passed', 'finding')
      AND h.source_issue_id IS NOT NULL AND up.depth > -32
), down AS (
    SELECT r.id::uuid AS root, r.id::uuid AS issue_id, 0 AS depth, ''::text AS kind
    FROM unnest(sqlc.arg('issue_ids')::uuid[]) AS r(id)
  UNION
    SELECT down.root, h.target_issue_id, down.depth + 1, h.kind
    FROM down
    JOIN issue_handoff h ON h.source_issue_id = down.issue_id
    WHERE h.workspace_id = sqlc.arg('workspace_id') AND h.kind IN ('passed', 'finding', 'version')
      AND down.depth < 32
), path AS (
    SELECT * FROM up WHERE up.depth < 0
  UNION ALL
    SELECT * FROM down
)
SELECT path.root::uuid AS root, path.issue_id::uuid AS issue_id, path.depth::int AS depth, path.kind::text AS kind,
       i.number, i.title, i.status, i.project_id, COALESCE(i.workflow_id, p.workflow_id)::uuid AS workflow_id
FROM path
JOIN issue i ON i.id = path.issue_id AND i.workspace_id = sqlc.arg('workspace_id')
LEFT JOIN project p ON p.id = i.project_id AND p.workspace_id = i.workspace_id
ORDER BY path.root, path.depth, i.number;

-- name: ListPassedIssues :many
-- The tasks that are one piece of work passed from studio to studio, for many
-- tasks at once, each with the one it was passed from.
WITH RECURSIVE line AS (
    SELECT r.id::uuid AS issue_id FROM unnest(sqlc.arg('issue_ids')::uuid[]) AS r(id)
  UNION
    SELECT CASE WHEN h.source_issue_id = line.issue_id THEN h.target_issue_id ELSE h.source_issue_id END
    FROM line
    JOIN issue_handoff h ON h.source_issue_id = line.issue_id OR h.target_issue_id = line.issue_id
    WHERE h.workspace_id = sqlc.arg('workspace_id') AND h.kind = 'passed' AND h.source_issue_id IS NOT NULL
)
SELECT i.id, i.number, i.title, i.status, i.project_id, COALESCE(i.workflow_id, p.workflow_id)::uuid AS workflow_id,
       (SELECT h.source_issue_id FROM issue_handoff h
        WHERE h.workspace_id = i.workspace_id AND h.target_issue_id = i.id AND h.kind = 'passed'
        ORDER BY h.created_at DESC, h.id DESC LIMIT 1)::uuid AS passed_from
FROM line
JOIN issue i ON i.id = line.issue_id AND i.workspace_id = sqlc.arg('workspace_id')
LEFT JOIN project p ON p.id = i.project_id AND p.workspace_id = i.workspace_id
ORDER BY i.number;

-- name: ListHandoffIssues :many
-- The ends of links, with the workflow each one follows.
SELECT i.id, i.number, i.title, i.status, i.project_id, COALESCE(i.workflow_id, p.workflow_id)::uuid AS workflow_id
FROM issue i
LEFT JOIN project p ON p.id = i.project_id AND p.workspace_id = i.workspace_id
WHERE i.workspace_id = sqlc.arg('workspace_id') AND i.id = ANY(sqlc.arg('issue_ids')::uuid[]);

-- name: DeleteIssueHandoffsOfVersion :exec
DELETE FROM issue_handoff
WHERE workspace_id = sqlc.arg('workspace_id') AND target_issue_id = sqlc.arg('issue_id') AND kind = 'version';

-- name: DeleteWorkspaceIssueHandoffs :exec
DELETE FROM issue_handoff WHERE workspace_id = sqlc.arg('workspace_id')::uuid;
