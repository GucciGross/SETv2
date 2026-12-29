import type { PoolClient } from 'pg';

export async function procedureUses(
  db: Pick<PoolClient, 'query'>,
  space: string,
  source: { page: string } | { observation: string },
) {
  const { rows } = await db.query(
    `SELECT r.id AS "releaseId", r.edition_id AS "editionId", r.path_id AS "pathId", r.title, e.number,
        o.id AS "observationId", x.observation_version AS "observationVersion", h.release_id IS NOT NULL AS current,
        (o.version<>x.observation_version OR g.revision IS DISTINCT FROM v.data->>'revision'
          OR g.release_id IS DISTINCT FROM (v.data->>'releaseId')::uuid
          OR coalesce((v.data->>'expiresAt')::timestamptz<=now(),false)) AS changed
      FROM observations o JOIN sop_suggestions x ON x.space_id=o.space_id AND x.observation_id=o.id
      JOIN procedure_releases r ON r.id=x.accepted_release_id AND r.space_id=o.space_id
      JOIN path_editions e ON e.path_id=r.path_id AND e.id=r.edition_id
      JOIN settings s ON s.space_id=o.space_id AND s.data @> '{"surfaces":{"paths":true}}'
      JOIN observation_versions v ON v.space_id=o.space_id AND v.observation_id=o.id AND v.version=x.observation_version
      LEFT JOIN procedure_heads h ON h.space_id=r.space_id AND h.release_id=r.id
      LEFT JOIN guidance_pages g ON g.space_id=o.space_id AND g.id=o.source_id AND NOT g.is_template AND NOT g.superseded
      WHERE o.space_id=$1 AND o.scope='workspace' AND o.source_kind='page' AND o.removed_at IS NULL AND
        ` +
      ('page' in source ? 'o.source_id' : 'o.id') +
      `=$2
      ORDER BY current DESC,r.approved_at DESC,r.id LIMIT 21`,
    [space, 'page' in source ? source.page : source.observation],
  );
  if (rows.length) return { releases: rows.slice(0, 20), more: rows.length > 20 };
}
