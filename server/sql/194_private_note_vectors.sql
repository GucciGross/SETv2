-- Opt-in, per-person indexes. No excerpts or query history. Deleting the
-- setting erases vectors, including work in progress from an earlier session.
CREATE TABLE private_note_indexes (
  link_id uuid PRIMARY KEY REFERENCES memory_links(id) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  model text NOT NULL,
  enabled boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(link_id,id)
);
CREATE TABLE private_note_vectors (
  link_id uuid NOT NULL,
  index_id uuid NOT NULL,
  source_key text NOT NULL,
  revision uuid NOT NULL,
  part int NOT NULL CHECK(part>=0),
  embedding real[] NOT NULL CHECK(cardinality(embedding)=384),
  PRIMARY KEY(link_id,source_key,part),
  FOREIGN KEY(link_id,index_id) REFERENCES private_note_indexes(link_id,id) ON DELETE CASCADE,
  FOREIGN KEY(link_id,source_key) REFERENCES memory_link_pages(link_id,source_key) ON DELETE CASCADE
);
CREATE FUNCTION invalidate_private_vectors() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM private_note_vectors WHERE link_id=OLD.link_id AND source_key=OLD.source_key;
  RETURN NULL;
END $$;
CREATE TRIGGER private_note_changed AFTER UPDATE ON memory_link_pages FOR EACH ROW
  WHEN (OLD.note_details IS NOT NULL AND OLD.history_id<>NEW.history_id)
  EXECUTE FUNCTION invalidate_private_vectors();
