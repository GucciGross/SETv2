-- A record points to exactly one source for its entire lifetime. A correction
-- advances its version. No scope or source can be promoted by editing text.
CREATE TABLE observations (
  space_id uuid NOT NULL REFERENCES spaces ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  scope text NOT NULL CHECK(scope IN ('personal','workspace','agent')),
  custodian uuid,
  created_by uuid NOT NULL,
  agent_id uuid,
  source_kind text NOT NULL CHECK(source_kind IN ('page','note')),
  source_id uuid NOT NULL,
  version int NOT NULL CHECK(version>0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  removed_at timestamptz,
  PRIMARY KEY(space_id,id),
  FOREIGN KEY(custodian,space_id) REFERENCES workspace_members(user_id,space_id) ON DELETE CASCADE,
  CHECK((scope='workspace')=(custodian IS NULL)),
  CHECK((scope='agent')=(agent_id IS NOT NULL)),
  CHECK(scope<>'workspace' OR source_kind='page')
);
CREATE INDEX observations_owners ON observations(space_id,scope,custodian,agent_id,updated_at DESC);
CREATE INDEX observations_source ON observations(space_id,source_kind,source_id) WHERE removed_at IS NULL;

-- Forgetting removes text from every revision, keeping an opaque receipt for
-- replay and attribution. It cannot remove a source edition or receipt.
CREATE TABLE observation_versions (
  space_id uuid NOT NULL,
  observation_id uuid NOT NULL,
  version int NOT NULL CHECK(version>0),
  user_id uuid NOT NULL,
  agent_id uuid,
  request_id uuid NOT NULL,
  event_id uuid NOT NULL DEFAULT gen_random_uuid(),
  fingerprint text NOT NULL,
  action text NOT NULL CHECK(action IN ('retained','corrected','forgotten')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  data jsonb CHECK(data IS NULL OR data ?& ARRAY['kind','topic','statement','evidence','revision','releaseId','observedAt']),
  PRIMARY KEY(space_id,observation_id,version),
  UNIQUE(space_id,user_id,request_id),
  FOREIGN KEY(space_id,observation_id) REFERENCES observations(space_id,id) ON DELETE CASCADE
);
CREATE INDEX observation_topic ON observation_versions(space_id,lower(data->>'topic')) WHERE data IS NOT NULL;
CREATE INDEX observation_terms ON observation_versions USING gin(to_tsvector('simple',
  (data->>'topic')||' '||(data->>'statement')||' '||(data->>'evidence'))) WHERE data IS NOT NULL;
