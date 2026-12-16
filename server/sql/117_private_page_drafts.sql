-- The author owns these working copies. They are never rows in pages,
-- notebooks, search indexes or the workspace export.
CREATE TABLE page_drafts (
  space_id uuid NOT NULL,
  author_id uuid NOT NULL,
  id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  content jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- Keep the publication receipt even if the copy is later deleted. A lost
  -- response or stale browser must never create a second page for this draft.
  published_page_id uuid,
  PRIMARY KEY (space_id, author_id, id),
  FOREIGN KEY (author_id, space_id) REFERENCES memberships(user_id, space_id) ON DELETE CASCADE
);
CREATE INDEX page_drafts_by_author ON page_drafts (space_id, author_id, updated_at DESC)
  WHERE content IS NOT NULL;
