CREATE TABLE media_index (
 file_id uuid PRIMARY KEY REFERENCES files(id) ON DELETE CASCADE,
 space_id uuid NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
 sha256 text NOT NULL, segments jsonb NOT NULL, indexed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX media_index_space ON media_index(space_id);
