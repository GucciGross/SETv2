-- Selected, already redacted stills are deliberately separate from agent
-- task reports, notebook chunks, shareable files and public captures.
CREATE TABLE skill_demonstrations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  space_id uuid NOT NULL REFERENCES spaces ON DELETE CASCADE,
  notebook_id uuid NOT NULL REFERENCES notebooks ON DELETE CASCADE,
  recorder_id uuid REFERENCES users ON DELETE SET NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  request_id uuid NOT NULL,
  request_hash text NOT NULL,
  recording jsonb NOT NULL,
  UNIQUE(space_id, recorder_id, request_id),
  UNIQUE(space_id, id)
);
ALTER TABLE skill_drafts ADD COLUMN demonstration_id uuid,
  ADD FOREIGN KEY (space_id, demonstration_id)
  REFERENCES skill_demonstrations(space_id, id) ON DELETE CASCADE;
CREATE INDEX skill_demo_drafts ON skill_drafts(demonstration_id) WHERE demonstration_id IS NOT NULL;

-- Revisions share a single evidence set. Delete it with the last revision.
CREATE FUNCTION release_skill_demonstration() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM skill_demonstrations WHERE id=OLD.demonstration_id FOR UPDATE;
  DELETE FROM skill_demonstrations WHERE id=OLD.demonstration_id
    AND NOT EXISTS (SELECT 1 FROM skill_drafts WHERE demonstration_id=OLD.demonstration_id);
  RETURN OLD;
END;
$$;
CREATE TRIGGER last_demonstration_reference AFTER DELETE ON skill_drafts
  FOR EACH ROW WHEN (OLD.demonstration_id IS NOT NULL) EXECUTE FUNCTION release_skill_demonstration();
