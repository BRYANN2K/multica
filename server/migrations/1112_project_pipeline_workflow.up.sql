-- The pipeline of a project: an issue workflow whose steps name other
-- workflows through child_workflow_id, each such step being a studio. It does
-- not change which workflow the project's issues follow (workflow_id).
ALTER TABLE project ADD COLUMN IF NOT EXISTS pipeline_workflow_id UUID;
