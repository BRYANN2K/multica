-- The model chosen for one task, by the status it was chosen on: it applies to
-- the runs of that step. Kept with the rest of what the workflow remembers about
-- the task, which is removed with the task and the workspace.
ALTER TABLE issue_workflow_state ADD COLUMN IF NOT EXISTS model_settings JSONB;
