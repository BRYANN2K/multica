ALTER TABLE github_pull_request
    DROP COLUMN IF EXISTS release_noted_at,
    DROP COLUMN IF EXISTS base_ref;
