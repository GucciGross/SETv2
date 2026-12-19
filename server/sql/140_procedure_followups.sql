-- Opt in per approval. Existing releases stay manual, including on upgrade.
CREATE TABLE procedure_onboarding (
  release_id uuid PRIMARY KEY REFERENCES procedure_releases(id) ON DELETE CASCADE
);
CREATE TRIGGER frozen_procedure_onboarding BEFORE UPDATE ON procedure_onboarding
  FOR EACH ROW EXECUTE FUNCTION reject_procedure_evidence_update();

-- A scheduler tick and a learner opening My Tasks may race. Reading a reminder
-- must not re-arm it. A replacement release gets its own schedule.
CREATE UNIQUE INDEX procedure_reminder_once
  ON notifications(user_id, (payload->>'releaseId'), (payload->>'procedureStage'))
  WHERE payload ? 'procedureStage';

-- Procedure events stay inside SET, even on installations with a registered
-- mobile device. Preserve delivery for other events.
CREATE OR REPLACE FUNCTION queue_mobile_notice() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.payload ? 'releaseId' OR NEW.type='procedure_review' THEN RETURN NEW; END IF;
  INSERT INTO mobile_delivery(notice,token) SELECT NEW.id,token FROM mobile_devices WHERE user_id=NEW.user_id;
  RETURN NEW;
END $$;
