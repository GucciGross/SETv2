-- Only unsubmitted choice indexes live here. No draft has a score or
-- contributes to reports. The immutable responses retain their own keys.
CREATE TABLE procedure_drafts (
  release_id uuid NOT NULL,
  user_id uuid NOT NULL,
  stage text NOT NULL CHECK(stage IN ('immediate','practice','delayed')),
  version integer NOT NULL CHECK(version>0),
  choices integer[] NOT NULL CHECK(cardinality(choices) BETWEEN 1 AND 8),
  expires_at timestamptz NOT NULL,
  PRIMARY KEY(release_id,user_id,stage),
  FOREIGN KEY(release_id,user_id) REFERENCES procedure_enrollments ON DELETE CASCADE
);
CREATE INDEX procedure_draft_expiry ON procedure_drafts(expires_at);
