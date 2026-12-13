-- One training game per request. A late retry must never recreate a deleted game.
CREATE TABLE training_activities (
  space_id uuid NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  created_by uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  request_id uuid NOT NULL,
  body_hash text NOT NULL,
  activity_id uuid REFERENCES h5p_activities(id) ON DELETE SET NULL,
  format text,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (space_id, created_by, request_id)
);
CREATE INDEX training_activities_activity ON training_activities(activity_id);
