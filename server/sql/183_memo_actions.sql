-- Only confirmed action IDs and the importer's identity digest belong here.
-- Keep receipts on the existing delivery so retries can never duplicate work.
ALTER TABLE voice_memos ADD COLUMN actions jsonb;
