-- Private marks follow one exact, ordinary saved page revision. Page text
-- stays in its original workspace. Removing a membership clears the marks.
CREATE TABLE page_checklists (
  space_id uuid NOT NULL,
  user_id uuid NOT NULL,
  page_id uuid NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
  version uuid NOT NULL,
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  listed boolean NOT NULL DEFAULT true,
  total integer NOT NULL CHECK (total BETWEEN 2 AND 20),
  checked integer[] NOT NULL DEFAULT '{}' CHECK (cardinality(checked) <= total),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(space_id,user_id,page_id),
  FOREIGN KEY(user_id,space_id) REFERENCES workspace_members(user_id,space_id) ON DELETE CASCADE
);
CREATE INDEX member_page_checklists ON page_checklists(space_id,user_id,updated_at DESC,page_id)
  WHERE listed;
