-- The link to a private origin belongs only to its author. The new team
-- page contains just the title and passage the member chose to disclose.
CREATE TABLE private_note_excerpts (
  space_id uuid NOT NULL,
  link_id uuid NOT NULL,
  author uuid NOT NULL,
  note_id uuid NOT NULL,
  note_revision uuid NOT NULL REFERENCES knowledge_revisions(id) ON DELETE CASCADE,
  page_id uuid PRIMARY KEY REFERENCES pages(id) ON DELETE CASCADE,
  page_revision uuid NOT NULL REFERENCES knowledge_revisions(id) ON DELETE CASCADE,
  start_offset integer NOT NULL CHECK (start_offset>=0),
  characters integer NOT NULL CHECK (characters BETWEEN 1 AND 1600),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (link_id,space_id) REFERENCES memory_links(id,space_id) ON DELETE CASCADE,
  UNIQUE (link_id,note_id,note_revision,start_offset,characters)
);
