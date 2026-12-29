import { z } from 'zod';
import type { PoolClient } from 'pg';
import { pool } from '../db.js';
import { fail, id, type Ctx } from '../operations/core.js';
import { parsePageTasks } from '../team/tasks.js';
import { source, type Source } from './model.js';

export const sourceKind = z.enum(['page', 'canvas', 'activity']);
export const listing = z.object({ ref: source, title: z.string(), url: z.string() }).strict();
export const sourceStatus = z
  .object({
    ref: source,
    status: z.enum(['current', 'changed', 'unavailable']),
    title: z.string().optional(),
    url: z.string().optional(),
    latest: source.optional(),
  })
  .strict();
type Row = {
  id: string;
  title: string;
  revision: string;
  releaseId: string | null;
  url: string;
  taskRevision?: string;
  markdown?: string;
  draft?: boolean;
};

// Resolve live references through approved guidance. A private research run,
// unpublished H5P draft or working procedure never becomes a board attachment.
async function rows(
  db: Pick<PoolClient, 'query'>,
  space: string,
  kind: Source['kind'],
  query: string,
  ids: string[] | null,
  offset: number,
  tasks = false,
  limit = 51,
  member = false,
) {
  const base = '/app/space/' + space;
  const select =
    kind === 'page'
      ? `SELECT g.id,g.title,g.revision,g.release_id AS "releaseId",
      CASE WHEN g.release_id IS NOT NULL THEN g.edition_url ELSE $5||'/page/'||g.id END AS url
      ${tasks ? ',g.working_copy AS draft,g.markdown,md5(g.markdown) AS "taskRevision"' : ''}
      FROM guidance_pages g WHERE g.space_id=$1 AND NOT g.superseded AND NOT g.is_template
      AND (g.release_id IS NULL OR g.edition_url IS NOT NULL)`
      : kind === 'activity'
        ? `SELECT h.id,r.title,md5(r.activity_id::text||':'||r.revision::text) AS revision,
      NULL::uuid AS "releaseId",$5||'/h5p/'||h.id AS url FROM h5p_activities h
      JOIN h5p_revisions r ON r.activity_id=h.id AND r.revision=h.published_revision
      WHERE h.space_id=$1 AND NOT h.archived`
        : `SELECT (o->>'id')::uuid AS id,
      coalesce('Card · '||left(g.title,140),nullif(left(o->>'title',140),''),nullif(left(o->>'text',140),''),
        nullif(left(o->>'alt',140),''),initcap(o->>'kind'),'Frame') AS title,
      md5(o::text) AS revision,NULL::uuid AS "releaseId",$5||'/canvas?object='||(o->>'id') AS url
      FROM workspace_canvases w JOIN settings s ON s.space_id=w.space_id
        CROSS JOIN LATERAL jsonb_array_elements((w.board->'objects') || (w.board->'frames')) AS entries(o)
        LEFT JOIN guidance_pages g ON $7::boolean AND o->>'kind'='page' AND g.space_id=w.space_id
          AND g.id=(o->>'pageId')::uuid AND NOT g.superseded AND NOT g.is_template
          AND (g.release_id IS NULL OR g.edition_url IS NOT NULL)
      WHERE w.space_id=$1 AND s.data @> '{"surfaces":{"canvas":true}}'`;
  return (
    await db.query<Row>(
      `SELECT * FROM (${select}) AS entries
    WHERE ($2::uuid[] IS NULL OR id=ANY($2)) AND strpos(lower(title),lower($3))>0
    ORDER BY lower(title),id LIMIT $6 OFFSET $4`,
      // Searching objects only requires read_canvas. Keep the page name
      // out of both search and results for installations without a page grant.
      [space, ids, query, offset, base, limit, ...(kind === 'canvas' ? [member] : [])],
    )
  ).rows;
}

// Bounded by the number of links on one canvas. Use the same approved
// page or published activity as the issue picker, including its URL.
export async function canvasTargets(db: Pick<PoolClient, 'query'>, space: string,
  kind: 'page' | 'activity' | 'issue', ids: string[]) {
  if (!ids.length) return [];
  if (kind !== 'issue') return rows(db, space, kind, '', ids, 0, false, ids.length);
  return (await db.query<Row>(
    `SELECT id,data->>'title' AS title,version::text AS revision,NULL AS "releaseId",
     '/app/space/'||space_id||'/work/'||id AS url
     FROM workspace_issues WHERE space_id=$1 AND id=ANY($2::uuid[])`, [space,ids],
  )).rows;
}

function reference(kind: Source['kind'], row: Row): Source {
  return { kind, id: row.id, revision: row.revision, releaseId: row.releaseId };
}

export async function findSources(
  c: Ctx,
  kind: Source['kind'],
  query: string,
  offset: number,
  exact?: string,
  db: Pick<PoolClient, 'query'> = pool,
) {
  const result = await rows(db, c.spaceId, kind, query, exact ? [exact] : null, offset, false, 51, !!c.personal);
  return {
    sources: result.slice(0, 50).map((row) => ({ ref: reference(kind, row), title: row.title, url: row.url })),
    nextOffset: result.length > 50 ? offset + 50 : null,
  };
}

export async function inspectSources(db: Pick<PoolClient, 'query'>, c: Ctx, refs: Source[]) {
  const available = new Map<string, Row>();
  for (const kind of sourceKind.options) {
    const subset = refs.filter((r) => r.kind === kind);
    if (!subset.length) continue;
    for (const row of await rows(
      db,
      c.spaceId,
      kind,
      '',
      subset.map((s) => s.id),
      0,
      subset.some((s) => s.task !== undefined),
      51,
      !!c.personal,
    ))
      available.set(kind + row.id, row);
  }
  return refs.map((ref): z.output<typeof sourceStatus> => {
    const row = available.get(ref.kind + ref.id);
    const missing = { ref, status: 'unavailable' as const };
    if (!row) return missing;
    let latest = reference(ref.kind, row);
    let url = row.url;
    if (ref.task !== undefined) {
      if (
        row.draft ||
        !row.taskRevision ||
        !parsePageTasks(row.markdown ?? '').some((t) => t.index === ref.task)
      )
        return missing;
      latest = { ...latest, revision: row.taskRevision, task: ref.task };
      // The same ordinal may now point at a different line. Never auto-rebind.
      if (ref.revision !== latest.revision || ref.releaseId !== latest.releaseId)
        return { ref, status: 'changed' };
      if (!ref.releaseId) url += '#task-' + ref.task + '-' + ref.revision;
    }
    const current = ref.releaseId === latest.releaseId && ref.revision === latest.revision;
    return {
      ref,
      status: current ? 'current' : 'changed',
      ...(c.personal && { title: row.title, url, ...(!current && { latest }) }),
    };
  });
}

export async function checkSources(db: PoolClient, c: Ctx, refs: Source[]) {
  if (refs.length && (await inspectSources(db, c, refs)).some((s) => s.status !== 'current'))
    fail('A linked source changed or is unavailable. Check the current version before continuing.');
}
