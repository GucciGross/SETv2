-- A watch belongs to the member who sent the original request. Updates are
-- new, immutable replies. One head appears in the Watching filter per watch.
ALTER TABLE agent_work ADD COLUMN watch_root uuid REFERENCES agent_work ON DELETE CASCADE;
CREATE INDEX agent_work_watch_root ON agent_work(watch_root) WHERE watch_root IS NOT NULL;

CREATE TABLE agent_result_watches (
  root_id uuid PRIMARY KEY REFERENCES agent_work ON DELETE CASCADE,
  latest_id uuid NOT NULL REFERENCES agent_work ON DELETE CASCADE,
  space_id uuid NOT NULL,
  user_id uuid NOT NULL,
  agent uuid NOT NULL REFERENCES workspace_agents ON DELETE CASCADE,
  pickup_id uuid NOT NULL,
  signature text NOT NULL,
  generation uuid NOT NULL DEFAULT gen_random_uuid(),
  enabled boolean NOT NULL DEFAULT true,
  next_check timestamptz NOT NULL DEFAULT now(),
  checked_at timestamptz,
  check_id uuid,
  FOREIGN KEY(user_id,space_id) REFERENCES workspace_members(user_id,space_id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX one_active_result_watch ON agent_result_watches(agent,signature) WHERE enabled;
CREATE INDEX result_watches_due ON agent_result_watches(next_check,root_id) WHERE enabled;

-- A later opt-in cannot replay a previous watch. Keep the disabled generation
-- so a delayed enable from another tab cannot switch it back on.
CREATE FUNCTION stop_result_watches() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE agent_result_watches SET enabled=false,generation=gen_random_uuid(),check_id=NULL
    WHERE agent=NEW.id AND enabled;
  RETURN NEW;
END $$;
CREATE TRIGGER stop_result_watches AFTER UPDATE OF pickup_id,revoked_at,policy ON workspace_agents
  FOR EACH ROW WHEN (OLD.pickup_id IS DISTINCT FROM NEW.pickup_id
    OR NEW.policy<>'granted' OR NEW.revoked_at IS NOT NULL) EXECUTE FUNCTION stop_result_watches();
