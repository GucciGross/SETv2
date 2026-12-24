-- Keep initial attribution through later edits, detachments and removal of a source.
-- No excerpt or learner data is copied to this field.
ALTER TABLE h5p_activities ADD COLUMN card_source jsonb;
