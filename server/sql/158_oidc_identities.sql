-- An email address is contact information, never evidence of a prior binding.
-- Earlier accounts need a personal login and explicit confirmation to enroll.
CREATE TABLE oidc_identities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  issuer text NOT NULL, subject text NOT NULL,
  user_id uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  email text NOT NULL, linked_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (issuer,subject), UNIQUE(user_id,issuer)
);
CREATE TABLE oidc_flows (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  state_hash text NOT NULL UNIQUE, browser_hash text NOT NULL,
  nonce text NOT NULL, provider text NOT NULL, issuer text NOT NULL, client_id text NOT NULL,
  stage text NOT NULL CHECK (stage IN ('started','exchanging','confirm','linked','declined','finish')),
  user_id uuid REFERENCES users ON DELETE CASCADE,
  session_id text, session_version integer, space_id uuid,
  subject text, email text,
  expires_at timestamptz NOT NULL DEFAULT (now()+interval '10 minutes')
);
CREATE INDEX oidc_flows_expiry ON oidc_flows(expires_at);
CREATE INDEX oidc_flows_pending ON oidc_flows(user_id,session_id,stage);
CREATE TABLE oidc_signins (
  session_id text PRIMARY KEY,
  identity_id uuid NOT NULL REFERENCES oidc_identities ON DELETE CASCADE,
  signed_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX oidc_signins_identity ON oidc_signins(identity_id);
CREATE INDEX oidc_signins_expiry ON oidc_signins(expires_at);
