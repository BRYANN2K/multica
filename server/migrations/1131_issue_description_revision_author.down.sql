ALTER TABLE issue_description_revision
    DROP COLUMN IF EXISTS author_type,
    DROP COLUMN IF EXISTS author_id;
