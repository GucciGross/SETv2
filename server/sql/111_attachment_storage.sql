-- Existing file rows keep their original filesystem paths and visibility.
ALTER TABLE files
  ADD COLUMN object_store text,
  ADD COLUMN sha256 text,
  ADD COLUMN pending_until timestamptz,
  ADD COLUMN upload_user uuid,
  ADD CONSTRAINT file_digest CHECK (sha256 IS NULL OR sha256 ~ '^[a-f0-9]{64}$'),
  ADD CONSTRAINT file_object_metadata CHECK (object_store IS NULL OR
    (object_store ~ '^[a-f0-9]{64}$' AND sha256 IS NOT NULL AND size_bytes >= 0));
CREATE INDEX files_space_created ON files(space_id, created_at DESC);
CREATE INDEX files_pending ON files(pending_until) WHERE pending_until IS NOT NULL;

-- Persist the destination even before the first successful upload. Removing a
-- workspace override must never reroute subsequent writes to a different store.
CREATE TABLE attachment_stores (
  space_id uuid PRIMARY KEY REFERENCES spaces(id) ON DELETE CASCADE,
  destination text NOT NULL CHECK (destination ~ '^[a-f0-9]{64}$')
);
