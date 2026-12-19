import type { FastifyInstance } from 'fastify';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { zodToJsonSchema } from 'zod-to-json-schema';
import { pool, q } from '../db.js';
import { requireSpace } from '../lib/http.js';
import { pageActor } from '../mcp/actor.js';
import { mdToDoc } from '../lib/markdown.js';
import { bus } from '../lib/events.js';
import type { ToolCtx } from '../mcp/workspace-tools.js';

const source = z.object({ id: z.string().uuid(), revision: z.string().regex(/^[a-f0-9]{32}$/) }).strict();
const proposal = z
  .object({
    requestId: z.string().uuid(),
    sources: z.array(source).min(2).max(12),
    title: z.string().trim().min(1).max(200),
    markdown: z.string().trim().min(1).max(60000),
    explanation: z.string().trim().min(1).max(2000),
  })
  .strict();
type Snapshot = { id: string; title: string; revision: string; fingerprint: string };
class Conflict extends Error {
  statusCode = 409;
}

async function transaction<T>(run: (client: PoolClient) => Promise<T>) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await run(client);
    await client.query('COMMIT');
    return result;
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

// Fingerprint the entire row, including rich blocks and archive state. Restrict
// this operation to standalone notes so it cannot hide an assigned lesson.
async function snapshot(
  client: PoolClient,
  space: string,
  ids: string[],
  archived = false,
): Promise<Snapshot[]> {
  const { rows } = await client.query<Snapshot>(
    `SELECT p.id, p.title, md5(p.markdown) AS revision, md5(to_jsonb(p)::text) AS fingerprint
     FROM pages p WHERE p.space_id=$1 AND p.id=ANY($2::uuid[]) AND (p.deleted_at IS NOT NULL)=$3
       AND NOT p.is_template AND NOT p.is_daily AND p.parent_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM pages c WHERE c.parent_id=p.id)
       AND NOT EXISTS (SELECT 1 FROM learning_paths l WHERE l.space_id=p.space_id
         AND l.items @> jsonb_build_array(jsonb_build_object('pageId',p.id::text)))
       AND NOT EXISTS (SELECT 1 FROM memory_link_pages m WHERE m.page_id=p.id)
       AND NOT EXISTS (SELECT 1 FROM share_links s WHERE s.page_id=p.id AND s.revoked_at IS NULL)
       AND NOT EXISTS (SELECT 1 FROM db_rows r WHERE r.page_id=p.id)
       AND NOT EXISTS (SELECT 1 FROM databases d WHERE d.parent_page_id=p.id)
       AND NOT EXISTS (SELECT 1 FROM links k WHERE k.target_id=p.id)
     ORDER BY p.id FOR UPDATE OF p`,
    [space, ids, archived],
  );
  if (rows.length !== ids.length)
    throw new Conflict('Select distinct standalone pages without training, sync, shares or incoming links.');
  return rows;
}

function verify(rows: Snapshot[], expected: Snapshot[]) {
  if (
    rows.length !== expected.length ||
    rows.some((r, i) => r.id !== expected[i].id || r.fingerprint !== expected[i].fingerprint)
  )
    throw new Conflict('A page changed. Review the latest documents before continuing.');
}

export const mergeTool = {
  name: 'propose_page_merge',
  title: 'Propose a page consolidation',
  scope: 'mcp:write' as const,
  description:
    'Submit 2–12 standalone workspace pages and a merged Markdown draft for owner review in Activity. Use get_page_details revisions. Explain conflicts. Reuse the requestId UUID for retries. No pages change until approval.',
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
  inputSchema: zodToJsonSchema(proposal, { $refStrategy: 'none' }),
  async run(raw: unknown, ctx: ToolCtx) {
    if (!['owner', 'editor'].includes(ctx.role)) throw new Error('Editor access required.');
    const body = proposal.parse(raw);
    const actor = pageActor(ctx.spaceId, ctx.userId);
    return transaction(async (client) => {
      const args = [ctx.spaceId, body.requestId];
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [body.requestId]);
      const old = (await client.query('SELECT * FROM page_merges WHERE space_id=$1 AND request_id=$2', args))
        .rows[0];
      if (old) {
        if (
          old.sponsor !== ctx.userId ||
          old.agent_id !== (actor?.id ?? null) ||
          old.title !== body.title ||
          old.markdown !== body.markdown ||
          old.explanation !== body.explanation ||
          old.sources.length !== body.sources.length ||
          !old.sources.every((s: Snapshot) =>
            body.sources.some((b) => b.id === s.id && s.revision === b.revision),
          )
        )
          throw new Conflict('Request ID already used.');
        return { id: old.id, state: old.state };
      }
      const sources = await snapshot(
        client,
        ctx.spaceId,
        body.sources.map((s) => s.id),
      );
      if (!sources.every((s) => body.sources.some((b) => b.id === s.id && b.revision === s.revision)))
        throw new Conflict('Read the latest revisions before proposing a merge.');
      return (
        await client.query(
          `INSERT INTO page_merges (space_id,request_id,sponsor,agent_id,agent_name,sources,title,markdown,explanation)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id,state`,
          [
            ...args,
            ctx.userId,
            actor?.id ?? null,
            actor?.name ?? null,
            JSON.stringify(sources),
            body.title,
            body.markdown,
            body.explanation,
          ],
        )
      ).rows[0];
    });
  },
};

