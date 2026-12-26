-- One explicitly paused, ungraded round per workspace membership.
-- Keep only source references and remaining positions. A cleared slot
-- retains its revision so a delayed save cannot restore an old round.
CREATE TABLE saved_practice_rounds (
  space_id uuid NOT NULL,
  user_id uuid NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  receipt text NOT NULL,
  origin jsonb,
  round_key text,
  remaining integer[] NOT NULL DEFAULT '{}',
  PRIMARY KEY(space_id,user_id),
  FOREIGN KEY(user_id,space_id) REFERENCES workspace_members(user_id,space_id) ON DELETE CASCADE,
  CHECK ((origin IS NULL AND round_key IS NULL AND cardinality(remaining) = 0) OR
         (origin IS NOT NULL AND round_key IS NOT NULL AND cardinality(remaining) BETWEEN 1 AND 5))
);
