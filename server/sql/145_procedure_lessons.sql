-- A path has one active release. Every source page, including the second
-- and later lessons, can belong to at most one such path. Repeated pages
-- share their approved wording. Edition positions remain distinct below.
CREATE TABLE procedure_sources (
  page_id uuid PRIMARY KEY REFERENCES pages(id) DEFERRABLE INITIALLY DEFERRED,
  path_id uuid NOT NULL REFERENCES procedure_heads(path_id) ON DELETE CASCADE,
  lesson_index integer NOT NULL CHECK (lesson_index BETWEEN 0 AND 39),
  UNIQUE (path_id,lesson_index)
);

-- All pre-upgrade releases had exactly one source.
INSERT INTO procedure_sources(page_id,path_id,lesson_index)
SELECT page_id,path_id,0 FROM procedure_heads;

CREATE FUNCTION index_procedure_sources() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM procedure_sources WHERE path_id=NEW.path_id;
  INSERT INTO procedure_sources(page_id,path_id,lesson_index)
    SELECT coalesce((s.item->>'pageId')::uuid,NEW.page_id),NEW.path_id,min(s.n-1)::int
    FROM procedure_releases r JOIN path_editions e ON e.id=r.edition_id AND e.path_id=r.path_id
    CROSS JOIN LATERAL jsonb_array_elements(e.snapshot->'lessons') WITH ORDINALITY s(item,n)
    WHERE r.id=NEW.release_id
    GROUP BY 1;
  IF NOT EXISTS (SELECT 1 FROM procedure_sources WHERE path_id=NEW.path_id AND page_id=NEW.page_id AND lesson_index=0) THEN
    RAISE EXCEPTION 'The procedure must start with its approved source';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER procedure_sources_changed AFTER INSERT OR UPDATE OF release_id ON procedure_heads
  FOR EACH ROW EXECUTE FUNCTION index_procedure_sources();

-- Project the approved lesson for each page. A release-level reader can
-- still read the complete, ordered procedure from the release and edition.
CREATE OR REPLACE VIEW procedure_guidance AS
SELECT h.space_id,s.page_id,h.path_id,h.release_id,
  coalesce(e.snapshot->'lessons'->s.lesson_index->>'title',r.title) AS title,
  coalesce(e.snapshot->'lessons'->s.lesson_index->>'markdown',r.markdown) AS markdown,
  r.approved_at,r.edition_id
FROM procedure_heads h JOIN procedure_sources s ON s.path_id=h.path_id
JOIN procedure_releases r ON r.id=h.release_id
JOIN path_editions e ON e.id=r.edition_id AND e.path_id=h.path_id;

-- Release receipts, unlike edition receipts, start over on a reissue even
-- when the exact earlier edition is used again. Only an explicit release
-- acknowledgement can establish the first position for a legacy release.
CREATE TABLE procedure_lesson_receipts (
  release_id uuid NOT NULL,
  user_id uuid NOT NULL,
  lesson_index integer NOT NULL CHECK (lesson_index BETWEEN 0 AND 39),
  completed_at timestamptz NOT NULL,
  PRIMARY KEY (release_id,user_id,lesson_index),
  FOREIGN KEY (release_id,user_id) REFERENCES procedure_enrollments ON DELETE CASCADE
);
INSERT INTO procedure_lesson_receipts(release_id,user_id,lesson_index,completed_at)
SELECT release_id,user_id,0,submitted_at FROM procedure_responses WHERE stage='ack';
CREATE TRIGGER frozen_procedure_lesson BEFORE UPDATE ON procedure_lesson_receipts
  FOR EACH ROW EXECUTE FUNCTION reject_procedure_evidence_update();
