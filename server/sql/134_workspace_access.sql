-- Keep membership grants tied to the lifetime of the membership.
ALTER TABLE memberships ADD COLUMN IF NOT EXISTS custom_roles uuid[] NOT NULL DEFAULT '{}',
                        ADD COLUMN IF NOT EXISTS overrides jsonb NOT NULL DEFAULT '{}';

CREATE TABLE IF NOT EXISTS workspace_access (
  space_id uuid PRIMARY KEY REFERENCES spaces(id) ON DELETE CASCADE,
  roles jsonb NOT NULL DEFAULT '[]',
  defaults jsonb NOT NULL DEFAULT '{}'
);

-- Recovery codes use the same one-time consumption and revocation as email links.
ALTER TABLE password_resets ADD COLUMN IF NOT EXISTS recovery_code boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX IF NOT EXISTS one_active_recovery_code ON password_resets(user_id)
  WHERE recovery_code AND NOT used;
