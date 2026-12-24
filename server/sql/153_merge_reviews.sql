-- A review binds the source snapshots, recorded differences and the exact
-- approved rich result. Older pending Markdown proposals need a fresh review.
ALTER TABLE page_merges ADD COLUMN review jsonb, ADD COLUMN decision jsonb;
