-- A source question binds the indexed notebook the member selected. Polls
-- compare a small revision instead of rereading the full text of every chunk.
CREATE TABLE notebook_source_clocks (
  notebook_id uuid PRIMARY KEY REFERENCES notebooks(id) ON DELETE CASCADE,
  tick bigint NOT NULL DEFAULT 1
);

CREATE FUNCTION advance_notebook_sources() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE book uuid := coalesce(NEW.notebook_id, OLD.notebook_id);
BEGIN
  IF TG_TABLE_NAME='sources' THEN
    IF OLD.status IS DISTINCT FROM 'ready' AND NEW.status IS DISTINCT FROM 'ready' THEN RETURN NULL; END IF;
    IF TG_OP='UPDATE' AND (OLD.status, OLD.name) IS NOT DISTINCT FROM (NEW.status, NEW.name) THEN RETURN NULL; END IF;
  ELSE
    -- The indexing pipeline changes status once for the whole import.
    -- In-place edits to ready passages also count, re-embedding alone doesn't.
    IF TG_OP='UPDATE' AND (OLD.heading, OLD.content, OLD.page_label, OLD.idx)
      IS NOT DISTINCT FROM (NEW.heading, NEW.content, NEW.page_label, NEW.idx) THEN RETURN NULL; END IF;
    IF NOT EXISTS (SELECT 1 FROM sources WHERE id=coalesce(NEW.source_id, OLD.source_id)
                   AND notebook_id=book AND status='ready') THEN RETURN NULL; END IF;
  END IF;
  INSERT INTO notebook_source_clocks(notebook_id) SELECT id FROM notebooks WHERE id=book
  ON CONFLICT(notebook_id) DO UPDATE SET tick=notebook_source_clocks.tick+1;
  RETURN NULL;
END $$;

CREATE TRIGGER notebook_ready_sources AFTER INSERT OR UPDATE OF status, name OR DELETE ON sources
  FOR EACH ROW EXECUTE FUNCTION advance_notebook_sources();
CREATE TRIGGER notebook_ready_chunks AFTER INSERT OR UPDATE OF heading, content, page_label, idx OR DELETE ON chunks
  FOR EACH ROW EXECUTE FUNCTION advance_notebook_sources();
