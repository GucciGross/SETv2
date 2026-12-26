-- A push subscription alone never opts a member into agent alerts.
-- Keep a disabled row to reject late changes from another tab.
CREATE TABLE agent_device_alerts (
  subscription_id uuid NOT NULL REFERENCES push_subscriptions(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  space_id uuid NOT NULL,
  mode text NOT NULL CHECK (mode IN ('off', 'watches', 'all')),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (subscription_id, space_id),
  FOREIGN KEY (user_id,space_id) REFERENCES workspace_members(user_id,space_id) ON DELETE CASCADE
);
CREATE INDEX agent_alert_recipient ON agent_device_alerts(user_id,space_id) WHERE mode <> 'off';

-- A browser can be shared by several SET accounts. A new account or
-- replacement subscription must choose its own settings, even on the
-- same endpoint. Rotate the row ID to invalidate outdated settings tabs.
CREATE FUNCTION clear_agent_device_alerts() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM agent_device_alerts WHERE subscription_id=OLD.id;
  NEW.id := gen_random_uuid();
  RETURN NEW;
END $$;
CREATE TRIGGER clear_agent_device_alerts BEFORE UPDATE OF user_id, p256dh, auth ON push_subscriptions
  FOR EACH ROW WHEN (OLD.user_id IS DISTINCT FROM NEW.user_id OR
    OLD.p256dh IS DISTINCT FROM NEW.p256dh OR OLD.auth IS DISTINCT FROM NEW.auth)
  EXECUTE FUNCTION clear_agent_device_alerts();
