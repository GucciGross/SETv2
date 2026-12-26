-- A pin follows the active watch across new replies. It never saves a
-- copy of the reply or changes read receipts. Restarting is a new opt-in.
ALTER TABLE agent_result_watches
  ADD COLUMN home_pinned_at timestamptz,
  ADD COLUMN home_revision integer NOT NULL DEFAULT 1;

CREATE INDEX home_pinned_watches ON agent_result_watches (space_id, user_id, home_pinned_at DESC)
  WHERE enabled AND home_pinned_at IS NOT NULL;

CREATE FUNCTION reset_watch_pin() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.home_pinned_at := NULL;
  NEW.home_revision := 1;
  RETURN NEW;
END $$;
CREATE TRIGGER reset_watch_pin BEFORE UPDATE OF enabled, generation ON agent_result_watches
  FOR EACH ROW WHEN (OLD.generation IS DISTINCT FROM NEW.generation OR OLD.enabled IS DISTINCT FROM NEW.enabled)
  EXECUTE FUNCTION reset_watch_pin();
