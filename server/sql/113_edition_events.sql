-- Opt in one target per workspace. The binding covers the URL, signing key
-- and event filter. No destination, key, learner ID or course text is stored.
CREATE TABLE edition_event_subscriptions (
  space_id uuid PRIMARY KEY REFERENCES spaces(id) ON DELETE CASCADE,
  binding text NOT NULL CHECK (binding ~ '^[0-9a-f]{64}$'),
  types text[] NOT NULL CHECK (cardinality(types) BETWEEN 1 AND 2 AND
    types <@ ARRAY['course.published', 'lesson.completed']),
  enrolled_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (space_id, binding)
);

CREATE TABLE edition_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  space_id uuid NOT NULL,
  binding text NOT NULL,
  event_type text NOT NULL CHECK (event_type IN ('course.published','lesson.completed')),
  edition_id uuid NOT NULL REFERENCES path_editions(id) ON DELETE CASCADE,
  path_id uuid NOT NULL,
  edition_number integer NOT NULL,
  occurred_at timestamptz NOT NULL,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','sent','dead')),
  due_at timestamptz NOT NULL DEFAULT now(),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 8),
  replayed_at timestamptz,
  history jsonb NOT NULL DEFAULT '[]'::jsonb,
  FOREIGN KEY (space_id, binding) REFERENCES edition_event_subscriptions(space_id, binding) ON DELETE CASCADE
);
CREATE INDEX edition_events_due ON edition_events(space_id, due_at) WHERE state = 'pending';
CREATE INDEX edition_events_edition ON edition_events(edition_id);

CREATE FUNCTION queue_edition_event() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  kind text;
  edition uuid;
  happened_at timestamptz;
BEGIN
  IF TG_TABLE_NAME = 'path_editions' THEN
    kind := 'course.published';
    edition := NEW.id;
    happened_at := NEW.published_at;
  ELSE
    kind := 'lesson.completed';
    edition := NEW.edition_id;
    happened_at := NEW.completed_at;
  END IF;
  -- Insert-only source records provide idempotency. A retry hitting ON
  -- CONFLICT never fires an AFTER INSERT trigger a second time.
  INSERT INTO edition_events(space_id, binding, event_type, edition_id, path_id, edition_number, occurred_at)
    SELECT s.space_id, s.binding, kind, e.id, e.path_id, e.number, happened_at
    FROM path_editions e JOIN learning_paths p ON p.id = e.path_id
    JOIN edition_event_subscriptions s ON s.space_id = p.space_id
    WHERE e.id = edition AND kind = ANY(s.types) AND happened_at >= s.enrolled_at
    FOR KEY SHARE OF s;
  RETURN NEW;
END;
$$;
CREATE TRIGGER edition_published_event AFTER INSERT ON path_editions
  FOR EACH ROW EXECUTE FUNCTION queue_edition_event();
CREATE TRIGGER edition_receipt_event AFTER INSERT ON edition_receipts
  FOR EACH ROW EXECUTE FUNCTION queue_edition_event();
