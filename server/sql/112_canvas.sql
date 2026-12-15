-- Older canvases only have optional per-browser coordinates. Absence of a
-- workspace board means version zero, preserving the graph as the first view.
CREATE TABLE workspace_canvases (
  space_id uuid PRIMARY KEY REFERENCES spaces(id) ON DELETE CASCADE,
  version integer NOT NULL CHECK (version > 0),
  board jsonb NOT NULL CHECK (jsonb_typeof(board) = 'object'),
  updated_by uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
