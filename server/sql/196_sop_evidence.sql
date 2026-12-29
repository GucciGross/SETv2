-- Keep the suggestion separate from the personal review, the approved
-- wording and the learner's responses. Never copy a passage into an audit
-- row. Removal of an observation must still clear its historical wording.
ALTER TABLE sop_suggestions
  ADD COLUMN observation_id uuid,
  ADD COLUMN observation_version integer,
  ADD COLUMN accepted_release_id uuid UNIQUE REFERENCES procedure_releases(id) ON DELETE SET NULL,
  ADD CONSTRAINT complete_observation_pin CHECK (
    (observation_id IS NULL) = (observation_version IS NULL) AND
    (source_id IS NULL OR observation_id IS NULL)
  ),
  ADD FOREIGN KEY (space_id,observation_id,observation_version)
    REFERENCES observation_versions(space_id,observation_id,version) ON DELETE CASCADE;
CREATE INDEX suggestion_evidence ON sop_suggestions(space_id,observation_id)
  WHERE observation_id IS NOT NULL;

-- A rejected proposal drops its draft and answer keys. Retain the pointer
-- so the submitter can distinguish rejection from an unanswered request.
ALTER TABLE procedure_proposals ADD COLUMN suggestion_id uuid REFERENCES sop_suggestions ON DELETE SET NULL;
CREATE INDEX suggestion_reviews ON procedure_proposals(space_id,suggestion_id,submitted_at DESC)
  WHERE suggestion_id IS NOT NULL;

-- Only a release is a shared procedure event. Suggestions and review
-- drafts must never appear on the public side of the change feed.
ALTER TABLE connector_events DROP CONSTRAINT connector_events_kind_check;
ALTER TABLE connector_events ADD CONSTRAINT connector_events_kind_check
  CHECK(kind IN ('page','file','memory','collection','issue','canvas','observation','procedure'));
