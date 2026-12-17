CREATE TABLE page_merges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  space_id uuid NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  sponsor uuid REFERENCES users(id) ON DELETE SET NULL,
  agent_id uuid,
  agent_name text,
  request_id uuid NOT NULL,
  sources jsonb NOT NULL,
  title text NOT NULL,
  markdown text NOT NULL,
  explanation text NOT NULL,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','approved','rejected','undone')),
  result_id uuid,
  archived jsonb,
  result_hash text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(space_id, request_id)
);
CREATE INDEX page_merges_space ON page_merges(space_id, created_at DESC);
