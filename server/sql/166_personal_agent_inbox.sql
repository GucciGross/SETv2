-- A personal assignment has exactly one sender. Reading or saving it must not
-- change the version an agent is working on or the order of the inbox.
CREATE TABLE agent_work_marks (
  work_id uuid PRIMARY KEY REFERENCES agent_work(id) ON DELETE CASCADE,
  seen_version integer NOT NULL DEFAULT 0 CHECK (seen_version >= 0),
  saved boolean NOT NULL DEFAULT false
);

-- Don't turn every old reply into a new notification on upgrade.
INSERT INTO agent_work_marks (work_id, seen_version)
SELECT id, version FROM agent_work WHERE kind='handoff' AND creator IS NULL AND recipient=sponsor
  AND (state IN ('completed','declined') OR (state='pending' AND background_run));
