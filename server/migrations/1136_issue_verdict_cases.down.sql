ALTER TABLE issue_environment
    DROP COLUMN IF EXISTS alone,
    DROP COLUMN IF EXISTS data;
DELETE FROM issue_verdict WHERE kind <> 'criterion';
UPDATE issue_verdict SET result = 'unknown' WHERE result = 'running';
ALTER TABLE issue_verdict DROP CONSTRAINT IF EXISTS issue_verdict_result_check;
ALTER TABLE issue_verdict ADD CONSTRAINT issue_verdict_result_check CHECK (result IN ('pass', 'fail', 'unknown'));
ALTER TABLE issue_verdict
    DROP COLUMN IF EXISTS kind,
    DROP COLUMN IF EXISTS blocking;
