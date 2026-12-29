-- Each row describes one uninterrupted link on the shared canvas. Only a
-- new link, a removal or an explicit review changes its version range.
-- Older boards keep their contents without invented approval history.
CREATE TABLE canvas_sources (
  space_id uuid NOT NULL,
  object_id uuid NOT NULL,
  slot text NOT NULL CHECK(slot IN ('card','frame','link')),
  kind text NOT NULL CHECK(kind IN ('page','activity','issue')),
  source_id uuid NOT NULL,
  revision text NOT NULL,
  release_id uuid,
  version int NOT NULL,
  until_version int,
  PRIMARY KEY(space_id,object_id,slot,version),
  FOREIGN KEY(space_id,version) REFERENCES canvas_versions ON DELETE CASCADE,
  FOREIGN KEY(space_id,until_version) REFERENCES canvas_versions ON DELETE CASCADE,
  CHECK(until_version IS NULL OR until_version>version),
  CHECK(release_id IS NULL OR kind='page')
);
CREATE UNIQUE INDEX canvas_current_link ON canvas_sources(space_id,object_id,slot) WHERE until_version IS NULL;
CREATE INDEX canvas_source_uses ON canvas_sources(space_id,kind,source_id) WHERE until_version IS NULL;
