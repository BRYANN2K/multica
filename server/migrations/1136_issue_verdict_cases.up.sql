-- What a run tries beyond the criteria is kept beside them: a case it thought
-- of, and what bothered it along the way. blocking marks a failed case that
-- keeps the task from going on. 'running' names the one being tried now.
ALTER TABLE issue_verdict
    ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'criterion',
    ADD COLUMN IF NOT EXISTS blocking BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE issue_verdict DROP CONSTRAINT IF EXISTS issue_verdict_kind_check;
ALTER TABLE issue_verdict ADD CONSTRAINT issue_verdict_kind_check CHECK (kind IN ('criterion', 'case', 'annoyance'));
ALTER TABLE issue_verdict DROP CONSTRAINT IF EXISTS issue_verdict_result_check;
ALTER TABLE issue_verdict ADD CONSTRAINT issue_verdict_result_check CHECK (result IN ('pass', 'fail', 'unknown', 'running'));

-- What a repository declares of an environment: whether it runs this task's
-- work alone (NULL: it does not say), and what data it holds.
ALTER TABLE issue_environment
    ADD COLUMN IF NOT EXISTS alone BOOLEAN,
    ADD COLUMN IF NOT EXISTS data TEXT NOT NULL DEFAULT '';
