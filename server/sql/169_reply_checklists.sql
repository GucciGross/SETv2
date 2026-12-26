-- A checklist marks steps in an immutable personal reply. Keep the text in
-- the original event. Private progress never changes a page or training record.
CREATE TABLE agent_reply_checklists (
  work_id uuid PRIMARY KEY REFERENCES agent_work ON DELETE CASCADE,
  space_id uuid NOT NULL,
  user_id uuid NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  revision integer NOT NULL DEFAULT 1 CHECK (revision > 0),
  listed boolean NOT NULL DEFAULT true,
  total integer NOT NULL CHECK (total BETWEEN 2 AND 20),
  checked integer[] NOT NULL DEFAULT '{}' CHECK (cardinality(checked) <= total),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(user_id,space_id) REFERENCES workspace_members(user_id,space_id) ON DELETE CASCADE
);
CREATE INDEX member_reply_checklists ON agent_reply_checklists(space_id,user_id,updated_at DESC,work_id)
  WHERE listed;
