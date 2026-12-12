-- A completed step with a recall prompt is due immediately. Only a learner's
-- first rating writes a schedule. Leave historical completions untouched.
ALTER TABLE path_progress
  ADD COLUMN IF NOT EXISTS practice_due_at timestamptz,
  ADD COLUMN IF NOT EXISTS practice_minutes integer CHECK (practice_minutes BETWEEN 1 AND 129600),
  ADD COLUMN IF NOT EXISTS practice_last_version text,
  ADD COLUMN IF NOT EXISTS practice_last_rating text CHECK (practice_last_rating IN ('again', 'good', 'easy'));
