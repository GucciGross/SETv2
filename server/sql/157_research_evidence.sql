-- Previously published reports remain ordinary workspace artifacts.
ALTER TABLE research_runs ADD COLUMN audience text NOT NULL DEFAULT 'workspace'
  CHECK (audience IN ('workspace','private','collection'));
ALTER TABLE research_runs ALTER COLUMN audience SET DEFAULT 'private';
ALTER TABLE research_runs ADD COLUMN source_agent uuid;
ALTER TABLE research_runs ADD COLUMN collection_id uuid REFERENCES knowledge_collections ON DELETE SET NULL;
ALTER TABLE research_runs ADD COLUMN note_id uuid REFERENCES collection_notes ON DELETE SET NULL;

-- A source disappearing must never renumber the other [S#] references. A
-- workspace origin is deliberately retained on source deletion for that check.
CREATE TABLE research_origins (
  run_id uuid NOT NULL REFERENCES research_runs ON DELETE CASCADE,
  ordinal integer NOT NULL CHECK (ordinal > 0),
  source_id uuid NOT NULL,
  uri text NOT NULL,
  title text NOT NULL,
  retrieved_at timestamptz,
  digest bytea NOT NULL,
  PRIMARY KEY(run_id,ordinal)
);
CREATE TABLE research_reviews (
  run_id uuid PRIMARY KEY REFERENCES research_runs ON DELETE CASCADE,
  revision text NOT NULL,
  claims jsonb NOT NULL
);

-- Never reconstruct missing legacy evidence or invent a retrieval time.
INSERT INTO research_origins
SELECT r.id, (s.meta->>'source_index')::int, s.id, s.uri, s.name, NULL,
       sha256(convert_to(s.text_content,'UTF8'))
FROM research_runs r JOIN sources s ON s.notebook_id=r.notebook_id
  AND s.meta->>'research_run_id'=r.id::text
WHERE r.status='finished' AND s.meta->>'source_index' ~ '^[1-9][0-9]{0,2}$'
  AND s.uri IS NOT NULL AND s.text_content IS NOT NULL
ON CONFLICT DO NOTHING;
