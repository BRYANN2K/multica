ALTER TABLE issue_workflow
    DROP COLUMN IF EXISTS factory,
    DROP COLUMN IF EXISTS draft;
