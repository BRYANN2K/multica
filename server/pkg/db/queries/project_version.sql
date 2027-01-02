-- =====================
-- Versions and the arrivals of their merges
-- =====================

-- name: CreateProjectVersion :one
INSERT INTO project_version (
    workspace_id, project_id, issue_id, repository, road, content, origin, released_at, created_by_type, created_by_id
) VALUES (
    sqlc.arg('workspace_id'), sqlc.arg('project_id'), sqlc.arg('issue_id'), sqlc.arg('repository'),
    sqlc.arg('road'), sqlc.arg('content'), sqlc.arg('origin'), sqlc.narg('released_at'),
    sqlc.arg('created_by_type'), sqlc.narg('created_by_id')
) RETURNING *;

-- name: GetOpenProjectVersion :one
-- The version of a repository still on its road: not released, and its task
-- neither finished nor given up.
SELECT v.* FROM project_version v
JOIN issue i ON i.id = v.issue_id AND i.workspace_id = v.workspace_id
WHERE v.workspace_id = sqlc.arg('workspace_id') AND v.project_id = sqlc.arg('project_id')
  AND v.repository = sqlc.arg('repository') AND v.released_at IS NULL
  AND i.status NOT IN ('done', 'cancelled')
  AND NOT EXISTS (
    SELECT 1 FROM issue_status s
    WHERE s.workspace_id = i.workspace_id AND s.key = i.status AND s.category IN ('done', 'closed')
  )
ORDER BY v.created_at DESC, v.id DESC
LIMIT 1;

-- name: GetProjectVersionByIssue :one
SELECT * FROM project_version WHERE workspace_id = sqlc.arg('workspace_id') AND issue_id = sqlc.arg('issue_id');

-- name: ListProjectVersions :many
SELECT v.* FROM project_version v
WHERE v.workspace_id = sqlc.arg('workspace_id') AND v.project_id = sqlc.arg('project_id')
ORDER BY v.created_at DESC, v.id DESC
LIMIT sqlc.arg('max_rows');

-- name: UpdateProjectVersion :one
UPDATE project_version
SET content = sqlc.arg('content'), released_at = sqlc.narg('released_at'), updated_at = now()
WHERE id = sqlc.arg('id') AND workspace_id = sqlc.arg('workspace_id')
RETURNING *;

-- name: CreateVersionArrival :execrows
INSERT INTO version_arrival (
    workspace_id, project_id, version_id, repository, branch, pull_request_id, pr_number,
    merged_at, content_until, skipped_branches
) VALUES (
    sqlc.arg('workspace_id'), sqlc.arg('project_id'), sqlc.narg('version_id'), sqlc.arg('repository'),
    sqlc.arg('branch'), sqlc.arg('pull_request_id'), sqlc.arg('pr_number'), sqlc.arg('merged_at'),
    sqlc.narg('content_until'), sqlc.arg('skipped_branches')::text[]
) ON CONFLICT (workspace_id, project_id, pull_request_id) DO NOTHING;

-- name: ListVersionArrivals :many
-- The arrivals of one repository of a project, newest merge first.
SELECT * FROM version_arrival
WHERE workspace_id = sqlc.arg('workspace_id') AND project_id = sqlc.arg('project_id')
  AND repository = sqlc.arg('repository')
ORDER BY merged_at DESC, pr_number DESC
LIMIT 500;

-- name: ListVersionArrivalsOfVersion :many
SELECT * FROM version_arrival WHERE version_id = sqlc.arg('version_id') ORDER BY merged_at, pr_number;

-- name: MarkVersionArrivalReverted :execrows
UPDATE version_arrival SET reverted_by_number = sqlc.arg('reverted_by_number')
WHERE workspace_id = sqlc.arg('workspace_id') AND project_id = sqlc.arg('project_id')
  AND repository = sqlc.arg('repository') AND pr_number = sqlc.arg('pr_number')
  AND branch = sqlc.arg('branch') AND reverted_by_number IS NULL;

-- name: ListMergedPullRequestsOfRepository :many
-- What a repository merged into the given branches since a time.
SELECT id, pr_number, title, html_url, COALESCE(branch, '')::text AS head_branch, base_ref::text AS base_branch,
       merged_at, reverts_number
FROM github_pull_request
WHERE workspace_id = sqlc.arg('workspace_id')
  AND lower(repo_owner) = sqlc.arg('repo_owner')::text AND lower(repo_name) = sqlc.arg('repo_name')::text
  AND state = 'merged' AND merged_at IS NOT NULL
  AND base_ref = ANY(sqlc.arg('base_branches')::text[])
  AND (sqlc.narg('since')::timestamptz IS NULL OR merged_at > sqlc.narg('since')::timestamptz)
ORDER BY merged_at, pr_number;

-- name: ListPullRequestTasks :many
-- The tasks of a project that pull requests are linked to, versions left out.
SELECT l.pull_request_id, i.id, i.number, i.title, i.status
FROM issue_pull_request l
JOIN issue i ON i.id = l.issue_id
WHERE l.pull_request_id = ANY(sqlc.arg('pull_request_ids')::uuid[])
  AND i.workspace_id = sqlc.arg('workspace_id') AND i.project_id = sqlc.arg('project_id')
  AND NOT EXISTS (SELECT 1 FROM project_version v WHERE v.issue_id = i.id)
ORDER BY i.number;

-- name: FindPromotionCard :one
-- The card the release line made to promote one branch into the next.
SELECT i.* FROM issue i
WHERE i.workspace_id = sqlc.arg('workspace_id') AND i.project_id = sqlc.arg('project_id')
  AND i.metadata @> jsonb_build_object('promotion', sqlc.arg('promotion')::text)
  AND i.status NOT IN ('done', 'cancelled')
  AND NOT EXISTS (
    SELECT 1 FROM issue_status s
    WHERE s.workspace_id = i.workspace_id AND s.key = i.status AND s.category IN ('done', 'closed')
  )
  AND NOT EXISTS (SELECT 1 FROM project_version v WHERE v.issue_id = i.id)
ORDER BY i.created_at DESC
LIMIT 1;

-- name: SetProjectDeliverySettings :one
UPDATE project SET
    version_workflow_id = sqlc.narg('version_workflow_id'),
    reopen_forbidden = sqlc.arg('reopen_forbidden'),
    updated_at = now()
WHERE id = sqlc.arg('id') AND workspace_id = sqlc.arg('workspace_id')
RETURNING *;

-- name: DeleteProjectVersionsByProject :exec
WITH arrivals AS (
    DELETE FROM version_arrival
    WHERE version_arrival.workspace_id = sqlc.arg('workspace_id') AND version_arrival.project_id = sqlc.arg('project_id')
)
DELETE FROM project_version
WHERE project_version.workspace_id = sqlc.arg('workspace_id') AND project_version.project_id = sqlc.arg('project_id');

-- name: DeleteWorkspaceProjectVersions :exec
WITH arrivals AS (
    DELETE FROM version_arrival WHERE version_arrival.workspace_id = sqlc.arg('workspace_id')::uuid
)
DELETE FROM project_version WHERE project_version.workspace_id = sqlc.arg('workspace_id')::uuid;
