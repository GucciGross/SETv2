-- A connection belongs to one sponsor and workspace across token refreshes.
CREATE TABLE workspace_agents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  space_id uuid NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client_id text NOT NULL,
  label text CHECK (length(label) BETWEEN 1 AND 80),
  policy text NOT NULL DEFAULT 'granted' CHECK (policy IN ('granted','observe','pages','paused')),
  UNIQUE (space_id, user_id, client_id)
);

INSERT INTO workspace_agents (space_id, user_id, client_id)
SELECT DISTINCT space_id, user_id, client_id FROM mcp_tokens;

CREATE FUNCTION register_workspace_agent() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO workspace_agents (space_id, user_id, client_id)
  VALUES (NEW.space_id, NEW.user_id, NEW.client_id)
  ON CONFLICT (space_id, user_id, client_id) DO NOTHING;
  RETURN NEW;
END;
$$;
CREATE TRIGGER mcp_agent_created AFTER INSERT ON mcp_tokens
FOR EACH ROW EXECUTE FUNCTION register_workspace_agent();

-- Keep the displayed name at edit time even after a rename or disconnect.
ALTER TABLE page_versions ADD COLUMN agent_id uuid,
  ADD COLUMN agent_name text, ADD COLUMN agent_tool text,
  ADD COLUMN result_markdown text;
