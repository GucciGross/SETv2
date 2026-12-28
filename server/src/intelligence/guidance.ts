import type { PoolClient } from 'pg';
import { pool } from '../db.js';

// The caller authorizes access first. Title lookup is operational. Only an
// explicit ID may retrieve historical text, always with a machine-readable flag.
export async function readGuidance(space: string, ref: string, db: Pick<PoolClient, 'query'> = pool) {
  const { rows: [row] } = await db.query<{
    id: string; title: string; markdown: string; superseded: boolean; tags: string[];
    releaseId: string | null; url: string | null;
  }>(
    `SELECT id,title,markdown,superseded,release_id AS "releaseId",edition_url AS url,
       (SELECT tags FROM pages WHERE id=guidance_pages.id) AS tags
     FROM guidance_pages WHERE space_id=$1 AND
       (id::text=$2 OR (NOT superseded AND lower(title)=lower($2)))
     ORDER BY (id::text=$2) DESC, (release_id IS NOT NULL) DESC, id LIMIT 1`,
    [space, ref],
  );
  if (!row) return null;
  const { superseded, releaseId, url, ...page } = row;
  return {
    ...(superseded && { superseded: true }),
    ...(releaseId && { releaseId, url }),
    ...page,
  };
}
