-- Keep the request identity after path deletion so a late retry cannot recreate it.
CREATE TABLE IF NOT EXISTS training_imports (
  space_id uuid NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  created_by uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  request_id uuid NOT NULL,
  body_hash text NOT NULL,
  path_id uuid REFERENCES learning_paths(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (space_id, created_by, request_id)
);
CREATE INDEX IF NOT EXISTS training_imports_path_idx ON training_imports(path_id);
