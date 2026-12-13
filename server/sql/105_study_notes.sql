-- A private note follows one occurrence of a page, never a replacement step.
CREATE TABLE IF NOT EXISTS study_notes (
  space_id uuid NOT NULL,
  user_id uuid NOT NULL,
  path_id uuid NOT NULL REFERENCES learning_paths(id) ON DELETE CASCADE,
  item_index integer NOT NULL CHECK (item_index >= 0),
  page_id uuid NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
  -- Deletion erases the text and keeps a version to reject late creates.
  text text CHECK (char_length(text) BETWEEN 1 AND 4000),
  version uuid NOT NULL DEFAULT gen_random_uuid(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (space_id, user_id, path_id, item_index, page_id),
  FOREIGN KEY (user_id, space_id) REFERENCES memberships(user_id, space_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS study_notes_recent_idx ON study_notes(space_id, user_id, updated_at DESC) WHERE text IS NOT NULL;
CREATE INDEX IF NOT EXISTS study_notes_path_idx ON study_notes(path_id);
CREATE INDEX IF NOT EXISTS study_notes_page_idx ON study_notes(page_id);
