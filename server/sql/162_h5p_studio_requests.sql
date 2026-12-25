-- Claim the request and save the draft in one transaction. Keep the key
-- after deletion so a late retry cannot bring back an old activity.
CREATE TABLE h5p_studio_requests (
  space_id uuid NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  created_by uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  request_id uuid NOT NULL,
  body_hash text NOT NULL,
  activity_id uuid REFERENCES h5p_activities(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (space_id, created_by, request_id)
);
CREATE INDEX h5p_studio_requests_activity ON h5p_studio_requests(activity_id);
