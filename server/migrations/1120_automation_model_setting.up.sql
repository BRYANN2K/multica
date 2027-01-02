-- The model an automation's own runs use; NULL follows the agent. The same shape
-- as the setting of a step, a lane or a task (internal/modelsetting).
ALTER TABLE autopilot ADD COLUMN IF NOT EXISTS model_setting JSONB;
