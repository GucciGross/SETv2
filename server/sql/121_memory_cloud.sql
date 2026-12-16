-- A connection is created only after the user explicitly chooses a folder.
ALTER TABLE memory_links DROP CONSTRAINT memory_links_mode_check;
ALTER TABLE memory_links ADD CONSTRAINT memory_links_mode_check
  CHECK (mode IN ('legacy','browser','windows','notion','obsidian','extension','relay','dropbox'));
CREATE UNIQUE INDEX memory_cloud_folder ON memory_links(space_id,user_id,mode,source_hash)
  WHERE mode IN ('relay','dropbox');
CREATE INDEX memory_cloud_due ON memory_links(next_check) WHERE mode IN ('relay','dropbox');
ALTER TABLE memory_link_pages ADD COLUMN remote_revision text;
CREATE TABLE memory_authorizations (
  state_hash text PRIMARY KEY,
  space_id uuid NOT NULL,
  user_id uuid NOT NULL,
  session_version integer NOT NULL,
  mode text NOT NULL CHECK (mode IN ('relay','dropbox')),
  stage text NOT NULL CHECK (stage IN ('authorize','choose')),
  secret text NOT NULL,
  expires_at timestamptz NOT NULL DEFAULT now() + interval '10 minutes',
  FOREIGN KEY (user_id,space_id) REFERENCES memberships(user_id,space_id) ON DELETE CASCADE
);
CREATE INDEX memory_authorization_expiry ON memory_authorizations(expires_at);
