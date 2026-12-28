import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { one, q } from '../db.js';
import { requireSpace } from '../lib/http.js';
import { requireSurface } from '../surfaces.js';
import { assetList, importBytes, importDoc, prepareRichLessons } from './trainingSchema.js';
import { DocumentError } from './documents.js';

// Keep incomplete fields and whitespace exactly as typed. Publishing separately
// validates the lesson content. PostgreSQL JSONB cannot store NUL or lone surrogates.
const text = (max: number) => z.string().max(max).refine(value => !/[\u0000\uD800-\uDFFF]/u.test(value));
const version = z.number().int().positive().max(2147483646);
const discardVersion = z.string().regex(/^[1-9]\d{0,9}$/).transform(Number).pipe(version);
export const saveSchema = z.object({
  title: text(160),
  description: text(2000),
  assets: assetList.optional(),
  lessons: z.array(z.object({
    title: text(160), markdown: text(200_000), note: text(2000).optional(),
    content: importDoc.optional(),
    recall: z.object({ question: text(400), answer: text(1500) }).strict().optional(),
  }).strict()).min(1).max(40),
  warnings: z.array(text(1000)).max(40),
  revision: z.boolean(),
  version: version.optional(),
}).strict().refine(body => body.lessons.reduce((n, lesson) => n + lesson.markdown.length, 0) <= 200_000);

type Draft = Omit<z.infer<typeof saveSchema>, 'version'>;
type Detail = { Params: { spaceId: string; requestId: string } };
type Scope = { Params: { spaceId: string; requestId?: string } };
interface Row {
  requestId: string;
  content: Draft;
  version: number;
  updatedAt: Date;
}

async function authorize(req: FastifyRequest<Scope>, reply: FastifyReply) {
  reply.header('Cache-Control', 'private, no-store');
  const { spaceId, requestId } = req.params;
  if (!z.string().uuid().safeParse(spaceId).success || (requestId && !z.string().uuid().safeParse(requestId).success)) {
    return reply.code(400).send({ error: 'Invalid workspace or draft id.' });
  }
  if (!(await requireSpace(req, reply, spaceId, 'editor', 'training'))) return;
  await requireSurface(reply, spaceId, 'paths');
}

const key = (req: FastifyRequest<Detail>) => [req.params.spaceId, req.user!.id, req.params.requestId];
const matches = 'space_id = $1 AND created_by = $2 AND request_id = $3';
const unpublished = `NOT EXISTS (SELECT 1 FROM training_imports WHERE ${matches})`;
const fields = 'request_id AS "requestId", content, version, updated_at AS "updatedAt"';
const detail = ({ content, ...metadata }: Row) => ({ draft: { ...content, ...metadata } });
const conflict = (reply: FastifyReply) => reply.code(409).send({ error: 'This draft changed or is no longer available. Refresh your drafts.' });

export async function savePrivateDraft(spaceId: string, userId: string, requestId: string,
  data: z.infer<typeof saveSchema>, db?: PoolClient) {
  const query = async (sql: string, values: unknown[]) =>
    db ? (await db.query<Row>(sql, values)).rows[0] : one<Row>(sql, values);
  const { version, ...content } = data;
  const params = [spaceId, userId, requestId, JSON.stringify(content)];
  const saved = version === undefined
    ? await query(
      `INSERT INTO training_drafts (space_id, created_by, request_id, content)
       SELECT $1, $2, $3, $4::jsonb WHERE ${unpublished}
       ON CONFLICT DO NOTHING RETURNING ${fields}`, params)
    : await query(
      `UPDATE training_drafts SET content = $4::jsonb, version = version + 1, updated_at = now()
       WHERE ${matches} AND version = $5 AND content IS NOT NULL AND content <> $4::jsonb
       RETURNING ${fields}`, [...params, version]);
  if (saved) return saved;

  // A second statement sees the winning write after a concurrent insert.
  // Accept only a no-op or the exact retry of the immediately preceding save.
  const replay = await query(
    `SELECT ${fields} FROM training_drafts WHERE ${matches} AND content = $4::jsonb
       AND version IN ($5::int, $5::int + 1) AND ${unpublished}`,
    [...params, version ?? 0]
  );
  return replay;
}

export async function draftRoutes(app: FastifyInstance) {
  const list = '/spaces/:spaceId/training/drafts';
  const item = list + '/:requestId';

  app.get<Scope>(list, { preHandler: authorize }, async req => {
    const drafts = await q(
      `SELECT request_id AS "requestId", content ->> 'title' AS title,
         jsonb_array_length(content -> 'lessons') AS "lessonCount", version, updated_at AS "updatedAt"
       FROM training_drafts WHERE space_id = $1 AND created_by = $2 AND content IS NOT NULL
       ORDER BY updated_at DESC, request_id`,
      [req.params.spaceId, req.user!.id]
    );
    return { drafts };
  });

  app.get<Detail>(item, { preHandler: authorize }, async (req, reply) => {
    const row = await one<Row>(`SELECT ${fields} FROM training_drafts WHERE ${matches} AND content IS NOT NULL`, key(req));
    if (!row) return reply.code(404).send({ error: 'Draft not found.' });
    return detail(row);
  });

  app.put<Detail>(item, { preHandler: authorize, bodyLimit: importBytes }, async (req, reply) => {
    const parsed = saveSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Check the draft fields and lesson limits.' });
    if (parsed.data.assets?.length || parsed.data.lessons.some(l=>l.content)) {
      try {
        parsed.data.lessons = prepareRichLessons(parsed.data.lessons,parsed.data.assets,true).lessons;
      } catch(error) {
        if(error instanceof DocumentError) return reply.code(400).send({error:error.message});
        throw error;
      }
    }
    const saved = await savePrivateDraft(req.params.spaceId, req.user!.id, req.params.requestId, parsed.data);
    return saved ? detail(saved) : conflict(reply);
  });

  app.delete<Detail & { Querystring: { version?: string } }>(item, { preHandler: authorize }, async (req, reply) => {
    const parsed = discardVersion.safeParse(req.query.version);
    if (!parsed.success) return reply.code(400).send({ error: 'Provide the saved draft version.' });
    const params = [...key(req), parsed.data];
    const discarded = await one(
      `UPDATE training_drafts SET content = NULL, version = version + 1, updated_at = now()
       WHERE ${matches} AND version = $4 AND content IS NOT NULL RETURNING version`, params);
    if (discarded) return { ok: true };
    const replay = await one(
      `SELECT 1 FROM training_drafts WHERE ${matches} AND version = $4::int + 1
         AND content IS NULL AND ${unpublished}`, params);
    return replay ? { ok: true } : conflict(reply);
  });
}
