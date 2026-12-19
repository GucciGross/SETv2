-- The account side stores routing metadata only. No workspace or device data.
CREATE TABLE relay_claims (
  account uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  digest text UNIQUE NOT NULL,
  expires timestamptz NOT NULL
);
CREATE TABLE relay_links (
  route text PRIMARY KEY,
  account uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  digest text UNIQUE NOT NULL,
  created timestamptz NOT NULL DEFAULT now(),
  seen timestamptz
);
CREATE INDEX relay_account ON relay_links(account);
-- Self-host only. The connector key is derived locally, never persisted here.
CREATE TABLE relay_settings (
  space_id uuid PRIMARY KEY REFERENCES spaces(id) ON DELETE CASCADE,
  seed uuid NOT NULL UNIQUE,
  route text NOT NULL UNIQUE,
  domain text NOT NULL,
  cloud text NOT NULL,
  features jsonb NOT NULL DEFAULT '{}'
);
CREATE TABLE relay_devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  space_id uuid NOT NULL REFERENCES relay_settings(space_id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  FOREIGN KEY(space_id,user_id) REFERENCES workspace_members(space_id,user_id) ON DELETE CASCADE,
  version int NOT NULL,
  kind text NOT NULL CHECK(kind IN ('browser','mcp')),
  label text NOT NULL,
  digest text UNIQUE NOT NULL,
  client_id text,
  paired boolean NOT NULL DEFAULT false,
  expires timestamptz NOT NULL,
  seen timestamptz
);
CREATE INDEX relay_devices_space ON relay_devices(space_id);
CREATE FUNCTION relay_drop_token() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.client_id IS NOT NULL THEN
    UPDATE mcp_tokens SET status='revoked' WHERE client_id=OLD.client_id AND user_id=OLD.user_id AND space_id=OLD.space_id;
  END IF;
  RETURN OLD;
END $$;
CREATE TRIGGER relay_drop_token AFTER DELETE ON relay_devices FOR EACH ROW EXECUTE FUNCTION relay_drop_token();
CREATE TABLE relay_events (
  space_id uuid NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  event text NOT NULL,
  created timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX relay_recent ON relay_events(space_id,created DESC);
