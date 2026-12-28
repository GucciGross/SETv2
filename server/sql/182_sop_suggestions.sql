-- A suggested edit is never a release, assignment, acknowledgement or page
-- revision. Editors and owners still use the procedure preview and decision.
CREATE TABLE sop_suggestions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  space_id uuid NOT NULL REFERENCES spaces ON DELETE CASCADE,
  path_id uuid NOT NULL REFERENCES learning_paths ON DELETE CASCADE,
  page_id uuid NOT NULL REFERENCES pages ON DELETE CASCADE,
  release_id uuid NOT NULL REFERENCES procedure_releases ON DELETE CASCADE,
  history_id uuid NOT NULL,
  author uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  agent_id uuid REFERENCES workspace_agents ON DELETE SET NULL,
  source_id uuid REFERENCES sources ON DELETE SET NULL,
  request_id uuid NOT NULL,
  fingerprint text NOT NULL,
  reason text NOT NULL,
  markdown text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  dismissed_at timestamptz,
  UNIQUE (space_id,author,request_id)
);
CREATE INDEX sop_review ON sop_suggestions(path_id,release_id,created_at DESC) WHERE dismissed_at IS NULL;
