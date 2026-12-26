-- A private portrait follows one installation, never a client registration.
-- Keep the revision on reset so old requests cannot restore a removed look.
CREATE TABLE agent_portraits (
  agent_id uuid PRIMARY KEY REFERENCES workspace_agents(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  space_id uuid NOT NULL,
  appearance jsonb CHECK (appearance IS NULL OR jsonb_typeof(appearance)='object'),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  FOREIGN KEY (user_id,space_id) REFERENCES workspace_members(user_id,space_id) ON DELETE CASCADE
);
