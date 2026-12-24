-- A member's personal choices for one workspace. No names or preferences
-- belong in the public member roster. Keep the revision after a reset so
-- retrying an earlier save cannot bring the removed profile back.
CREATE TABLE workspace_bots (
  user_id uuid NOT NULL,
  space_id uuid NOT NULL,
  profile jsonb CHECK (profile IS NULL OR jsonb_typeof(profile) = 'object'),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  PRIMARY KEY (user_id, space_id),
  FOREIGN KEY (user_id, space_id) REFERENCES workspace_members(user_id, space_id) ON DELETE CASCADE
);
