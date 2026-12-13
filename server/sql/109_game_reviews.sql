-- Optional first-draft provenance for editor review. Never store model prompts,
-- raw lesson text or learner data here. Old receipts have no review.
ALTER TABLE training_activities
  ADD COLUMN review jsonb,
  ADD COLUMN source_path_id uuid REFERENCES learning_paths(id) ON DELETE SET NULL,
  ADD COLUMN source_hash text;
