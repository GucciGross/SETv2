-- One revocable credential per external collection. The original key and
-- provider credentials never go into the database.
CREATE TABLE memory_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  space_id uuid NOT NULL,
  user_id uuid NOT NULL,
  session_version integer NOT NULL,
  provider text NOT NULL,
  name text NOT NULL,
  key_hash text NOT NULL UNIQUE,
  source_hash text,
  checked_at timestamptz,
  issues jsonb NOT NULL DEFAULT '[]',
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (user_id, space_id) REFERENCES memberships(user_id, space_id) ON DELETE CASCADE
);
CREATE INDEX memory_links_space ON memory_links(space_id);

-- Retain the binding after page deletion. A missing page must never cause
-- an automatic re-import, nor should disconnecting remove a workspace page.
CREATE TABLE memory_link_pages (
  link_id uuid NOT NULL REFERENCES memory_links(id) ON DELETE CASCADE,
  source_key text NOT NULL,
  page_id uuid NOT NULL,
  base_hash text NOT NULL,
  PRIMARY KEY (link_id, source_key)
);
