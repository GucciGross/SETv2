-- Suggestions are separate from recall. Closing a suggestion erases its text.
-- A reviewed version keeps its own quote and links to the proposing installation.
CREATE TABLE observation_proposals (
  space_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  observation_id uuid NOT NULL,
  version int NOT NULL,
  submitted_by uuid NOT NULL,
  agent_id uuid NOT NULL,
  request_id uuid NOT NULL,
  fingerprint text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  data jsonb,
  decision text CHECK(decision IN ('accepted','edited','rejected','superseded')),
  decided_by uuid,
  decided_at timestamptz,
  decision_request uuid,
  result_version int,
  PRIMARY KEY(space_id,id),
  UNIQUE(space_id,submitted_by,request_id),
  UNIQUE(space_id,decided_by,decision_request),
  UNIQUE(space_id,observation_id,result_version),
  FOREIGN KEY(space_id,observation_id,version)
    REFERENCES observation_versions(space_id,observation_id,version) ON DELETE CASCADE,
  FOREIGN KEY(space_id,observation_id,result_version)
    REFERENCES observation_versions(space_id,observation_id,version) ON DELETE CASCADE,
  CHECK ((decision IS NULL) = (data IS NOT NULL)),
  CHECK ((decision IS NULL) = (decided_at IS NULL)),
  CHECK (coalesce(decision IN ('accepted','edited'),false) = (result_version IS NOT NULL))
);
CREATE UNIQUE INDEX observation_pending_per_connection
  ON observation_proposals(space_id,observation_id,agent_id) WHERE decision IS NULL;
CREATE INDEX observation_proposals_pending
  ON observation_proposals(space_id,created_at,id) WHERE decision IS NULL;
CREATE INDEX observation_proposals_agent
  ON observation_proposals(space_id,submitted_by,agent_id);
