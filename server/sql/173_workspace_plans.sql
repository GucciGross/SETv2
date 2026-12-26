-- Each member can pin the sources for one private plan on Home. Do not
-- persist reply titles, checklist items, page text or completion records.
CREATE TABLE workspace_plans (
  user_id uuid NOT NULL,
  space_id uuid NOT NULL,
  sections text[] NOT NULL CHECK (cardinality(sections) <= 6),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  PRIMARY KEY (user_id, space_id),
  FOREIGN KEY (user_id, space_id) REFERENCES workspace_members(user_id, space_id) ON DELETE CASCADE
);
