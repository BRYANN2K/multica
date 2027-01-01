-- The branch a pull request goes into, and when its merge was taken as a
-- release, so that one release is acted on once however many machines report it.
ALTER TABLE github_pull_request
    ADD COLUMN IF NOT EXISTS base_ref TEXT,
    ADD COLUMN IF NOT EXISTS release_noted_at TIMESTAMPTZ;