export async function mergeRoutes(app: FastifyInstance) {
  app.get('/spaces/:spaceId/merges', async (req, reply) => {
    const { spaceId } = req.params as { spaceId: string };
    if (!(await requireSpace(req, reply, spaceId, 'owner', 'merge'))) return;
    const merges = await q(
      `SELECT m.id,m.title,m.explanation,m.sources,m.markdown,m.agent_name,m.state,m.result_id,u.name AS sponsor
      FROM page_merges m LEFT JOIN users u ON u.id=m.sponsor
      WHERE m.space_id=$1 AND m.state IN ('pending','approved') ORDER BY m.created_at DESC LIMIT 30`,
      [spaceId],
    );
    return { merges };
  });

  app.post('/spaces/:spaceId/merges/:id', async (req, reply) => {
    const { spaceId, id } = req.params as { spaceId: string; id: string };
    if (!(await requireSpace(req, reply, spaceId, 'owner', 'merge'))) return;
    const user = req.user!.id;
    const { state } = z
      .object({ state: z.enum(['approved', 'rejected', 'undone']) })
      .strict()
      .parse(req.body);
    const result = await transaction(async (client) => {
      const row = (
        await client.query('SELECT * FROM page_merges WHERE id=$1 AND space_id=$2 FOR UPDATE', [
          z.string().uuid().parse(id),
          spaceId,
        ])
      ).rows[0];
      if (!row) throw new Conflict('Proposal unavailable.');
      if (row.state === state) return { state, pageId: row.result_id };
      if (row.state !== (state === 'undone' ? 'approved' : 'pending'))
        throw new Conflict('Decision already recorded.');
      const ids = row.sources.map((s: Snapshot) => s.id);
      let resultId = row.result_id;
      if (state === 'approved') {
        verify(await snapshot(client, spaceId, ids), row.sources);
        resultId = (
          await client.query(
            `INSERT INTO pages(space_id,title,markdown,content,created_by)
          VALUES($1,$2,$3,$4,$5) RETURNING id`,
            [spaceId, row.title, row.markdown, JSON.stringify(mdToDoc(row.markdown)), user],
          )
        ).rows[0].id;
        await client.query('UPDATE pages SET deleted_at=now() WHERE space_id=$1 AND id=ANY($2::uuid[])', [
          spaceId,
          ids,
        ]);
        const archived = await snapshot(client, spaceId, ids, true);
        const [output] = await snapshot(client, spaceId, [resultId]);
        await client.query('UPDATE page_merges SET archived=$2,result_hash=$3,result_id=$4 WHERE id=$1', [
          id,
          JSON.stringify(archived),
          output.fingerprint,
          resultId,
        ]);
      } else if (state === 'undone') {
        verify(await snapshot(client, spaceId, ids, true), row.archived);
        const [current] = await snapshot(client, spaceId, [resultId]);
        if (current.fingerprint !== row.result_hash)
          throw new Conflict('Merged page changed. Undo would hide newer work.');
        await client.query('UPDATE pages SET deleted_at=NULL WHERE space_id=$1 AND id=ANY($2::uuid[])', [
          spaceId,
          ids,
        ]);
        await client.query('UPDATE pages SET deleted_at=now() WHERE space_id=$1 AND id=$2', [
          spaceId,
          resultId,
        ]);
      }
      await client.query('UPDATE page_merges SET state=$2 WHERE id=$1', [id, state]);
      await client.query(
        `INSERT INTO activities(space_id,user_id,type,payload) VALUES($1,$2,'page_merge',$3)`,
        [
          spaceId,
          user,
          JSON.stringify({
            mergeId: id,
            title: row.title,
            count: ids.length,
            state,
            proposedBy: row.agent_name,
          }),
        ],
      );
      return { state, pageId: resultId };
    });
    if (result.pageId) bus.publish({ spaceId, type: 'page_updated', payload: { pageId: result.pageId } });
    return result;
  });
}
