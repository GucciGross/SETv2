-- Studio copies can be placed elsewhere. Retain the original activity as
-- their source so procedure approval can find the entire family in one join.
-- Existing copies have no recorded source and cannot be inferred by title.
ALTER TABLE h5p_activities ADD COLUMN source_activity_id uuid REFERENCES h5p_activities(id) ON DELETE SET NULL;
CREATE INDEX h5p_activity_source ON h5p_activities(source_activity_id) WHERE source_activity_id IS NOT NULL;
