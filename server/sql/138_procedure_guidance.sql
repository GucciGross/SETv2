-- The review route checks the reviewer's grant at decision time. A later
-- promotion, role change or suspension must not reinterpret that decision.
CREATE VIEW intelligence_decisions AS
SELECT DISTINCT ON (space_id,kind,id,revision) space_id,kind,id,revision,decision
FROM intelligence_reviews
WHERE authority AND decision IN ('verified','superseded')
ORDER BY space_id,kind,id,revision,reviewed_at DESC,(decision='superseded') DESC,reviewer;

CREATE TRIGGER procedure_guidance_tick AFTER INSERT OR UPDATE OR DELETE ON procedure_heads
  FOR EACH ROW EXECUTE FUNCTION bump_knowledge_clock();

-- Read from shared pages only. A release pins text, never workspace access.
-- Use the same title/body fingerprint as migration 129 for review and vectors.
CREATE VIEW guidance_pages AS
SELECT p.*, coalesce(r.decision='verified',false) AS verified,
  coalesce(r.decision='superseded',false) OR EXISTS (
    SELECT 1 FROM procedure_retired t
    WHERE t.space_id=p.space_id AND t.kind='page' AND t.target_id=p.id
  ) AS superseded
FROM (
  SELECT b.*, md5(jsonb_build_array(title,markdown)::text) AS revision
  FROM (
    SELECT p.space_id,p.id,p.parent_id,p.icon,p.is_daily,p.is_template,
      coalesce(g.title,p.title) AS title, coalesce(g.markdown,p.markdown) AS markdown,
      coalesce(g.approved_at,p.updated_at) AS updated_at, g.release_id,
      g.release_id IS NOT NULL AND (p.markdown<>g.markdown OR p.title<>g.title) AS working_copy,
      CASE WHEN g.release_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM settings s WHERE s.space_id=p.space_id AND s.data @> '{"surfaces":{"paths":true}}'
      ) THEN '/app/space/'||p.space_id||'/paths?path='||g.path_id||'&edition='||g.edition_id END AS edition_url
    FROM pages p LEFT JOIN procedure_guidance g ON g.space_id=p.space_id AND g.page_id=p.id
    WHERE p.deleted_at IS NULL
  ) b
) p LEFT JOIN intelligence_decisions r
  ON r.space_id=p.space_id AND r.kind='page' AND r.id=p.id AND r.revision=p.revision;

-- Keep the other shared source projections intact. Collection and linked
-- notes still enter only at query time under their existing grants.
ALTER VIEW intelligence_documents RENAME TO intelligence_live_documents;
CREATE VIEW intelligence_documents AS
SELECT d.*, NULL::uuid AS release_id, NULL::text AS edition_url,
  coalesce(r.decision='verified',false) AS verified,
  coalesce(r.decision='superseded',false) OR (d.kind='training' AND EXISTS (
    SELECT 1 FROM procedure_retired t
    WHERE t.space_id=d.space_id AND t.kind='path' AND t.target_id=d.id
  )) AS superseded
FROM intelligence_live_documents d LEFT JOIN intelligence_decisions r
  ON (r.space_id,r.kind,r.id,r.revision)=(d.space_id,d.kind,d.id,d.revision)
WHERE d.kind <> 'page'
UNION ALL
SELECT space_id,'page',id,id,title,markdown,updated_at,
  CASE WHEN release_id IS NOT NULL THEN 'Approved procedure' ELSE '' END,
  revision,release_id,edition_url,verified,superseded
FROM guidance_pages WHERE NOT is_template;
