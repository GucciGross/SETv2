-- Compare published evidence with the source as it exists now. A missing
-- origin in a legacy report cannot be reconstructed. Keep the same checks
-- as the citation reader, including a changed destination or deleted source.
CREATE INDEX research_published_pages ON research_runs(space_id,report_page_id)
  WHERE audience='workspace' AND report_page_id IS NOT NULL;

CREATE VIEW research_source_changes AS
SELECT r.id AS run_id,r.space_id,r.report_page_id
FROM research_runs r
WHERE r.audience='workspace' AND EXISTS (
  SELECT 1 FROM research_origins o LEFT JOIN sources s ON s.id=o.source_id
  WHERE o.run_id=r.id AND (s.notebook_id IS DISTINCT FROM r.notebook_id
    OR s.status IS DISTINCT FROM 'ready' OR s.uri IS DISTINCT FROM o.uri
    OR s.meta->>'research_run_id' IS DISTINCT FROM r.id::text
    OR sha256(convert_to(s.text_content,'UTF8')) IS DISTINCT FROM o.digest));

-- Retain the page, receipts and approved editions. All current-guidance
-- readers (including memory, issue review and agents) use this same view.
-- An independently approved release still provides its own frozen text.
CREATE OR REPLACE VIEW guidance_pages AS
SELECT p.*, coalesce(r.decision='verified',false) AS verified,
  coalesce(r.decision='superseded',false) OR EXISTS (
    SELECT 1 FROM procedure_retired t
    WHERE t.space_id=p.space_id AND t.kind='page' AND t.target_id=p.id
  ) OR (p.release_id IS NULL AND EXISTS (
    SELECT 1 FROM research_source_changes c
    WHERE c.space_id=p.space_id AND c.report_page_id=p.id
  )) AS superseded
FROM (
  SELECT b.*, md5(jsonb_build_array(title,markdown)::text) AS revision
  FROM (
    SELECT p.space_id,p.id,p.parent_id,p.icon,p.is_daily,p.is_template,
      coalesce(g.title,p.title) AS title, coalesce(g.markdown,p.markdown) AS markdown,
      coalesce(g.approved_at,p.updated_at) AS updated_at, g.release_id,
      g.release_id IS NOT NULL AND CASE WHEN v.revision IS NULL THEN
        p.markdown<>g.markdown OR p.title<>g.title
        ELSE v.revision<>md5(jsonb_build_array(p.title,p.markdown,p.content)::text) END AS working_copy,
      CASE WHEN g.release_id IS NOT NULL AND EXISTS (
        SELECT 1 FROM settings s WHERE s.space_id=p.space_id AND s.data @> '{"surfaces":{"paths":true}}'
      ) THEN '/app/space/'||p.space_id||'/paths?path='||g.path_id||'&edition='||g.edition_id END AS edition_url
    FROM pages p LEFT JOIN procedure_guidance g ON g.space_id=p.space_id AND g.page_id=p.id
    LEFT JOIN procedure_source_versions v ON v.release_id=g.release_id AND v.page_id=p.id
    WHERE p.deleted_at IS NULL
  ) b
) p LEFT JOIN intelligence_decisions r
  ON r.space_id=p.space_id AND r.kind='page' AND r.id=p.id AND r.revision=p.revision;
