-- A discarded or published draft keeps its request key but no lesson content.
CREATE TABLE IF NOT EXISTS training_drafts (
  space_id uuid NOT NULL,
  created_by uuid NOT NULL,
  request_id uuid NOT NULL,
  content jsonb CHECK (content IS NULL OR jsonb_typeof(content) = 'object'),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (space_id, created_by, request_id),
  FOREIGN KEY (created_by, space_id) REFERENCES memberships(user_id, space_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS training_drafts_active_idx
  ON training_drafts (space_id, created_by, updated_at DESC, request_id) WHERE content IS NOT NULL;
