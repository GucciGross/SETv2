-- Existing foreign keys and delete triggers stay on the physical roster.
-- Normal queries (including file, notification and agent checks) only see
-- active members. Management explicitly opts into the full roster.
ALTER TABLE memberships RENAME TO workspace_members;
ALTER TABLE workspace_members
  ADD COLUMN suspended_at timestamptz,
  ADD COLUMN membership_version uuid NOT NULL DEFAULT gen_random_uuid(),
  ADD CHECK (role <> 'owner' OR suspended_at IS NULL);

CREATE VIEW memberships AS
SELECT m.*,
  COALESCE((
    SELECT a.defaults || COALESCE((
      SELECT jsonb_object_agg(rule.key, rule.value ORDER BY r.priority DESC)
      FROM jsonb_array_elements(a.roles) WITH ORDINALITY AS r(item, priority)
      CROSS JOIN LATERAL jsonb_each(r.item->'rules') rule
      WHERE (r.item->>'id')::uuid = ANY(m.custom_roles)
    ), '{}'::jsonb)
    FROM workspace_access a WHERE a.space_id=m.space_id
  ), '{}'::jsonb) || m.overrides AS access_rules
FROM workspace_members m WHERE m.suspended_at IS NULL
WITH LOCAL CHECK OPTION;

-- Existing accounts are re-added directly by an inviter. Old signed join
-- links must never restore a removed member or their previous role.
CREATE TABLE membership_removals (
  space_id uuid REFERENCES spaces(id) ON DELETE CASCADE,
  user_id uuid REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY(space_id,user_id)
);
