-- The views of the right panel: one person's arrangement of blocks, or a free
-- page an agent wrote for them. The revisions keep what a view said before each
-- change, so the person can undo it.
-- No foreign keys: member removal and workspace teardown remove the rows in
-- application code.
CREATE TABLE IF NOT EXISTS panel_view (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id uuid NOT NULL,
    owner_id uuid NOT NULL,
    title text NOT NULL,
    slot text,
    place_kind text NOT NULL,
    place_id text,
    kind text NOT NULL CHECK (kind IN ('blocks', 'page')),
    blocks jsonb NOT NULL DEFAULT '[]'::jsonb,
    html text,
    created_by_type text NOT NULL CHECK (created_by_type IN ('member', 'agent')),
    created_by_id uuid NOT NULL,
    -- Who wrote what the view says now.
    changed_by_type text NOT NULL CHECK (changed_by_type IN ('member', 'agent')),
    changed_by_id uuid NOT NULL,
    revision integer NOT NULL DEFAULT 1,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS panel_view_revision (
    view_id uuid NOT NULL,
    revision integer NOT NULL,
    title text NOT NULL,
    kind text NOT NULL,
    blocks jsonb NOT NULL,
    html text,
    changed_by_type text NOT NULL,
    changed_by_id uuid NOT NULL,
    PRIMARY KEY (view_id, revision)
);
