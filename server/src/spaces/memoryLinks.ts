import { randomBytes, randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { one, pool, q } from '../db.js';
import { conflict, prepareWrite, writeTransaction } from '../pages/history.js';
import { requireSpace } from '../lib/http.js';
import { command, digest, exchange, hash, name, body, SyncError, type Source } from './memorySync.js';
import { notionInput, seal } from './notionSync.js';
import { cloudOptions } from './memoryConnect.js';

const collection = '/spaces/:spaceId/memory-links';
const uuid = z.string().uuid();
const create = z
  .object({
    name,
    provider: z.enum(['notion', 'obsidian', 'miyo', 'markdown']),
    mode: z.enum(['notion', 'windows', 'browser', 'obsidian', 'extension']),
    notion: notionInput.optional(),
    agents: z.boolean().default(false),
  })
  .strict()
  .refine((o) => (o.provider === 'notion') === (o.mode === 'notion') && !!o.notion === (o.mode === 'notion'));
const access = z
  .object({
    audience: z.enum(['owners', 'editors', 'members']),
    grants: z
      .array(z.object({ userId: uuid, permission: z.enum(['none', 'read', 'edit']) }).strict())
      .max(500),
  })
  .strict();
type Space = { spaceId: string };
type Link = Space & { id: string };
const missing = (reply: FastifyReply) => reply.code(404).send({ error: 'Memory unavailable.' });
const invalid = (reply: FastifyReply) => reply.code(400).send({ error: 'Check connection details.' });
const input = z.object({ root: hash, command }).strict();
async function device(source: Source, data: unknown, reply: FastifyReply) {
  const parsed = input.safeParse(data);
  if (!parsed.success) return invalid(reply);
  try {
    return await exchange(source, parsed.data.root, parsed.data.command);
  } catch (e) {
    if (e instanceof SyncError) return reply.code(e.status).send({ error: e.message });
    throw e;
  }
}

export async function memoryLinkRoutes(app: FastifyInstance) {
  app.addHook('onRequest', async (_, reply) => {
    reply.header('Cache-Control', 'private, no-store');
  });
  app.get<{ Params: Space }>(collection, async (req, reply) => {
    const { spaceId } = req.params;
    if (!(await requireSpace(req, reply, spaceId))) return;
    const links = await q(
      `SELECT l.id,l.name,l.provider,l.mode,l.checked_at AS "checkedAt",l.synced_at AS "syncedAt",l.failed,l.user_id AS creator,
       l.user_id=$2 AS mine,a.editable,l.managed,l.agents,l.audience,
       (l.managed AND m.role='owner') AS manage,
       CASE WHEN l.user_id=$2 OR m.role='owner' THEN
         (SELECT json_agg(json_build_object('userId',g.user_id,'permission',g.permission))
          FROM memory_grants g WHERE g.link_id=l.id) END AS grants,
       (SELECT count(*)::int FROM memory_link_pages b WHERE b.link_id=l.id) AS count,
       ARRAY(SELECT json_build_object('reason',i->>'reason','id',b.page_id,'title',b.title)
         FROM jsonb_array_elements(l.issues) i LEFT JOIN memory_link_pages b
           ON b.link_id=l.id AND b.source_key=i->>'key') AS issues
       FROM memory_access($1,$2) a JOIN memory_links l ON l.id=a.link_id
       JOIN memberships m ON m.space_id=l.space_id AND m.user_id=$2 ORDER BY l.created_at DESC`,
      [spaceId, req.user!.id],
    );
    return { links, cloud: cloudOptions() };
  });

  app.post<{ Params: Space }>(collection, async (req, reply) => {
    const { spaceId } = req.params;
    if (!(await requireSpace(req, reply, spaceId, 'editor', 'memoryLinks'))) return;
    const result = create.safeParse(req.body);
    if (!result.success) return invalid(reply);
    const { mode, provider, name, agents, notion } = result.data;
    const id = randomUUID();
    const key = 'setmem_' + randomBytes(32).toString('hex');
    let secret: string | null = null;
    if (notion) {
      try {
        secret = seal(id, { token: notion.token, ids: [...new Set(notion.ids)].sort() });
      } catch {
        return reply
          .code(503)
          .send({ error: 'Configure a private server JWT_SECRET of at least 32 characters for Notion.' });
      }
    }
    await q(
      `INSERT INTO memory_links(id,space_id,user_id,session_version,name,provider,mode,key_hash,secret,agents)
      SELECT $1,$2,id,session_version,$4,$5,$6,$7,$8,$9 FROM users WHERE id=$3`,
      [id, spaceId, req.user!.id, name, provider, mode, digest(key), secret, agents],
    );
    return { id, key: mode === 'notion' || mode === 'browser' ? undefined : key };
  });

  // Re-pair the same folder without replacing its notes, base revisions or grants.
  app.post<{ Params: Link }>(collection + '/:id/pair', async (req, reply) => {
    const { spaceId, id } = req.params;
    if (!(await requireSpace(req, reply, spaceId, 'editor', 'memoryLinks'))) return;
    const parsed = z
      .object({ mode: z.enum(['obsidian', 'extension']) })
      .strict()
      .safeParse(req.body);
    if (!uuid.safeParse(id).success || !parsed.success) return invalid(reply);
    const key = 'setmem_' + randomBytes(32).toString('hex');
    const row = await one(
      `UPDATE memory_links l SET mode=$4,key_hash=$5,source_hash=NULL,checked_at=NULL,synced_at=NULL,secret=NULL,failed=false,issues='[]',
         session_version=u.session_version
       FROM users u JOIN memberships m ON m.user_id=u.id
       WHERE l.id=$1 AND l.space_id=$2 AND l.user_id=$3 AND u.id=l.user_id
         AND m.space_id=l.space_id AND (m.role IN ('editor','owner') OR (m.access_rules->>'memoryLinks')::boolean)
         AND l.mode IN ('browser','windows','obsidian','extension','relay','dropbox') RETURNING l.id`,
      [id, spaceId, req.user!.id, parsed.data.mode, digest(key)],
    );
    return row ? { key } : missing(reply);
  });

  app.patch<{ Params: Link }>(collection + '/:id', async (req, reply) => {
    const { spaceId, id } = req.params;
    if (!(await requireSpace(req, reply, spaceId, 'editor', 'memoryLinks'))) return;
    const parsed = z
      .object({ managed: z.boolean(), agents: z.boolean() })
      .partial()
      .strict()
      .safeParse(req.body);
    if (!uuid.safeParse(id).success || !parsed.success) return invalid(reply);
    // Turning off management also clears every explicit share.
    const row = await one(
      `WITH changed AS (
        UPDATE memory_links SET managed=coalesce($4,managed),agents=coalesce($5,agents),
          audience=CASE WHEN $4 IS FALSE THEN 'owners' ELSE audience END
        WHERE id=$1 AND space_id=$2 AND user_id=$3 AND mode<>'notes' RETURNING id
      ), cleared AS (DELETE FROM memory_grants WHERE link_id IN (SELECT id FROM changed) AND NOT $4)
      SELECT id FROM changed`,
      [id, spaceId, req.user!.id, parsed.data.managed, parsed.data.agents],
    );
    return row ? { ok: true } : missing(reply);
  });

  app.put<{ Params: Link }>(collection + '/:id/access', async (req, reply) => {
    const { spaceId, id } = req.params;
    if (!(await requireSpace(req, reply, spaceId, 'owner'))) return;
    const parsed = access.safeParse(req.body);
    if (!uuid.safeParse(id).success || !parsed.success) return invalid(reply);
    const { grants, audience } = parsed.data;
    if (new Set(grants.map((g) => g.userId)).size !== grants.length) return invalid(reply);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const changed = await client.query(
        `UPDATE memory_links SET audience=$3 WHERE id=$1 AND space_id=$2 AND managed
        AND EXISTS(SELECT 1 FROM memberships WHERE space_id=$2 AND user_id=$4 AND role='owner') RETURNING id`,
        [id, spaceId, audience, req.user!.id],
      );
      if (!changed.rowCount) {
        await client.query('ROLLBACK');
        return missing(reply);
      }
      await client.query('DELETE FROM memory_grants WHERE link_id=$1', [id]);
      const saved = await client.query(
        `INSERT INTO memory_grants(link_id,space_id,user_id,permission)
        SELECT $1,$2,m.user_id,g.permission FROM jsonb_to_recordset($3) AS g("userId" uuid,permission text)
        JOIN memberships m ON m.space_id=$2 AND m.user_id=g."userId"
        WHERE (g.permission<>'edit' OR m.role<>'viewer') AND (g.permission<>'none' OR m.role<>'owner')`,
        [id, spaceId, JSON.stringify(grants)],
      );
      if (saved.rowCount !== grants.length) {
        await client.query('ROLLBACK');
        return invalid(reply);
      }
      await client.query('COMMIT');
      return { ok: true };
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
  });

  app.delete<{ Params: Link }>(collection + '/:id', async (req, reply) => {
    const { spaceId, id } = req.params;
    if (!(await requireSpace(req, reply, spaceId))) return;
    if (!uuid.safeParse(id).success) return invalid(reply);
    const removed = await one(
      "DELETE FROM memory_links WHERE id=$1 AND space_id=$2 AND user_id=$3 AND mode<>'notes' RETURNING id",
      [id, spaceId, req.user!.id],
    );
    return removed ? { ok: true } : missing(reply);
  });

  app.get<{ Params: Link }>(collection + '/:id/notes', async (req, reply) => {
    const { spaceId, id } = req.params;
    if (!(await requireSpace(req, reply, spaceId))) return;
    if (!uuid.safeParse(id).success) return invalid(reply);
    const row = await one(
      `SELECT ARRAY(SELECT json_build_object('id',n.page_id,'title',n.title)
      FROM memory_link_pages n WHERE n.link_id=a.link_id ORDER BY n.title,n.page_id) AS notes
      FROM memory_access($1,$2) a WHERE a.link_id=$3`,
      [spaceId, req.user!.id, id],
    );
    return row ?? missing(reply);
  });

  const notes = '/spaces/:spaceId/memory-notes/:id';
  app.get<{ Params: Link }>(notes, async (req, reply) => {
    const { spaceId, id } = req.params;
    if (!(await requireSpace(req, reply, spaceId))) return;
    if (!uuid.safeParse(id).success) return invalid(reply);
    const note = await one(
      `SELECT n.title,n.markdown,n.revision,n.history_id,n.link_id AS "linkId",a.editable
      FROM memory_access($1,$2) a JOIN memory_link_pages n USING(link_id) WHERE n.page_id=$3`,
      [spaceId, req.user!.id, id],
    );
    return note ?? missing(reply);
  });

  app.get<{ Params: Link }>(notes + '/revisions', async (req,reply) => {
    const { spaceId,id } = req.params;
    if (!await requireSpace(req,reply,spaceId)) return;
    const parsed = z.object({ offset: z.coerce.number().int().min(0).max(10000000).default(0),
      version: uuid.optional() }).safeParse(req.query);
    if (!parsed.success || !uuid.safeParse(id).success) return invalid(reply);
    const versions = await q(`SELECT v.id,v.source,v.operation,v.created_at,v.id=n.history_id AS current,
        CASE WHEN v.id=$4 THEN v.result_snapshot->>'markdown' END AS markdown
      FROM memory_access($1,$2) a JOIN memory_link_pages n USING(link_id)
      JOIN knowledge_revisions v ON v.kind='memory' AND v.space_id=$1 AND v.resource_id=n.page_id
        AND v.result_snapshot->>'link_id'=a.link_id::text
      WHERE n.page_id=$3 AND ($4::uuid IS NULL OR v.id=$4) ORDER BY v.seq DESC LIMIT 50 OFFSET $5`,
      [spaceId,req.user!.id,id,parsed.data.version,parsed.data.offset]);
    if (!versions.length && !await one(`SELECT 1 FROM memory_access($1,$2) a
      JOIN memory_link_pages n USING(link_id) WHERE n.page_id=$3`,[spaceId,req.user!.id,id])) return missing(reply);
    return { versions };
  });

  app.patch<{ Params: Link }>(notes, async (req, reply) => {
    const { spaceId, id } = req.params;
    if (!(await requireSpace(req, reply, spaceId, 'editor', 'memoryLinks'))) return;
    const parsed = z.object({ markdown: body, revision: hash, baseId: uuid.optional(), requestId: uuid.optional() }).strict().safeParse(req.body);
    if (!uuid.safeParse(id).success || !parsed.success) return invalid(reply);
    const text = parsed.data.markdown.replace(/\r\n/g, '\n');
    const user = req.user!.id;
    return writeTransaction(async db => {
      const prior = await prepareWrite(db,spaceId,user,'memory',id,parsed.data);
      const { rows: [note] } = await db.query(`SELECT n.history_id,n.revision FROM memory_access($1,$2) a
        JOIN memory_link_pages n USING(link_id) WHERE a.editable AND n.page_id=$3 FOR UPDATE OF n`, [spaceId,user,id]);
      if (!note) conflict('Note changed or access ended. Reopen the note to compare.');
      if (prior?.id === note.history_id) return note;
      if (prior || (parsed.data.baseId && parsed.data.baseId !== note.history_id) ||
          ![parsed.data.revision,digest(text)].includes(note.revision)) conflict();
      const result = await db.query(`UPDATE memory_link_pages n SET markdown=$4,revision=$5,updated_at=now()
        FROM memory_access($1,$2) a WHERE a.link_id=n.link_id AND a.editable AND n.page_id=$3
        RETURNING n.revision,n.history_id`, [spaceId,user,id,text,digest(text)]);
      if (!result.rowCount) conflict();
      return result.rows[0];
    });
  });

  app.post<{ Params: Link }>(collection + '/:id/sync', async (req, reply) => {
    const { spaceId, id } = req.params;
    if (!(await requireSpace(req, reply, spaceId, 'editor', 'memoryLinks'))) return;
    if (!uuid.safeParse(id).success) return invalid(reply);
    return device({ mode: 'browser', space: spaceId, user: req.user!.id, id }, req.body, reply);
  });
  app.post('/memory-sync', async (req, reply) => {
    const key = req.headers.authorization?.match(/^Bearer (setmem_[0-9a-f]{64})$/)?.[1];
    if (!key) return reply.code(401).send({ error: 'Connection key required.' });
    return device({ mode: 'paired', tokenHash: digest(key) }, req.body, reply);
  });
}
