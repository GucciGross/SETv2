-- A rich source can change without changing its Markdown (e.g. underline).
-- Conversely, expanding an approved block reference changes the published
-- wording but is not an outstanding draft. Compare the actual source saved
-- at approval. A reissue copies the original comparison value.
CREATE TABLE procedure_source_versions (
  release_id uuid NOT NULL REFERENCES procedure_releases(id) ON DELETE CASCADE,
  page_id uuid NOT NULL REFERENCES pages(id) DEFERRABLE INITIALLY DEFERRED,
  revision text NOT NULL,
  PRIMARY KEY (release_id,page_id)
);
CREATE TRIGGER frozen_procedure_source BEFORE UPDATE ON procedure_source_versions
  FOR EACH ROW EXECUTE FUNCTION reject_procedure_evidence_update();

CREATE OR REPLACE VIEW guidance_pages AS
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
