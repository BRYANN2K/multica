-- The light an agent shows instead of a picture: the letters, seed, threads and
-- color that draw it. NULL means made from the agent's name.
ALTER TABLE agent ADD COLUMN IF NOT EXISTS light jsonb;
