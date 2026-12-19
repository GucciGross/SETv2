-- Forms are private to this activation. A general deck would expose a delayed
-- test before its window and allow independent attempts under the same ID.
CREATE TABLE procedure_decision_forms (
  release_id uuid PRIMARY KEY REFERENCES procedure_releases(id) ON DELETE CASCADE,
  digest text NOT NULL CHECK (digest ~ '^[a-f0-9]{64}$'),
  forms jsonb NOT NULL CHECK (jsonb_array_length(forms->'immediate') BETWEEN 1 AND 8
                         AND jsonb_array_length(forms->'delayed') BETWEEN 1 AND 8)
);
CREATE TABLE procedure_enrollments (
  release_id uuid REFERENCES procedure_releases(id) ON DELETE CASCADE,
  user_id uuid REFERENCES users(id) ON DELETE CASCADE,
  assigned_at timestamptz NOT NULL,
  PRIMARY KEY (release_id, user_id)
);
CREATE INDEX procedure_enrollments_learner ON procedure_enrollments(user_id, assigned_at DESC);

-- One committed response per purpose. The release pins the edition and form,
-- even when a rollback reuses an older edition and its original receipt.
CREATE TABLE procedure_responses (
  release_id uuid NOT NULL,
  user_id uuid NOT NULL,
  stage text NOT NULL CHECK (stage IN ('ack','immediate','practice','delayed')),
  answers integer[] NOT NULL,
  correct integer NOT NULL CHECK (correct BETWEEN 0 AND cardinality(answers)),
  submitted_at timestamptz NOT NULL,
  CHECK (CASE WHEN stage='ack' THEN cardinality(answers)=0 ELSE cardinality(answers) BETWEEN 1 AND 8 END),
  PRIMARY KEY (release_id, user_id, stage),
  FOREIGN KEY (release_id, user_id) REFERENCES procedure_enrollments ON DELETE CASCADE
);

CREATE FUNCTION reject_procedure_evidence_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Procedure evidence belongs to one release and cannot be edited';
END;
$$;
CREATE TRIGGER frozen_procedure_forms BEFORE UPDATE ON procedure_decision_forms
  FOR EACH ROW EXECUTE FUNCTION reject_procedure_evidence_update();
CREATE TRIGGER frozen_procedure_enrollment BEFORE UPDATE ON procedure_enrollments
  FOR EACH ROW EXECUTE FUNCTION reject_procedure_evidence_update();
CREATE TRIGGER frozen_procedure_response BEFORE UPDATE ON procedure_responses
  FOR EACH ROW EXECUTE FUNCTION reject_procedure_evidence_update();
