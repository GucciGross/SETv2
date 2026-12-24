-- A client registration is reusable. Every fresh authorization creates a separate
-- installation. Rotation proves continuity by consuming its current credential.
DROP TRIGGER mcp_agent_created ON mcp_tokens;
DROP FUNCTION register_workspace_agent();
ALTER TABLE workspace_agents
  DROP CONSTRAINT workspace_agents_space_id_user_id_client_id_key,
  ADD UNIQUE(id,space_id,user_id,client_id),
  ADD COLUMN installed_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN revoked_at timestamptz,
  ADD COLUMN api_id uuid UNIQUE,
  ADD COLUMN api_expires_at timestamptz,
  ADD COLUMN api_scopes text[],
  ADD COLUMN api_tools text[],
  ADD COLUMN api_session text,
  ADD COLUMN api_session_version integer,
  ADD CONSTRAINT terminal_revocation CHECK (revoked_at IS NULL OR (policy='paused' AND api_id IS NULL));
CREATE INDEX agent_sponsor ON workspace_agents(space_id,user_id);
ALTER TABLE mcp_tokens ADD COLUMN agent_id uuid;
ALTER TABLE agent_work ADD COLUMN api_id uuid;
ALTER TABLE mcp_calls ADD COLUMN agent_id uuid;
-- Older call logs lack a credential identifier. Preserve client and sponsor
-- without attributing those calls to a specific installation retroactively.
UPDATE mcp_tokens t SET agent_id=a.id FROM workspace_agents a
 WHERE (t.space_id,t.user_id,t.client_id)=(a.space_id,a.user_id,a.client_id);
UPDATE workspace_agents a SET installed_at=t.first_seen FROM
 (SELECT agent_id,min(created_at) first_seen FROM mcp_tokens GROUP BY agent_id) t
 WHERE a.id=t.agent_id;

-- Retain the original identity on the first active credential and historical
-- records. Split additional active grants without widening their permissions.
DO $$
DECLARE t record; installed uuid;
BEGIN
  FOR t IN SELECT * FROM (SELECT id,agent_id,created_at,
    row_number() OVER (PARTITION BY agent_id ORDER BY created_at,id) rn
    FROM mcp_tokens WHERE status='active') current_tokens WHERE rn>1
  LOOP
    INSERT INTO workspace_agents(space_id,user_id,client_id,label,policy,allowed_tools,review_tools,installed_at)
    SELECT space_id,user_id,client_id,label,policy,allowed_tools,review_tools,t.created_at
      FROM workspace_agents WHERE id=t.agent_id RETURNING id INTO installed;
    INSERT INTO collection_grants(collection_id,role_id,principal,kind)
    SELECT collection_id,role_id,installed,kind FROM collection_grants WHERE kind='agent' AND principal=t.agent_id;
    UPDATE mcp_tokens SET agent_id=installed WHERE id=t.id;
  END LOOP;
END $$;
ALTER TABLE mcp_tokens ALTER COLUMN agent_id SET NOT NULL,
  ADD FOREIGN KEY(agent_id,space_id,user_id,client_id)
    REFERENCES workspace_agents(id,space_id,user_id,client_id) ON DELETE CASCADE;
CREATE UNIQUE INDEX active_installation ON mcp_tokens(agent_id) WHERE status='active';
CREATE INDEX agent_calls ON mcp_calls(space_id,agent_id,created_at DESC);

CREATE FUNCTION register_workspace_agent() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.agent_id IS NULL THEN
    INSERT INTO workspace_agents (space_id,user_id,client_id)
    VALUES (NEW.space_id,NEW.user_id,NEW.client_id) RETURNING id INTO NEW.agent_id;
  ELSE
    PERFORM 1 FROM workspace_agents WHERE id=NEW.agent_id
      AND revoked_at IS NULL AND policy<>'paused' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Inactive installation'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER mcp_agent_created BEFORE INSERT ON mcp_tokens
FOR EACH ROW EXECUTE FUNCTION register_workspace_agent();
