DROP TRIGGER IF EXISTS project_resource_release_roads ON project_resource;
DROP FUNCTION IF EXISTS stamp_release_roads();
ALTER TABLE project_resource DROP COLUMN IF EXISTS release_roads_since;
ALTER TABLE github_pull_request DROP COLUMN IF EXISTS reverts_number;
ALTER TABLE project
    DROP COLUMN IF EXISTS version_workflow_id,
    DROP COLUMN IF EXISTS reopen_forbidden;
DROP TABLE IF EXISTS version_arrival;
DROP TABLE IF EXISTS project_version;
DROP TABLE IF EXISTS issue_handoff;
