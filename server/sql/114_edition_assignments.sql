-- An edition already belongs to exactly one path. Referencing its immutable
-- ID keeps a task independent of subsequent edits and new publications.
-- Existing live rosters and receipts are never copied into this table.
CREATE TABLE edition_assignments (
  edition_id uuid NOT NULL REFERENCES path_editions(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  assigned_at timestamptz NOT NULL DEFAULT now(),
  assigned_by uuid NOT NULL,
  PRIMARY KEY (edition_id, user_id)
);
CREATE INDEX edition_assignments_learner ON edition_assignments(user_id, assigned_at DESC);

CREATE FUNCTION reject_assignment_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Assign a separate edition to change the assigned text';
END;
$$;
CREATE TRIGGER frozen_assignment BEFORE UPDATE ON edition_assignments
  FOR EACH ROW EXECUTE FUNCTION reject_assignment_update();
