-- The release holds every deck derived from the superseded page, including
-- decks already in a learner's review schedule. Preserve the original data.
ALTER TABLE procedure_materials DROP CONSTRAINT procedure_materials_kind_check;
ALTER TABLE procedure_materials ADD CONSTRAINT procedure_materials_kind_check
  CHECK (kind IN ('page','path','activity','rule','quiz','flashcards','studyguide','audio'));

-- Catch up current releases on upgrade. Only add missing dependencies with
-- known provenance. Never relabel a later replacement or an unrelated notebook.
WITH sources AS (
  SELECT release_id,space_id,page_id,approved_at FROM procedure_guidance
  UNION
  SELECT g.release_id,g.space_id,m.target_id,g.approved_at FROM procedure_guidance g
  JOIN procedure_materials m USING(release_id) WHERE m.kind='page' AND NOT m.excluded
)
INSERT INTO procedure_materials(release_id,kind,target_id,revision,reason,excluded)
SELECT s.release_id,d.kind,d.id,md5(jsonb_build_array(d.title,d.items,d.settings)::text),
  'Created from an earlier version of this lesson',false
FROM sources s JOIN decks d ON d.space_id=s.space_id AND d.page_id=s.page_id
WHERE d.kind IN ('flashcards','studyguide','audio') AND d.created_at<=s.approved_at
ON CONFLICT DO NOTHING;

-- A game may be a conversion of a deck, with no placement on the lesson.
-- Revoke its player grants as well as the original publication.
WITH held AS (
  INSERT INTO procedure_materials(release_id,kind,target_id,revision,reason,excluded)
  SELECT g.release_id,'activity',a.id,a.draft_revision::text||':upgrade',
    'Built from earlier study material',false
  FROM procedure_guidance g JOIN procedure_materials m USING(release_id)
  JOIN h5p_activities a ON a.space_id=g.space_id AND a.source_deck_id=m.target_id
  WHERE m.kind IN ('flashcards','studyguide','audio') AND NOT m.excluded
    AND a.created_at<=g.approved_at
  ON CONFLICT DO NOTHING RETURNING target_id
)
UPDATE h5p_activities SET published_revision=NULL,access_epoch=access_epoch+1,updated_at=now()
WHERE id IN (SELECT target_id FROM held);

-- A retired deck is immutable history even when its page is corrected,
-- excluded on a subsequent review, or rolled back. Replacements have new IDs.
-- Keep the existing view name so all its dependents see the same decision.
CREATE OR REPLACE VIEW procedure_retired AS
  SELECT h.space_id,m.kind,m.target_id,h.release_id
  FROM procedure_heads h JOIN procedure_materials m ON m.release_id=h.release_id
  WHERE NOT m.excluded AND m.kind NOT IN ('quiz','flashcards','studyguide','audio')
    AND NOT (m.kind='path' AND m.target_id=h.path_id)
    AND NOT EXISTS (SELECT 1 FROM procedure_restorations x
      WHERE (x.release_id,x.kind,x.target_id)=(m.release_id,m.kind,m.target_id))
  UNION ALL
  SELECT r.space_id,m.kind,m.target_id,m.release_id
  FROM procedure_materials m JOIN procedure_releases r ON r.id=m.release_id
  WHERE NOT m.excluded AND m.kind IN ('quiz','flashcards','studyguide','audio')
  UNION ALL
  SELECT r.space_id,r.kind,r.target_id,r.release_id FROM procedure_repairs r
  WHERE r.kind='rule' AND r.action='retire'
  UNION ALL
  SELECT r.space_id,'edition',unnest(r.historical_editions),r.release_id
  FROM procedure_repairs r WHERE r.kind='path';
