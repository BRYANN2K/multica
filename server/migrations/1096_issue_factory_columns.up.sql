-- The lane a task follows in its workflow, and the workflow it follows instead
-- of its project's (a sub-task created on a step with a child workflow). Both
-- nullable without a default, so no row is rewritten.
ALTER TABLE issue
    ADD COLUMN IF NOT EXISTS lane_key TEXT,
    ADD COLUMN IF NOT EXISTS workflow_id UUID;
