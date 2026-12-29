-- A still image keeps the source the author selected. The image belongs to
-- the regular workspace file store and never changes with the drawing.
CREATE TABLE canvas_illustrations (
  file_id uuid PRIMARY KEY REFERENCES files(id) ON DELETE CASCADE,
  space_id uuid NOT NULL,
  version int NOT NULL,
  frame_id uuid,
  FOREIGN KEY (space_id,version) REFERENCES canvas_versions ON DELETE CASCADE
);
CREATE INDEX canvas_illustrations_origin ON canvas_illustrations(space_id,version,frame_id);
