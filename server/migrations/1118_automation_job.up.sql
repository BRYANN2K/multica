-- Work an automation still has to do, kept so that a restart loses none of it:
-- turning a finished run's findings into tasks ('settle', scope is the
-- automation and subject the run), and starting a run for something that
-- happened in the app ('event', scope is the trigger and subject the stay on a
-- step or the merged pull request).
CREATE TABLE IF NOT EXISTS autopilot_job (
    scope_id UUID NOT NULL,
    subject_id UUID NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('settle', 'event')),
    workspace_id UUID NOT NULL,
    autopilot_id UUID NOT NULL,
    lineage UUID[] NOT NULL DEFAULT '{}',
    payload JSONB,
    due_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    done_at TIMESTAMPTZ,
    run_id UUID,
    note TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (scope_id, subject_id)
);

-- Which automations led to a task or a pull request, so that an event from it
-- never starts one of them again. born: the automation made it; otherwise it
-- only passed by, which a person's own move outweighs.
CREATE TABLE IF NOT EXISTS autopilot_lineage (
    subject_id UUID NOT NULL,
    autopilot_id UUID NOT NULL,
    workspace_id UUID NOT NULL,
    born BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (subject_id, autopilot_id)
);
