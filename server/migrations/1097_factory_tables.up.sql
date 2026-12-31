-- One row per stay of a task on a status, for the time a step takes and how
-- often tasks come back to it. Written by a trigger (migration 1106), so every
-- status write is seen. No foreign keys: deleting an issue or a workspace
-- removes the rows.
CREATE TABLE IF NOT EXISTS issue_step_passage (
    workspace_id    UUID NOT NULL,
    issue_id        UUID NOT NULL,
    status_key      TEXT NOT NULL,
    from_status_key TEXT NOT NULL DEFAULT '',
    entered_at      TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    left_at         TIMESTAMPTZ
);

-- What the workflow engine remembers about one task: the hold a returns limit
-- put on it, when a person let it go again, and the pull request checks its
-- gate last acted on.
CREATE TABLE IF NOT EXISTS issue_workflow_state (
    issue_id         UUID NOT NULL,
    workspace_id     UUID NOT NULL,
    hold_reason      TEXT NOT NULL DEFAULT '',
    hold_status_key  TEXT NOT NULL DEFAULT '',
    hold_returns     INTEGER NOT NULL DEFAULT 0,
    hold_max_returns INTEGER NOT NULL DEFAULT 0,
    hold_person_id   UUID,
    held_at          TIMESTAMPTZ,
    released_at      TIMESTAMPTZ,
    gate_fingerprint TEXT NOT NULL DEFAULT ''
);

-- A criterion of a task as last checked.
CREATE TABLE IF NOT EXISTS issue_verdict (
    id            UUID NOT NULL DEFAULT gen_random_uuid(),
    workspace_id  UUID NOT NULL,
    issue_id      UUID NOT NULL,
    criterion     TEXT NOT NULL,
    criterion_key TEXT NOT NULL,
    position      INTEGER NOT NULL DEFAULT 0,
    result        TEXT NOT NULL CHECK (result IN ('pass', 'fail', 'unknown')),
    note          TEXT NOT NULL DEFAULT '',
    status_key    TEXT NOT NULL DEFAULT '',
    author_type   TEXT NOT NULL CHECK (author_type IN ('agent', 'member')),
    author_id     UUID NOT NULL,
    failures      INTEGER NOT NULL DEFAULT 0,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
