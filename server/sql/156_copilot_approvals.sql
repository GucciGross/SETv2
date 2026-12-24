-- The proposal stays in the ordinary run history. Receipts store a digest,
-- never a second copy of the arguments, provider messages or tool output.
ALTER TABLE agent_runs ADD CONSTRAINT agent_runs_actor_key UNIQUE (id, space_id, user_id);
CREATE TABLE copilot_approvals (
  run_id uuid NOT NULL,
  call_id text NOT NULL,
  space_id uuid NOT NULL,
  user_id uuid NOT NULL,
  thread_id text NOT NULL,
  tool text NOT NULL,
  proposal_hash text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','cancelled','expired')),
  execution text NOT NULL DEFAULT 'waiting' CHECK (execution IN ('waiting','ready','running','succeeded','failed','stopped','uncertain')),
  requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  decided_at timestamptz,
  claimed_at timestamptz,
  finished_at timestamptz,
  lease_until timestamptz,
  PRIMARY KEY (run_id,call_id),
  FOREIGN KEY (run_id,space_id,user_id) REFERENCES agent_runs(id,space_id,user_id) ON DELETE CASCADE,
  CHECK ((status IN ('approved','rejected')) = (decided_at IS NOT NULL)),
  CHECK ((status='pending') = (execution='waiting')),
  CHECK (status='approved' OR execution IN ('waiting','stopped')),
  CHECK ((execution IN ('ready','running')) = (lease_until IS NOT NULL)),
  CHECK ((execution IN ('running','succeeded','failed','uncertain')) = (claimed_at IS NOT NULL)),
  CHECK ((execution IN ('stopped','succeeded','failed','uncertain')) = (finished_at IS NOT NULL))
);
CREATE INDEX copilot_approvals_recent ON copilot_approvals (space_id,user_id,requested_at DESC);
CREATE INDEX copilot_approvals_deadlines ON copilot_approvals (COALESCE(lease_until,expires_at))
  WHERE execution IN ('waiting','ready','running');
