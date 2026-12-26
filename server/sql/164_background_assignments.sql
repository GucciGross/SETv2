-- A member may connect SET without a bearer token. This reserved client
-- cannot be used to mint an MCP or Content API credential.
ALTER TABLE workspace_agents
  ADD COLUMN pickup_mode text NOT NULL DEFAULT 'client' CHECK (pickup_mode IN ('client', 'set')),
  ADD COLUMN pickup_provider text,
  ADD CONSTRAINT background_only CHECK (client_id <> 'set-background' OR
    (api_id IS NULL AND pickup_mode='set'));

ALTER TABLE mcp_tokens ADD CONSTRAINT external_client CHECK (client_id <> 'set-background');
CREATE UNIQUE INDEX personal_background_agent ON workspace_agents(space_id, user_id)
  WHERE client_id='set-background' AND revoked_at IS NULL;

-- Never feed these rows to bearer authentication. This view describes only
-- the ability to receive personal assignments. Tool policy still applies.
CREATE VIEW agent_assignment_grants AS
  SELECT agent_id, space_id, user_id, scope, last_used_at, created_at + interval '30 days' AS expires_at
    FROM mcp_tokens WHERE status='active'
  UNION ALL
  SELECT id, space_id, user_id, 'mcp:read mcp:reply', NULL, NULL
    FROM workspace_agents WHERE client_id='set-background' AND revoked_at IS NULL;

-- Record who actually claimed the item even if the member switches modes.
ALTER TABLE agent_work ADD COLUMN background_run boolean NOT NULL DEFAULT false;
CREATE INDEX background_claims ON agent_work(updated_at)
  WHERE background_run AND state='accepted';
CREATE UNIQUE INDEX one_background_claim_per_agent ON agent_work(agent)
  WHERE background_run AND state='accepted';
