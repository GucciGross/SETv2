ALTER TABLE workspace_agents ADD COLUMN allowed_tools text[],
 ADD COLUMN review_tools text[] NOT NULL DEFAULT '{}';

CREATE TABLE agent_work (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 space_id uuid NOT NULL REFERENCES spaces ON DELETE CASCADE,
 kind text NOT NULL CHECK(kind IN ('handoff','approval')),
 sponsor uuid NOT NULL REFERENCES users ON DELETE CASCADE,
 creator uuid REFERENCES workspace_agents ON DELETE CASCADE,
 recipient uuid NOT NULL REFERENCES users ON DELETE CASCADE,
 agent uuid REFERENCES workspace_agents ON DELETE CASCADE,
 token_id uuid REFERENCES mcp_tokens ON DELETE CASCADE,
 request_id uuid NOT NULL, fingerprint text NOT NULL,
 summary text NOT NULL, detail jsonb NOT NULL,
 state text NOT NULL DEFAULT 'pending', version int NOT NULL DEFAULT 1,
 due_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(space_id,sponsor,request_id)
);
CREATE INDEX agent_work_recipient ON agent_work(space_id,recipient,updated_at DESC);
CREATE TABLE agent_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 space_id uuid NOT NULL REFERENCES spaces ON DELETE CASCADE,
 work_id uuid REFERENCES agent_work ON DELETE CASCADE,
 user_id uuid NOT NULL, agent uuid, action text NOT NULL, note text,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX agent_events_space ON agent_events(space_id,id);
CREATE INDEX agent_events_work ON agent_events(work_id,id);

-- A new binding invalidates pending deliveries and the previous connector key.
CREATE TABLE slack_bindings (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 space_id uuid NOT NULL REFERENCES spaces ON DELETE CASCADE,
 user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
 team text NOT NULL, member text NOT NULL, channel text NOT NULL,
 UNIQUE(space_id,user_id), UNIQUE(space_id,team,member),
 FOREIGN KEY(user_id,space_id) REFERENCES memberships(user_id,space_id) ON DELETE CASCADE
);
CREATE TABLE slack_cards (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 binding uuid NOT NULL REFERENCES slack_bindings ON DELETE CASCADE,
 agent uuid REFERENCES workspace_agents ON DELETE CASCADE,
 token_id uuid REFERENCES mcp_tokens ON DELETE CASCADE,
 request_id uuid NOT NULL, digest text NOT NULL, data jsonb NOT NULL,
 work_id uuid REFERENCES agent_work ON DELETE CASCADE,
 thread_ts text, message_ts text, version int NOT NULL DEFAULT 1,
 sent int NOT NULL DEFAULT 0, lease uuid, lease_until timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(binding,request_id)
);
CREATE INDEX slack_pending ON slack_cards(binding,created_at) WHERE sent<version;
CREATE TABLE slack_nonces (
 binding uuid REFERENCES slack_bindings ON DELETE CASCADE, nonce uuid, created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(binding,nonce)
);
CREATE FUNCTION refresh_work_cards() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 UPDATE slack_cards SET version=version+1 WHERE work_id=NEW.id;
 RETURN NEW;
END $$;
CREATE TRIGGER refresh_work_cards AFTER UPDATE ON agent_work FOR EACH ROW EXECUTE FUNCTION refresh_work_cards();

CREATE TABLE training_groups (
 space_id uuid NOT NULL, user_id uuid NOT NULL, department text NOT NULL,
 FOREIGN KEY(user_id,space_id) REFERENCES memberships(user_id,space_id) ON DELETE CASCADE,
 PRIMARY KEY(space_id,user_id)
);
CREATE TABLE training_rules (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), space_id uuid NOT NULL REFERENCES spaces ON DELETE CASCADE,
 sponsor uuid NOT NULL REFERENCES users ON DELETE CASCADE, agent uuid REFERENCES workspace_agents ON DELETE CASCADE,
 request_id uuid NOT NULL, fingerprint text NOT NULL,
 edition uuid NOT NULL REFERENCES path_editions ON DELETE CASCADE,
 quiz uuid REFERENCES decks ON DELETE CASCADE, pass int NOT NULL CHECK(pass BETWEEN 1 AND 100),
 audience text NOT NULL, department text, due_days int NOT NULL,
 repeat_days int, reminder_days int, enabled boolean NOT NULL DEFAULT true,
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(space_id,sponsor,request_id)
);
CREATE TABLE training_cycles (
 rule uuid REFERENCES training_rules ON DELETE CASCADE, learner uuid REFERENCES users ON DELETE CASCADE,
 cycle int NOT NULL, starts timestamptz NOT NULL, due timestamptz NOT NULL,
 reminded timestamptz, PRIMARY KEY(rule,learner,cycle)
);
CREATE INDEX training_cycle_due ON training_cycles(due);
CREATE TABLE agent_watches (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), space_id uuid NOT NULL REFERENCES spaces ON DELETE CASCADE,
 sponsor uuid NOT NULL REFERENCES users ON DELETE CASCADE, agent uuid REFERENCES workspace_agents ON DELETE CASCADE,
 query text NOT NULL, fingerprint text NOT NULL DEFAULT '', created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE NULLS NOT DISTINCT(space_id,sponsor,agent,query)
);
CREATE TABLE agent_alerts (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 space_id uuid NOT NULL REFERENCES spaces ON DELETE CASCADE, sponsor uuid NOT NULL REFERENCES users ON DELETE CASCADE,
 agent uuid REFERENCES workspace_agents ON DELETE CASCADE, category text NOT NULL,
 summary text NOT NULL, reference uuid, created_at timestamptz NOT NULL DEFAULT now(), seen timestamptz
);
CREATE INDEX agent_alert_queue ON agent_alerts(space_id,sponsor,agent,id) WHERE seen IS NULL;
CREATE TABLE operations_subscriptions(token_id uuid PRIMARY KEY REFERENCES mcp_tokens(id) ON DELETE CASCADE);
