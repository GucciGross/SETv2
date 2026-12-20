-- Only materials an owner explicitly included in an approval appear on
-- that release. Keep unrelated decks and personal attempts separate.
CREATE TABLE procedure_study_decks (
  release_id uuid NOT NULL REFERENCES procedure_releases(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('studyguide','audio','flashcards','quiz')),
  deck_id uuid NOT NULL UNIQUE REFERENCES decks(id) ON DELETE CASCADE,
  PRIMARY KEY (release_id,kind)
);
CREATE TRIGGER frozen_procedure_study BEFORE UPDATE ON procedure_study_decks
  FOR EACH ROW EXECUTE FUNCTION reject_procedure_evidence_update();
