-- Separate from the general settings patch API. A model becomes active only
-- after a successful local inference test. No prompts or responses live here.
CREATE TABLE local_game_builders (
  space_id uuid PRIMARY KEY REFERENCES spaces(id) ON DELETE CASCADE,
  active_model text,
  active_host text,
  job_id uuid,
  job_model text,
  job_status text CHECK (job_status IN ('downloading','testing','failed')),
  job_percent smallint CHECK (job_percent BETWEEN 0 AND 100),
  job_error text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Keep the original attribution on replay, even after the owner switches models.
ALTER TABLE training_activities ADD COLUMN builder_model text,
  ADD COLUMN builder_assisted boolean;
