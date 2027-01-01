DELETE FROM autopilot_trigger WHERE kind = 'event';
UPDATE autopilot_run SET source = 'manual' WHERE source = 'event';
UPDATE autopilot SET execution_mode = 'create_issue', status = 'paused' WHERE execution_mode = 'findings';

ALTER TABLE project DROP COLUMN IF EXISTS unattended_merge_allowed;
ALTER TABLE autopilot_run DROP COLUMN IF EXISTS lineage, DROP COLUMN IF EXISTS findings_summary;
ALTER TABLE autopilot_run DROP CONSTRAINT IF EXISTS autopilot_run_source_check;
ALTER TABLE autopilot_run ADD CONSTRAINT autopilot_run_source_check
    CHECK (source IN ('schedule', 'manual', 'webhook', 'api')) NOT VALID;
ALTER TABLE autopilot_trigger DROP COLUMN IF EXISTS app_event;
ALTER TABLE autopilot_trigger DROP CONSTRAINT IF EXISTS autopilot_trigger_kind_check;
ALTER TABLE autopilot_trigger ADD CONSTRAINT autopilot_trigger_kind_check
    CHECK (kind IN ('schedule', 'webhook', 'api')) NOT VALID;
ALTER TABLE autopilot DROP COLUMN IF EXISTS finding_policy;
ALTER TABLE autopilot DROP CONSTRAINT IF EXISTS autopilot_execution_mode_check;
ALTER TABLE autopilot ADD CONSTRAINT autopilot_execution_mode_check
    CHECK (execution_mode IN ('create_issue', 'run_only', 'chat_turn')) NOT VALID;
