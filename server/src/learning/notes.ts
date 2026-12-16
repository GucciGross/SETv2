import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { one, q } from '../db.js';
import { requireSpace } from '../lib/http.js';
import { requireSurface } from '../surfaces.js';

type Scope = { Params: { spaceId: string }; Querystring: Record<string, unknown> };
type Row = { text: string; version: string; updatedAt: Date } | { text: null; version: string | null };
const id = z.string().uuid();
const index = z.number().int().min(0).max(2147483647);
const detail = z.object({
  path: id, page: id, index: z.string().regex(/^(0|[1-9]\d{0,9})$/).transform(Number).pipe(index),
}).strict();
export const save = z.object({
  pathId: id, pageId: id, index, version: id.nullable(),
  text: z.string().max(4000).refine(value => !/[\u0000\uD800-\uDFFF]/u.test(value)),
}).strict();

async function authorize(req: FastifyRequest<Scope>, reply: FastifyReply) {
  reply.header('Cache-Control', 'private, no-store');
  const { spaceId } = req.params;
  if (!id.safeParse(spaceId).success) return reply.code(400).send({ error: 'Invalid workspace.' });
  if (!(await requireSpace(req, reply, spaceId))) return;
  await requireSurface(reply, spaceId, 'paths');
}

const fields = 'text, version, updated_at AS "updatedAt"';
const keys = 'space_id, user_id, path_id, item_index, page_id';
const access = `JOIN memberships m ON m.space_id = lp.space_id AND m.user_id = $2
  JOIN settings s ON s.space_id = lp.space_id AND s.data @> '{"surfaces":{"paths":true}}'`;
const lesson = `SELECT lp.space_id, m.user_id, lp.id AS path_id, $4::int AS item_index, p.id AS page_id
  FROM learning_paths lp
  ${access}
  JOIN pages p ON p.space_id = lp.space_id AND p.id::text = (lp.items -> $4::int ->> 'pageId')
  WHERE lp.space_id = $1 AND lp.id = $3 AND p.id = $5 AND p.deleted_at IS NULL AND NOT p.is_template`;

// A missing row means an unavailable lesson. An available lesson without a
// note returns the joined row with null note fields.
const read = (params: (string | number)[]) => one<Row>(
  `WITH lesson AS (${lesson})
   SELECT ${fields} FROM lesson LEFT JOIN study_notes USING (${keys})`, params
);
const unavailable = (reply: FastifyReply) => reply.code(404).send({ error: 'Lesson not found.' });
function response(row: Row) {
  if (row.text !== null) return { note: row };
  // Recreating a deleted note requires its empty version. A delayed initial
  // save still carrying version:null cannot resurrect the discarded text.
  return row.version ? { note: null, emptyVersion: row.version } : { note: null };
}

// Hold the current path, page and access rows until the conditional write
// finishes. A new UUID on every edit and creation prevents version reuse.
const locked = `WITH lesson AS (${lesson} FOR SHARE)`;
const matches = `(${keys}) IN (SELECT * FROM lesson)`;

export async function studyNoteRoutes(app: FastifyInstance) {
  const url = '/spaces/:spaceId/study-notes';
  app.get<Scope>(url, { preHandler: authorize }, async (req, reply) => {
    const owner = [req.params.spaceId, req.user!.id];
    if (!Object.keys(req.query).length) {
      const notes = await q(
        `SELECT n.path_id AS "pathId", n.item_index AS "index", n.page_id AS "pageId",
           lp.title AS "pathTitle", p.title AS "pageTitle", n.text, n.version, n.updated_at AS "updatedAt"
         FROM study_notes n
         JOIN learning_paths lp ON lp.id = n.path_id AND lp.space_id = n.space_id
         ${access}
         JOIN pages p ON p.id = n.page_id AND p.space_id = n.space_id
         WHERE n.space_id = $1 AND n.user_id = $2 AND n.text IS NOT NULL AND p.deleted_at IS NULL AND NOT p.is_template
           AND p.id::text = (lp.items -> n.item_index ->> 'pageId')
         ORDER BY n.updated_at DESC, n.path_id, n.item_index LIMIT 100`, owner
      );
      return { notes };
    }
    const parsed = detail.safeParse(req.query);
    if (!parsed.success) return reply.code(400).send({ error: 'Choose one path, step and page.' });
    const { path, index, page } = parsed.data;
    const row = await read([...owner, path, index, page]);
    if (!row) return unavailable(reply);
    return response(row);
  });

  app.put<Scope>(url, { preHandler: authorize, bodyLimit: 32 * 1024 }, async (req, reply) => {
    const parsed = save.safeParse(req.body);
    if (!parsed.success || Object.keys(req.query).length) {
      return reply.code(400).send({ error: 'Check the lesson, note version and 4,000 character limit.' });
    }
    const { pathId, index, pageId, version, text } = parsed.data;
    const key = [req.params.spaceId, req.user!.id, pathId, index, pageId];
    const value = text.trim() ? text : null;
    const saved = version === null
      ? await one<Row>(
        `${locked} INSERT INTO study_notes (${keys}, text)
         SELECT *, $6::text FROM lesson WHERE $6::text IS NOT NULL
         ON CONFLICT DO NOTHING RETURNING ${fields}`, [...key, value])
      : await one<Row>(
        `${locked} UPDATE study_notes SET text = $6, version = gen_random_uuid(), updated_at = now()
         WHERE ${matches} AND version = $7 AND text IS DISTINCT FROM $6 RETURNING ${fields}`, [...key, value, version]);
    if (saved) return response(saved);
    // A second statement sees the winning write after a concurrent insert.
    // A lost response is safe to replay only if the requested state is current.
    const current = await read(key);
    if (!current) return unavailable(reply);
    if (current.text === value) return response(current);
    return reply.code(409).send({ error: 'This note changed. Review the latest version before saving.' });
  });
}
