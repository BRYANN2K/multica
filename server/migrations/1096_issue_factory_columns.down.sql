ALTER TABLE issue
    DROP COLUMN IF EXISTS lane_key,
    DROP COLUMN IF EXISTS workflow_id;
