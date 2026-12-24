-- Procedure follow-up is independent of a member's single training department.
CREATE TABLE procedure_groups (
  space_id uuid NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  name text NOT NULL CHECK(length(trim(name)) BETWEEN 1 AND 80),
  revision uuid NOT NULL DEFAULT gen_random_uuid(),
  PRIMARY KEY (space_id,id)
);
CREATE UNIQUE INDEX procedure_group_names ON procedure_groups(space_id,lower(name));

CREATE TABLE procedure_group_members (
  space_id uuid NOT NULL,
  group_id uuid NOT NULL,
  user_id uuid NOT NULL,
  membership_version uuid NOT NULL,
  learner boolean NOT NULL,
  report boolean NOT NULL,
  assign boolean NOT NULL,
  PRIMARY KEY (space_id,group_id,user_id),
  FOREIGN KEY (space_id,group_id) REFERENCES procedure_groups(space_id,id) ON DELETE CASCADE,
  FOREIGN KEY (space_id,user_id) REFERENCES workspace_members(space_id,user_id) ON DELETE CASCADE,
  CHECK (learner OR report OR assign)
);
CREATE INDEX procedure_group_access ON procedure_group_members(space_id,user_id) WHERE report OR assign;
