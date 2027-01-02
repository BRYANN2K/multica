-- =====================
-- After a merge: where the task goes, and what publishes
-- =====================

-- name: SetGitHubPullRequestReverts :exec
UPDATE github_pull_request SET reverts_number = sqlc.arg('reverts_number')
WHERE id = sqlc.arg('id') AND reverts_number IS DISTINCT FROM sqlc.arg('reverts_number');

-- name: SetGitHubPullRequestBaseRef :exec
UPDATE github_pull_request SET base_ref = sqlc.arg('base_ref')::text
WHERE id = sqlc.arg('id') AND base_ref IS DISTINCT FROM sqlc.arg('base_ref')::text;

-- name: ListIssuePullRequestBases :many
-- The GitHub pull requests of a task that are merged or may still be, with the
-- branches each comes from and goes into. A branch nobody reported is an empty
-- string.
SELECT pr.id, pr.repo_owner, pr.repo_name, COALESCE(pr.base_ref, '')::text AS base_ref,
       COALESCE(pr.branch, '')::text AS head_ref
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
-- Every repository of a project in use that names the branch it publishes from,
-- or the roads of its versions.
SELECT r.id, r.project_id, r.resource_ref, r.release_branch_since, r.release_roads_since
FROM project_resource r
JOIN project p ON p.id = r.project_id
WHERE r.workspace_id = $1
  AND r.resource_type = 'github_repo'
  AND (COALESCE(r.resource_ref->>'release_branch', '') <> '' OR r.resource_ref ? 'release_roads')
  AND p.archived_at IS NULL
ORDER BY r.created_at, r.id;

-- name: NotePullRequestRelease :execrows
-- Takes a merged pull request as a release, once. One merged before its
-- repository named the branch, or that a later release replaced, is history
-- someone read, not a release to look at.
UPDATE github_pull_request pr SET release_noted_at = now()
WHERE pr.id = sqlc.arg('id') AND pr.state = 'merged' AND pr.release_noted_at IS NULL
  AND pr.merged_at >= sqlc.arg('since')
  AND NOT EXISTS (
    SELECT 1 FROM github_pull_request later
    WHERE later.workspace_id = pr.workspace_id
      AND later.repo_owner = pr.repo_owner AND later.repo_name = pr.repo_name
      AND later.base_ref = pr.base_ref AND later.state = 'merged'
      AND later.merged_at > pr.merged_at
  );

-- name: SetIssueMergedSteps :exec
-- On these steps the merged task no longer holds the tasks behind it.
INSERT INTO issue_pr_automation (issue_id, workspace_id, merged_steps)
VALUES (sqlc.arg('issue_id'), sqlc.arg('workspace_id'), sqlc.arg('steps')::text[])
ON CONFLICT (issue_id) DO UPDATE SET merged_steps = EXCLUDED.merged_steps, updated_at = now();
