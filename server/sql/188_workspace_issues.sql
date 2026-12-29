-- One record per shared issue. Personal assignments stay in agent_work.
CREATE TABLE workspace_issues (
  space_id uuid NOT NULL REFERENCES spaces ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  version int NOT NULL DEFAULT 1 CHECK (version > 0),
  created_by uuid NOT NULL,
  handoff_id uuid REFERENCES agent_work(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  data jsonb NOT NULL CHECK (jsonb_typeof(data)='object' AND data ?& ARRAY['title','state','sources','blockers']),
  PRIMARY KEY (space_id,id)
);
CREATE INDEX workspace_issue_list ON workspace_issues(space_id,updated_at DESC,id);
CREATE INDEX workspace_issue_assignee ON workspace_issues(space_id,(data->'assignee'->>'id'));
CREATE INDEX workspace_issue_sources ON workspace_issues USING gin ((data->'sources') jsonb_path_ops);

-- A version is an immutable review point, including after later edits.
-- IDs here are historical actor references. Losing a membership or a
-- credential must not erase who made a change or accepted an outcome.
CREATE TABLE issue_log (
  space_id uuid NOT NULL,
  issue_id uuid NOT NULL,
  version int NOT NULL CHECK(version > 0),
  event_id uuid NOT NULL DEFAULT gen_random_uuid(),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  user_id uuid NOT NULL,
  agent_id uuid,
  request_id uuid NOT NULL,
  fingerprint text NOT NULL,
  action text NOT NULL CHECK(action IN ('created','edited','commented','submitted','accepted','rejected')),
  message text NOT NULL,
  changes jsonb NOT NULL,
  snapshot jsonb NOT NULL,
  PRIMARY KEY (space_id,issue_id,version),
  UNIQUE (space_id,event_id),
  UNIQUE (space_id,user_id,request_id),
  FOREIGN KEY (space_id,issue_id) REFERENCES workspace_issues(space_id,id) ON DELETE CASCADE
);

-- Application events use the same per-workspace commit order as connector
-- replay. The legacy knowledge stream still filters to its original kinds.
ALTER TABLE connector_events DROP CONSTRAINT connector_events_kind_check;
ALTER TABLE connector_events ADD CONSTRAINT connector_events_kind_check
  CHECK(kind IN ('page','file','memory','collection','issue','canvas','observation'));
CREATE INDEX connector_surface_changes ON connector_events(space_id,kind,tick DESC);
