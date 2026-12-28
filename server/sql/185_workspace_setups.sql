-- A retry must never recreate pages, notebooks or a discarded private draft.
-- Store identifiers and the digest only. The new content lives in its usual tables.
CREATE TABLE workspace_setups (
  space_id uuid NOT NULL REFERENCES spaces ON DELETE CASCADE,
  author uuid NOT NULL REFERENCES users ON DELETE CASCADE,
  request_id uuid NOT NULL,
  agent_id uuid REFERENCES workspace_agents ON DELETE SET NULL,
  fingerprint text NOT NULL,
  pages uuid[] NOT NULL,
  notebooks uuid[] NOT NULL,
  draft_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (space_id, author, request_id)
);
