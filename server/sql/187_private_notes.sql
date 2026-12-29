-- Author private notes in the existing member-owned memory store. Unlike a
-- linked folder this origin has no connector, sync credential or shared grants.
ALTER TABLE memory_links DROP CONSTRAINT memory_links_mode_check;
ALTER TABLE memory_links ADD CONSTRAINT memory_links_mode_check
  CHECK (mode IN ('legacy','browser','windows','notion','obsidian','extension','relay','dropbox','notes'));
ALTER TABLE memory_links ADD CONSTRAINT private_notes_only
  CHECK (mode <> 'notes' OR (NOT managed AND NOT agents AND secret IS NULL AND provider='set'));
CREATE UNIQUE INDEX member_notes ON memory_links(space_id,user_id) WHERE mode='notes';
-- Personal Notes are never a connector. In particular, the old memory-note
-- routes must not edit them or enumerate their titles for a delegated call.
CREATE OR REPLACE FUNCTION memory_access(workspace uuid, actor uuid)
RETURNS TABLE (link_id uuid, editable boolean)
LANGUAGE sql STABLE AS $$
  SELECT l.id, m.role IN ('editor','owner') AND
    (l.user_id=actor OR (l.managed AND coalesce(g.permission='edit', false)))
  FROM memory_links l
  JOIN memberships m ON m.space_id=l.space_id AND m.user_id=actor
  LEFT JOIN memory_grants g ON g.link_id=l.id AND g.user_id=actor
  WHERE l.space_id=workspace AND l.mode NOT IN ('legacy','notes') AND (
    l.user_id=actor OR (l.managed AND (
      m.role='owner' OR coalesce(g.permission IN ('read','edit'),
        l.audience='members' OR (l.audience='editors' AND m.role='editor'))
    ))
  )
$$;
ALTER TABLE memory_link_pages ADD COLUMN note_details jsonb;
CREATE INDEX private_note_list ON memory_link_pages(link_id,updated_at DESC,page_id) WHERE note_details IS NOT NULL;

-- External links retain the exact old snapshot shape. A change to a folder,
-- tag, formatting or trash state is a new revision even if the text is unchanged.
CREATE OR REPLACE FUNCTION revision_image(kind text, item jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE STRICT AS $$
  SELECT CASE kind
    WHEN 'file_heads' THEN item->'details'
    WHEN 'memory_link_pages' THEN jsonb_build_object('link_id',item->'link_id','source_key',item->'source_key',
      'title',item->'title','markdown',item->'markdown','revision',item->'revision')
      || CASE WHEN item->>'note_details' IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('details',item->'note_details') END
    ELSE item - ARRAY['updated_at','created_at','created_by','space_id','history_id','id','tags']
  END
$$;

-- Keep bytes in the operator's attachment store. The ordinary file reader,
-- indexer, public shares and workspace file history only see activated files.
-- Removing the membership expires the reservation for normal upload cleanup.
ALTER TABLE files ADD COLUMN private_notes uuid;
ALTER TABLE files ADD FOREIGN KEY(private_notes,space_id) REFERENCES memory_links(id,space_id) ON DELETE SET NULL (private_notes);
ALTER TABLE files ADD CHECK(private_notes IS NULL OR
  (pending_until IS NOT DISTINCT FROM 'infinity'::timestamptz AND upload_user IS NULL AND series_id IS NULL));
CREATE INDEX note_assets ON files(private_notes) WHERE private_notes IS NOT NULL;
CREATE FUNCTION expire_note_file() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.private_notes IS NOT NULL AND NEW.private_notes IS NULL THEN NEW.pending_until:=now(); END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER release_private_file BEFORE UPDATE OF private_notes ON files
  FOR EACH ROW EXECUTE FUNCTION expire_note_file();

CREATE TABLE note_imports (
  link_id uuid NOT NULL REFERENCES memory_links(id) ON DELETE CASCADE,
  request_id uuid NOT NULL,
  digest text NOT NULL,
  receipt jsonb NOT NULL,
  PRIMARY KEY (link_id,request_id)
);
-- A per-note grant is separate from a connector's workspace-wide recall.
CREATE TABLE note_access (
  link_id uuid NOT NULL,
  source_key text NOT NULL,
  agent_id uuid NOT NULL REFERENCES workspace_agents(id) ON DELETE CASCADE,
  can_edit boolean NOT NULL,
  PRIMARY KEY (link_id,source_key,agent_id),
  FOREIGN KEY(link_id,source_key) REFERENCES memory_link_pages(link_id,source_key) ON DELETE CASCADE
);
