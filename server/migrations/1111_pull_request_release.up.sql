-- The branch a pull request goes into, and when its merge was taken as a
-- release, so that one release is acted on once however many machines report it.
ALTER TABLE github_pull_request
    ADD COLUMN IF NOT EXISTS base_ref TEXT,
    ADD COLUMN IF NOT EXISTS release_noted_at TIMESTAMPTZ;

-- Since when a repository names the branch it publishes from. A machine reads
-- old merges too, and those are not releases to look at.
ALTER TABLE project_resource ADD COLUMN IF NOT EXISTS release_branch_since TIMESTAMPTZ;

CREATE OR REPLACE FUNCTION stamp_release_branch() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE named text := COALESCE(NEW.resource_ref->>'release_branch',''); was text := '';
BEGIN
 IF TG_OP='UPDATE' THEN was := COALESCE(OLD.resource_ref->>'release_branch',''); END IF;
 IF named='' THEN NEW.release_branch_since := NULL;
 ELSIF named<>was THEN NEW.release_branch_since := now();
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS project_resource_release_branch ON project_resource;
CREATE TRIGGER project_resource_release_branch BEFORE INSERT OR UPDATE OF resource_ref ON project_resource
 FOR EACH ROW EXECUTE FUNCTION stamp_release_branch();

-- The steps where a merged task keeps nobody waiting: its work is in the base
-- branch, and what its workflow still does with it is about the task alone.
ALTER TABLE issue_pr_automation ADD COLUMN IF NOT EXISTS merged_steps TEXT[];

CREATE OR REPLACE FUNCTION issue_holds_nobody(ws uuid, target uuid, status_key text) RETURNS boolean
LANGUAGE sql STABLE AS $$
 SELECT status_key IN ('done','cancelled')
 OR EXISTS(SELECT 1 FROM issue_status s WHERE s.workspace_id=ws AND s.key=status_key AND s.category IN ('done','closed'))
 OR EXISTS(SELECT 1 FROM issue_pr_automation a WHERE a.issue_id=target AND status_key=ANY(a.merged_steps))
$$;

-- Same as 746, except that a merged task no longer holds the ones behind it.
CREATE OR REPLACE FUNCTION issue_has_open_blockers(ws uuid, target uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$
 SELECT EXISTS(SELECT 1 FROM effective_issue_blocker b
 JOIN issue i ON i.id=b.blocker_issue_id AND i.workspace_id=b.workspace_id
 WHERE b.workspace_id=ws AND b.issue_id=target
 AND NOT issue_holds_nobody(ws,i.id,i.status))
$$;
