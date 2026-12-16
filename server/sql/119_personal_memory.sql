-- Keep private bodies out of pages, its full-text index, links, exports and
-- activity streams. Earlier ZIP imports and shared pages stay as they were.
ALTER TABLE memory_links
  ADD COLUMN mode text NOT NULL DEFAULT 'legacy' CHECK (mode IN ('legacy','browser','windows','notion')),
  ADD COLUMN managed boolean NOT NULL DEFAULT false,
  ADD COLUMN agents boolean NOT NULL DEFAULT false,
  ADD COLUMN audience text NOT NULL DEFAULT 'owners' CHECK (audience IN ('owners','editors','members')),
  ADD COLUMN secret text,
  ADD COLUMN next_check timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN failed boolean NOT NULL DEFAULT false,
  ADD UNIQUE (id,space_id);

ALTER TABLE memory_link_pages
  ADD COLUMN title text,
  ADD COLUMN markdown text,
  ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN revision text;
CREATE UNIQUE INDEX memory_note_ids ON memory_link_pages(page_id) WHERE markdown IS NOT NULL;
CREATE INDEX memory_due ON memory_links(next_check) WHERE mode='notion';

CREATE TABLE memory_grants (
  link_id uuid NOT NULL,
  space_id uuid NOT NULL,
  user_id uuid NOT NULL,
  permission text NOT NULL CHECK (permission IN ('none','read','edit')),
  PRIMARY KEY (link_id,user_id),
  FOREIGN KEY (link_id,space_id) REFERENCES memory_links(id,space_id) ON DELETE CASCADE,
  FOREIGN KEY (user_id,space_id) REFERENCES memberships(user_id,space_id) ON DELETE CASCADE
);

-- The same capability check gates listing, reading, changing a body and
-- recalling it through MCP. Only an explicit delegation enables owner routing.
CREATE FUNCTION memory_access(workspace uuid, actor uuid)
RETURNS TABLE (link_id uuid, editable boolean)
LANGUAGE sql STABLE AS $$
  SELECT l.id, m.role IN ('editor','owner') AND
    (l.user_id=actor OR (l.managed AND coalesce(g.permission='edit', false)))
  FROM memory_links l
  JOIN memberships m ON m.space_id=l.space_id AND m.user_id=actor
  LEFT JOIN memory_grants g ON g.link_id=l.id AND g.user_id=actor
  WHERE l.space_id=workspace AND l.mode <> 'legacy' AND (
    l.user_id=actor OR (l.managed AND (
      m.role='owner' OR coalesce(g.permission IN ('read','edit'),
        l.audience='members' OR (l.audience='editors' AND m.role='editor'))
    ))
  )
$$;
