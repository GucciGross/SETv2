-- A single revision protects all of one member's lists, even after the last
-- list is deleted. The JSON contains list IDs, names and ordered references.
CREATE TABLE saved_reading_lists (
  user_id uuid NOT NULL,
  space_id uuid NOT NULL,
  revision integer NOT NULL DEFAULT 0 CHECK (revision >= 0),
  lists jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(lists)='array' AND jsonb_array_length(lists) <= 12),
  PRIMARY KEY (user_id, space_id),
  FOREIGN KEY (user_id,space_id) REFERENCES workspace_members(user_id,space_id) ON DELETE CASCADE
);
