-- Who wrote each kept description revision, so a dossier can say who wrote a
-- section and show its earlier versions. NULL for revisions kept before this,
-- and for the one a description had before its first recorded change.
ALTER TABLE issue_description_revision
    ADD COLUMN IF NOT EXISTS author_type TEXT,
    ADD COLUMN IF NOT EXISTS author_id UUID;
