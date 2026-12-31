-- The model a discussion runs on, chosen under its message box: the agent it
-- was chosen for, its tool, the model, effort and speed, and the runtime only
-- when it is not the agent's. NULL follows the agent. Copied onto each run when
-- the message is sent, so a later choice never rewrites a run already queued.
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '10s';
ALTER TABLE chat_session ADD COLUMN IF NOT EXISTS model_override JSONB;
