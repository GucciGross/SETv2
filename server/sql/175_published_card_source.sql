-- Keep the source checked at publication separate from immutable creation
-- attribution. Older, unchecked and withdrawn publications have no baseline.
ALTER TABLE h5p_activities ADD COLUMN published_source_revision text
  CHECK (published_source_revision ~ '^[0-9a-f]{64}$');
