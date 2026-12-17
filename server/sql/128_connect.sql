CREATE TABLE connect_invites (
 space_id uuid NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
 user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 version integer NOT NULL,
 code_hash text UNIQUE NOT NULL, qr_hash text UNIQUE NOT NULL,
 expires_at timestamptz NOT NULL DEFAULT now()+interval '2 minutes',
 PRIMARY KEY(space_id,user_id)
);
CREATE TABLE connect_devices (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 space_id uuid NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
 user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 version integer NOT NULL, public_key text NOT NULL UNIQUE,
 label text NOT NULL, paired_at timestamptz NOT NULL DEFAULT now(),
 last_seen timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL DEFAULT now()+interval '90 days'
);
CREATE INDEX connect_owner ON connect_devices(user_id,space_id);
CREATE TABLE connect_requests (
 device_id uuid REFERENCES connect_devices(id) ON DELETE CASCADE,
 request_id uuid NOT NULL, received_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(device_id,request_id)
);
CREATE INDEX connect_replay_expiry ON connect_requests(received_at);
CREATE FUNCTION forget_connect_access() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 DELETE FROM connect_invites WHERE user_id=OLD.user_id AND space_id=OLD.space_id;
 DELETE FROM connect_devices WHERE user_id=OLD.user_id AND space_id=OLD.space_id;
 RETURN OLD;
END $$;
CREATE TRIGGER forget_connect_membership AFTER DELETE ON memberships FOR EACH ROW EXECUTE FUNCTION forget_connect_access();
