-- A notice the server writes itself carries a code and its values beside the
-- English text, so the app can show it in the reader's language.
ALTER TABLE comment ADD COLUMN IF NOT EXISTS notice JSONB;
