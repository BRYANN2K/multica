-- Automations that open tasks only from what their runs find, the app events that
-- start them, and the project's word on merges nobody looks at. The widened
-- checks are NOT VALID: every stored row already satisfies the narrower ones.
ALTER TABLE autopilot ADD COLUMN IF NOT EXISTS finding_policy JSONB;
ALTER TABLE autopilot DROP CONSTRAINT IF EXISTS autopilot_execution_mode_check;
ALTER TABLE autopilot ADD CONSTRAINT autopilot_execution_mode_check
    CHECK (execution_mode IN ('create_issue', 'run_only', 'chat_turn', 'findings')) NOT VALID;

ALTER TABLE autopilot_trigger ADD COLUMN IF NOT EXISTS app_event JSONB;
ALTER TABLE autopilot_trigger DROP CONSTRAINT IF EXISTS autopilot_trigger_kind_check;
ALTER TABLE autopilot_trigger ADD CONSTRAINT autopilot_trigger_kind_check
    CHECK (kind IN ('schedule', 'webhook', 'api', 'event')) NOT VALID;

ALTER TABLE autopilot_run
    ADD COLUMN IF NOT EXISTS lineage UUID[],
    ADD COLUMN IF NOT EXISTS findings_summary JSONB;
ALTER TABLE autopilot_run DROP CONSTRAINT IF EXISTS autopilot_run_source_check;
ALTER TABLE autopilot_run ADD CONSTRAINT autopilot_run_source_check
    CHECK (source IN ('schedule', 'manual', 'webhook', 'api', 'event')) NOT VALID;

ALTER TABLE project ADD COLUMN IF NOT EXISTS unattended_merge_allowed BOOLEAN NOT NULL DEFAULT false;
