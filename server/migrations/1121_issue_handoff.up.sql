-- Links between tasks: one passed on to another studio, one born from a finding,
-- a question sent back, and the tasks a version takes. No foreign keys:
-- deleting an issue, a project or a workspace removes the rows.
CREATE TABLE IF NOT EXISTS issue_handoff (
    id              UUID NOT NULL DEFAULT gen_random_uuid(),
    workspace_id    UUID NOT NULL,
    kind            TEXT NOT NULL CHECK (kind IN ('passed', 'finding', 'question', 'version')),
    -- NULL once the source is deleted, or for a finding that had no source task.
    source_issue_id UUID,
    target_issue_id UUID NOT NULL,
    -- What makes two asks the same act; empty for links nobody asks twice.
    dedupe_key      TEXT NOT NULL DEFAULT '',
    -- The studios as they were when the task left.
    from_studio     JSONB,
    to_studio       JSONB,
    from_status_key TEXT NOT NULL DEFAULT '',
    contract        JSONB,
    question        TEXT NOT NULL DEFAULT '',
    actor_type      TEXT NOT NULL,
    actor_id        UUID,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- A version is a task; this says which one, on which repository and road, and
-- what it takes.
CREATE TABLE IF NOT EXISTS project_version (
    id              UUID NOT NULL DEFAULT gen_random_uuid(),
    workspace_id    UUID NOT NULL,
    project_id      UUID NOT NULL,
    issue_id        UUID NOT NULL,
    repository      TEXT NOT NULL,
    -- The road as it was configured when the version was made.
    road            JSONB NOT NULL,
    content         JSONB NOT NULL DEFAULT '{}'::jsonb,
    origin          TEXT NOT NULL CHECK (origin IN ('prepared', 'arrival', 'hotfix', 'card')),
    released_at     TIMESTAMPTZ,
    created_by_type TEXT NOT NULL,
    created_by_id   UUID,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- A merged pull request that reached a branch of a road, written once.
CREATE TABLE IF NOT EXISTS version_arrival (
    workspace_id       UUID NOT NULL,
    project_id         UUID NOT NULL,
    -- NULL for an arrival no version takes.
    version_id         UUID,
    repository         TEXT NOT NULL,
    branch             TEXT NOT NULL,
    pull_request_id    UUID NOT NULL,
    pr_number          INTEGER NOT NULL,
    merged_at          TIMESTAMPTZ NOT NULL,
    -- Merges into the first branch up to this time came along. NULL for a
    -- change that went straight to the branch.
    content_until      TIMESTAMPTZ,
    skipped_branches   TEXT[] NOT NULL DEFAULT '{}',
    reverted_by_number INTEGER,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE project
    ADD COLUMN IF NOT EXISTS version_workflow_id UUID,
    ADD COLUMN IF NOT EXISTS reopen_forbidden BOOLEAN NOT NULL DEFAULT false;

-- The pull request this one reverts, as its body says it.
ALTER TABLE github_pull_request ADD COLUMN IF NOT EXISTS reverts_number INTEGER;

-- Since when a repository names the roads of its versions. Merges from before
-- are history, not arrivals.
ALTER TABLE project_resource ADD COLUMN IF NOT EXISTS release_roads_since TIMESTAMPTZ;

CREATE OR REPLACE FUNCTION stamp_release_roads() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE named jsonb; was jsonb := '[]'::jsonb;
BEGIN
 named := jsonb_path_query_array(COALESCE(NEW.resource_ref->'release_roads', '[]'::jsonb), '$[*].branches[*].branch');
 IF TG_OP='UPDATE' THEN
  was := jsonb_path_query_array(COALESCE(OLD.resource_ref->'release_roads', '[]'::jsonb), '$[*].branches[*].branch');
 END IF;
 IF named='[]'::jsonb THEN NEW.release_roads_since := NULL;
 ELSIF named<>was THEN NEW.release_roads_since := now();
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS project_resource_release_roads ON project_resource;
CREATE TRIGGER project_resource_release_roads BEFORE INSERT OR UPDATE OF resource_ref ON project_resource
 FOR EACH ROW EXECUTE FUNCTION stamp_release_roads();
