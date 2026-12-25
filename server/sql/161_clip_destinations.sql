-- Existing personal clip tokens retain their original behavior. New
-- bookmarklets name one workspace and expire with that membership.
ALTER TABLE clip_tokens ADD COLUMN IF NOT EXISTS space_id uuid;
ALTER TABLE clip_tokens ADD CONSTRAINT clip_tokens_membership
  FOREIGN KEY (user_id, space_id) REFERENCES workspace_members(user_id, space_id) ON DELETE CASCADE;
