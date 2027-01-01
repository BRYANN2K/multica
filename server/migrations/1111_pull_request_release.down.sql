CREATE OR REPLACE FUNCTION issue_has_open_blockers(ws uuid, target uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT 1 FROM effective_issue_blocker b
 JOIN issue i ON i.id=b.blocker_issue_id AND i.workspace_id=b.workspace_id
 WHERE b.workspace_id=ws AND b.issue_id=target
 AND i.status NOT IN ('done','cancelled')
 AND NOT EXISTS(SELECT 1 FROM issue_status s WHERE s.workspace_id=ws AND s.key=i.status AND s.category IN ('done','closed')))
$$;
DROP FUNCTION IF EXISTS issue_holds_nobody(uuid,uuid,text);
ALTER TABLE issue_pr_automation DROP COLUMN IF EXISTS merged_steps;

DROP TRIGGER IF EXISTS project_resource_release_branch ON project_resource;
DROP FUNCTION IF EXISTS stamp_release_branch();
ALTER TABLE project_resource DROP COLUMN IF EXISTS release_branch_since;

ALTER TABLE github_pull_request
    DROP COLUMN IF EXISTS release_noted_at,
    DROP COLUMN IF EXISTS base_ref;
