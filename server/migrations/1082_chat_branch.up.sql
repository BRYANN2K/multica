-- A chat that continues from an earlier answer of another chat. It holds where
-- the conversation was cut in the provider's own session: the first run forks
-- that session there, and later runs resume the session of their own chat.
-- No foreign keys: chat and workspace teardown remove the rows in application
-- code, and a branch outlives the chat it came from.
CREATE TABLE IF NOT EXISTS chat_branch (
    chat_session_id uuid PRIMARY KEY,
    workspace_id uuid NOT NULL,
    source_session_id uuid NOT NULL,
    source_message_id uuid NOT NULL,
    provider_session_id text NOT NULL,
    turn_point text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
