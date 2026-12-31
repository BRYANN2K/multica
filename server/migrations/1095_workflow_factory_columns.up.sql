-- Factory: what a workflow draws beside its steps (lanes, zones, default lane
-- and the per-step factory fields, keyed by status key), and edits saved but
-- not in use yet. Kept apart from `steps` so a client that rewrites the steps
-- without knowing them erases nothing.
ALTER TABLE issue_workflow
    ADD COLUMN IF NOT EXISTS factory JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD COLUMN IF NOT EXISTS draft JSONB;
