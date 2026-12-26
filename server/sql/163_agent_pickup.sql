-- Enabling pickup creates a new generation. Disabling it leaves outstanding
-- assignments available for manual pickup without replaying them on re-enable.
ALTER TABLE workspace_agents
  ADD COLUMN pickup_id uuid,
  ADD COLUMN pickup_seen_at timestamptz;

ALTER TABLE agent_work
  ADD COLUMN pickup_id uuid,
  ADD COLUMN picked_at timestamptz;

CREATE INDEX agent_work_pickup ON agent_work(agent, pickup_id, due_at, created_at, id)
  WHERE pickup_id IS NOT NULL AND state = 'pending';
