CREATE TABLE mobile_captures (
 space_id uuid REFERENCES spaces(id) ON DELETE CASCADE,
 user_id uuid REFERENCES users(id) ON DELETE CASCADE,
 request_id uuid NOT NULL, page_id uuid NOT NULL DEFAULT gen_random_uuid(),
 digest text NOT NULL, PRIMARY KEY(space_id,user_id,request_id)
);
CREATE TABLE mobile_devices (
 token text PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 registered_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE mobile_delivery (
 notice uuid NOT NULL REFERENCES notifications(id) ON DELETE CASCADE,
 token text NOT NULL REFERENCES mobile_devices(token) ON DELETE CASCADE,
 attempts integer NOT NULL DEFAULT 0, retry_at timestamptz DEFAULT now(),
 PRIMARY KEY(notice,token)
);
CREATE FUNCTION queue_mobile_notice() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO mobile_delivery(notice,token) SELECT NEW.id,token FROM mobile_devices WHERE user_id=NEW.user_id;
 RETURN NEW;
END $$;
CREATE TRIGGER mobile_notice AFTER INSERT ON notifications FOR EACH ROW EXECUTE FUNCTION queue_mobile_notice();
