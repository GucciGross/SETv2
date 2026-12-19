-- The path fingerprint covers its steps, but lesson bodies live in pages.
-- If a reviewed lesson goes back on hold, pause the path in all consumers
-- (including training rules and retrieval) until its correction is reviewed.
CREATE VIEW procedure_restored_pages AS
SELECT r.release_id,r.kind,r.target_id FROM procedure_repairs r
JOIN pages p ON p.space_id=r.space_id AND p.id=r.target_id
WHERE r.kind='page' AND r.action='restore' AND p.deleted_at IS NULL
  AND r.restored_revision=md5(jsonb_build_array(p.title,p.markdown)::text);

CREATE OR REPLACE VIEW procedure_restorations AS
SELECT release_id,kind,target_id FROM procedure_restored_pages
UNION ALL
SELECT r.release_id,r.kind,r.target_id FROM procedure_repairs r
JOIN learning_paths p ON p.space_id=r.space_id AND p.id=r.target_id
WHERE r.kind='path' AND r.action='restore'
  AND r.restored_revision=md5(jsonb_build_array(p.title,p.description,p.items)::text)
  AND NOT EXISTS (
    SELECT 1 FROM procedure_heads h JOIN procedure_materials m ON m.release_id=h.release_id
    WHERE h.space_id=r.space_id AND m.kind='page' AND NOT m.excluded
      AND EXISTS (SELECT 1 FROM jsonb_array_elements(p.items) step
                  WHERE lower(step->>'pageId')=m.target_id::text)
      AND NOT EXISTS (SELECT 1 FROM procedure_restored_pages a
                      WHERE a.release_id=m.release_id AND a.target_id=m.target_id)
  );
