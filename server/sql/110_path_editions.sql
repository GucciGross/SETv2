-- A published text edition is independent of the mutable lesson pages. Deleting
-- the path removes its editions. No historic completion is inferred or backfilled.
CREATE TABLE path_editions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  path_id uuid NOT NULL REFERENCES learning_paths(id) ON DELETE CASCADE,
  number integer NOT NULL CHECK (number > 0),
  digest text NOT NULL CHECK (digest ~ '^[a-f0-9]{64}$'),
  snapshot jsonb NOT NULL CHECK (jsonb_array_length(snapshot->'lessons') BETWEEN 1 AND 40),
  published_by uuid NOT NULL,
  published_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (path_id, number),
  UNIQUE (path_id, digest)
);

CREATE TABLE edition_receipts (
  edition_id uuid NOT NULL REFERENCES path_editions(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lesson_index integer NOT NULL CHECK (lesson_index BETWEEN 0 AND 39),
  completed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (edition_id, user_id, lesson_index)
);

CREATE FUNCTION reject_edition_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Published editions and lesson receipts cannot be edited';
END;
$$;
CREATE TRIGGER frozen_edition BEFORE UPDATE ON path_editions
  FOR EACH ROW EXECUTE FUNCTION reject_edition_update();
CREATE TRIGGER frozen_receipt BEFORE UPDATE ON edition_receipts
  FOR EACH ROW EXECUTE FUNCTION reject_edition_update();
