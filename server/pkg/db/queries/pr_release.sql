-- =====================
-- After a merge: where the task goes, and what publishes
-- =====================

-- name: SetGitHubPullRequestBaseRef :exec
UPDATE github_pull_request SET base_ref = sqlc.arg('base_ref')::text
WHERE id = sqlc.arg('id') AND base_ref IS DISTINCT FROM sqlc.arg('base_ref')::text;

-- name: ListIssuePullRequestBases :many
-- The GitHub pull requests of a task that are merged or may still be, with the
-- branch each goes into. A base nobody reported is an empty string.
SELECT pr.id, pr.repo_owner, pr.repo_name, COALESCE(pr.base_ref, '')::text AS base_ref
FROM github_pull_request pr
JOIN issue_pull_request ipr ON ipr.pull_request_id = pr.id
WHERE ipr.issue_id = $1 AND pr.state <> 'closed';

-- name: IssueSharesPullRequestWithParent :one
-- A sub-task merged by the pull request of its parent: the parent carries what
-- comes after the merge for both.
SELECT EXISTS (
    SELECT 1 FROM issue_pull_request child
    JOIN issue_pull_request parent ON parent.pull_request_id = child.pull_request_id
    WHERE child.issue_id = sqlc.arg('issue_id') AND parent.issue_id = sqlc.arg('parent_issue_id')
)::boolean AS shared;

-- name: ListReleaseRepositories :many
-- Every repository of a project in use that names the branch it publishes from.
SELECT r.project_id, r.resource_ref
FROM project_resource r
JOIN project p ON p.id = r.project_id
WHERE r.workspace_id = $1
  AND r.resource_type = 'github_repo'
  AND COALESCE(r.resource_ref->>'release_branch', '') <> ''
  AND p.archived_at IS NULL
ORDER BY r.created_at, r.id;

-- name: NotePullRequestRelease :execrows
-- Takes a merged pull request as a release, once.
UPDATE github_pull_request SET release_noted_at = now()
WHERE id = $1 AND state = 'merged' AND release_noted_at IS NULL;
