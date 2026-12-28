-- Tags belong to shared, workspace-scoped resources. A tag is never a grant.
ALTER TABLE pages ADD COLUMN tags text[] NOT NULL DEFAULT '{}';
ALTER TABLE sources ADD COLUMN tags text[] NOT NULL DEFAULT '{}';
CREATE INDEX pages_tags ON pages USING gin (tags) WHERE deleted_at IS NULL;
CREATE INDEX sources_tags ON sources USING gin (tags);

-- Reserve a delivery and its destinations in one transaction. A deleted source
-- or page leaves a receipt, so an old delivery cannot recreate removed work.
CREATE TABLE voice_memos (
  notebook_id uuid NOT NULL REFERENCES notebooks ON DELETE CASCADE,
  request_id uuid NOT NULL,
  delivery_key text NOT NULL,
  fingerprint text NOT NULL,
  source_id uuid UNIQUE REFERENCES sources ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED,
  page_id uuid UNIQUE REFERENCES pages ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED,
  PRIMARY KEY (notebook_id, request_id),
  UNIQUE (notebook_id, delivery_key)
);
