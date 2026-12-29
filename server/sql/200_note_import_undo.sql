-- Preserve the original import receipt across a later undo and either retry.
ALTER TABLE note_imports ADD COLUMN undo jsonb;
CREATE UNIQUE INDEX note_import_undo_once ON note_imports(link_id,(undo->>'requestId')) WHERE undo IS NOT NULL;
