-- A correction is scoped to the release that put the material on hold.
-- Keep the original decision and all learner evidence. Rechecking the same
-- revision can never create another replacement quiz or restore another copy.
CREATE TABLE procedure_repairs (
  space_id uuid NOT NULL REFERENCES spaces ON DELETE CASCADE,
  release_id uuid NOT NULL, kind text NOT NULL, target_id uuid NOT NULL,
  digest text NOT NULL, fingerprint text NOT NULL,
  action text NOT NULL CHECK (action IN ('restore','retire','replace')),
  reviewed_by uuid NOT NULL, reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  restored_revision text, replacement_id uuid,
  previous_steps jsonb, historical_editions uuid[] NOT NULL DEFAULT '{}',
  FOREIGN KEY(release_id,kind,target_id)
    REFERENCES procedure_materials(release_id,kind,target_id) ON DELETE CASCADE,
  PRIMARY KEY(release_id,kind,target_id,digest)
);
CREATE INDEX procedure_repair_scope ON procedure_repairs(space_id,kind,target_id);
CREATE TRIGGER frozen_repair BEFORE UPDATE ON procedure_repairs
  FOR EACH ROW EXECUTE FUNCTION reject_procedure_evidence_update();
CREATE TRIGGER repaired_guidance_tick AFTER INSERT OR DELETE ON procedure_repairs
  FOR EACH ROW EXECUTE FUNCTION bump_knowledge_clock();

-- Match content, never a mutable "done" bit. Another edit to a restored
-- document or path puts it back on hold. Ignore roster-only path changes.
CREATE VIEW procedure_restorations AS
SELECT r.release_id,r.kind,r.target_id FROM procedure_repairs r
JOIN pages p ON p.space_id=r.space_id AND p.id=r.target_id
WHERE r.kind='page' AND r.action='restore' AND p.deleted_at IS NULL
  AND r.restored_revision=md5(jsonb_build_array(p.title,p.markdown)::text)
UNION ALL
SELECT r.release_id,r.kind,r.target_id FROM procedure_repairs r
JOIN learning_paths p ON p.space_id=r.space_id AND p.id=r.target_id
WHERE r.kind='path' AND r.action='restore'
  AND r.restored_revision=md5(jsonb_build_array(p.title,p.description,p.items)::text);

CREATE OR REPLACE VIEW procedure_retired AS
  SELECT h.space_id,m.kind,m.target_id,h.release_id
  FROM procedure_heads h JOIN procedure_materials m ON m.release_id=h.release_id
  WHERE NOT m.excluded AND NOT (m.kind='path' AND m.target_id=h.path_id)
    AND NOT EXISTS (SELECT 1 FROM procedure_restorations x
      WHERE (x.release_id,x.kind,x.target_id)=(m.release_id,m.kind,m.target_id))
  UNION ALL
  -- A new quiz has its own attempts. Never reopen the original quiz or
  -- permanently retired rule just because a later release no longer lists it.
  SELECT r.space_id,r.kind,r.target_id,r.release_id FROM procedure_repairs r
  WHERE r.kind IN ('quiz','rule') AND r.action IN ('replace','retire')
  UNION ALL
  SELECT r.space_id,'edition',unnest(r.historical_editions),r.release_id
  FROM procedure_repairs r WHERE r.kind='path';

-- Closed reviews stop appearing as open work. A new version of an already
-- published game is handled by the existing Studio review and publish flow.
CREATE VIEW procedure_repair_queue AS
  SELECT h.space_id,h.release_id,h.path_id,m.kind,m.target_id,m.revision,m.reason
  FROM procedure_heads h JOIN procedure_materials m ON m.release_id=h.release_id
  WHERE NOT m.excluded AND NOT (m.kind='path' AND m.target_id=h.path_id)
    AND NOT EXISTS (SELECT 1 FROM procedure_repairs r
      WHERE (r.release_id,r.kind,r.target_id)=(m.release_id,m.kind,m.target_id)
        AND r.action IN ('retire','replace'))
    AND NOT EXISTS (SELECT 1 FROM procedure_restorations x
      WHERE (x.release_id,x.kind,x.target_id)=(m.release_id,m.kind,m.target_id))
    AND NOT EXISTS (SELECT 1 FROM h5p_activities a WHERE m.kind='activity'
      AND a.id=m.target_id AND a.space_id=h.space_id AND a.published_revision IS NOT NULL
      AND a.published_revision::text<>split_part(m.revision,':',1));
