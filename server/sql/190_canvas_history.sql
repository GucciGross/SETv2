-- A legacy board keeps its exact current version. Never invent missing history.
CREATE TABLE canvas_versions (
  space_id uuid NOT NULL REFERENCES spaces ON DELETE CASCADE,
  version int NOT NULL CHECK(version>0),
  board jsonb NOT NULL CHECK(jsonb_typeof(board)='object'),
  user_id uuid,
  agent_id uuid,
  event_id uuid NOT NULL DEFAULT gen_random_uuid(),
  request_id uuid,
  fingerprint text,
  changes jsonb NOT NULL DEFAULT '[]',
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(space_id,version),
  UNIQUE(space_id,user_id,request_id)
);
INSERT INTO canvas_versions(space_id,version,board,user_id,created_at)
  SELECT space_id,version,board,updated_by,updated_at FROM workspace_canvases;
