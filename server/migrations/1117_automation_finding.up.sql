-- What a run of an automation reported. The key names the problem, so that the
-- next run completes the task already open for it instead of opening another.
-- outcome stays NULL until the run has ended and the finding was dealt with.
CREATE TABLE IF NOT EXISTS autopilot_finding (
    autopilot_id UUID NOT NULL,
    key TEXT NOT NULL,
    run_id UUID NOT NULL,
    workspace_id UUID NOT NULL,
    project_id UUID,
    title TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '',
    severity TEXT NOT NULL CHECK (severity IN ('critical', 'high', 'medium', 'low')),
    source TEXT NOT NULL DEFAULT '',
    reporter_user_id UUID,
    outcome TEXT CHECK (outcome IN ('opened', 'added', 'escalated', 'over_cap', 'kept')),
    issue_id UUID,
    decided_at TIMESTAMPTZ,
    followed_up_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (autopilot_id, key, run_id)
);
