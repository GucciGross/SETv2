import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { pool } from '../db.js';
import { bus } from '../lib/events.js';
import { requireSpace } from '../lib/http.js';
import { mdToDoc } from '../lib/markdown.js';
import { syncLinks } from '../pages/routes.js';
import { requireSurface } from '../surfaces.js';
import { recordActivity } from '../team/activity.js';
import { assertTrainingMarkdown, DocumentError, previewDocument } from './documents.js';
import { createTrainingActivity, trainingActivityTypes } from '../h5p/training.js';
import { StudioError } from '../h5p/domain.js';
import { recallSchema } from './practice.js';

const title = z.string().trim().min(1).max(160);
export const trainingSchema = z.object({
  requestId: z.string().uuid(),
  draftVersion: z.number().int().positive().max(2147483646).optional(),
  title,
  description: z.string().trim().max(2000).default(''),
  lessons: z.array(z.object({
    title, markdown: z.string().min(1),
    note: z.string().trim().max(2000).optional(),
    recall: recallSchema.optional(),
  }).strict()).min(1).max(40),
}).strict();

// Activity generation is an import option, separate from the saved draft.
const importSchema = trainingSchema.extend({ activity: z.enum(trainingActivityTypes).optional() });
type Training = z.infer<typeof importSchema>;
type Params = { spaceId: string };

export async function readUpload(req: FastifyRequest) {
  let file: { filename: string; data: Buffer } | undefined;
  const limits = { fileSize: 10 * 1024 * 1024, files: 1, fields: 0, parts: 2 };
  for await (const part of req.parts({ limits })) {
    if (file || part.type !== 'file') throw new DocumentError('Choose one document.');
    const data = await part.toBuffer();
    if (part.file.truncated) throw new DocumentError('Choose a document no larger than 10 MiB.');
    file = { filename: part.filename, data };
  }
  if (!file) throw new DocumentError('Choose a document.');
  return file;
}

export function prepare(lessons: Training['lessons']) {
  if (lessons.reduce((n, lesson) => n + lesson.markdown.length, 0) > 200_000) {
    throw new DocumentError('Shorten the combined lesson text to 200,000 characters.');
  }
  return lessons.map(({ markdown }, i) => {
    try {
      assertTrainingMarkdown(markdown);
      return JSON.stringify(mdToDoc(markdown));
    } catch (error) {
      throw new DocumentError('Lesson ' + (i + 1) + ' — ' +
        (error instanceof DocumentError ? error.message : 'Check the Markdown in this lesson.'));
    }
  });
}

// A concurrent retry waits on the unique request key. The winner commits the
// pages, links, ordered path and receipt together, with no automatic assignment.
async function createTraining(spaceId: string, userId: string, body: Training, content: string[]) {
  const key = [spaceId, userId, body.requestId];
  const hash = createHash('sha256').update(JSON.stringify(body)).digest('hex');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const claimed = await client.query(
      `INSERT INTO training_imports (space_id, created_by, request_id, body_hash)
       VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`, [...key, hash]
    );
    if (!claimed.rowCount) {
      const { rows } = await client.query(
        `SELECT lp.*, lp.due_date::text AS due_date FROM training_imports ti
         JOIN learning_paths lp ON lp.id = ti.path_id AND lp.space_id = ti.space_id
         WHERE ti.space_id = $1 AND ti.created_by = $2 AND ti.request_id = $3 AND ti.body_hash = $4`,
        [...key, hash]
      );
      await client.query('COMMIT');
      return { path: rows[0], created: false };
    }
    // Serialize a first save and a direct publish on the same key. An edited
    // draft must match the version the author opened. The content removal
    // rolls back with any later error, and a receipt replay skips this step.
    const consumed = body.draftVersion === undefined
      ? await client.query(
        `INSERT INTO training_drafts (space_id, created_by, request_id, content)
         VALUES ($1, $2, $3, NULL) ON CONFLICT DO NOTHING`, key
      )
      : await client.query(
        `UPDATE training_drafts SET content = NULL, version = version + 1, updated_at = now()
         WHERE space_id = $1 AND created_by = $2 AND request_id = $3 AND version = $4 AND content IS NOT NULL`,
        [...key, body.draftVersion]
      );
    if (consumed.rowCount !== 1) {
      await client.query('ROLLBACK');
      return { path: undefined, created: false, conflict: true };
    }
    const items = [];
    for (const [i, { title, markdown, ...step }] of body.lessons.entries()) {
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO pages (space_id, title, markdown, content, created_by)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`, [spaceId, title, markdown, content[i], userId]
      );
      items.push({ pageId: rows[0].id, ...step });
    }
    for (const [i, { markdown }] of body.lessons.entries()) {
      if (markdown.includes('[[')) {
        await syncLinks(items[i].pageId, spaceId, markdown, async (sql, params) => (await client.query(sql, params)).rows);
      }
    }
    const { rows: [path] } = await client.query(
      `INSERT INTO learning_paths (space_id, title, description, items) VALUES ($1, $2, $3, $4) RETURNING *`,
      [spaceId, body.title, body.description, JSON.stringify(items)]
    );
    await client.query(
      'UPDATE training_imports SET path_id = $4 WHERE space_id = $1 AND created_by = $2 AND request_id = $3',
      [...key, path.id]
    );
    await client.query('COMMIT');
    return { path, created: true };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function importTraining(spaceId: string, userId: string, body: Training) {
  const result = await createTraining(spaceId, userId, body, prepare(body.lessons));
  if (result.created) {
    const { path } = result;
    bus.publish({ spaceId, type: 'page_created', payload: { pageId: path.items[0].pageId } });
    void recordActivity(spaceId, userId, 'training_imported', { pathId: path.id, lessons: path.items.length });
  }
  return result;
}

export async function trainingRoutes(app: FastifyInstance) {
  app.post<{ Params: Params }>('/spaces/:spaceId/training/preview', async (req, reply) => {
    const { spaceId } = req.params;
    if (!(await requireSpace(req, reply, spaceId, 'editor', 'training'))) return;
    if (!(await requireSurface(reply, spaceId, 'paths'))) return;
    if (!req.isMultipart()) return reply.code(400).send({ error: 'Choose a document.' });
    try {
      return await previewDocument(await readUpload(req));
    } catch (error) {
      if (error instanceof app.multipartErrors.RequestFileTooLargeError) {
        return reply.code(413).send({ error: 'Choose a document no larger than 10 MiB.' });
      }
      return reply.code(400).send({ error: error instanceof DocumentError ? error.message : 'Upload one readable document.' });
    }
  });

  app.post<{ Params: Params }>('/spaces/:spaceId/training/import', { bodyLimit: 2 * 1024 * 1024 }, async (req, reply) => {
    const { spaceId } = req.params;
    if (!(await requireSpace(req, reply, spaceId, 'editor', 'training'))) return;
    if (!(await requireSurface(reply, spaceId, 'paths'))) return;
    const parsed = importSchema.safeParse(req.body);
    if (!parsed.success || JSON.stringify(parsed.data).includes('\\u0000')) {
      return reply.code(400).send({ error: 'Check the path title, lessons and recall questions.' });
    }
    let result;
    try {
      result = await importTraining(spaceId, req.user!.id, parsed.data);
    } catch (error) {
      if (error instanceof DocumentError) return reply.code(400).send({ error: error.message });
      throw error;
    }
    if (result.conflict) return reply.code(409).send({ error: 'This draft changed or was deleted. Check your saved drafts before continuing.' });
    const { path } = result;
    if (!path) return reply.code(409).send({ error: 'This import already finished. Check Learning Paths before starting another.' });
    if (!parsed.data.activity) return { path };
    // A missing library or unsuitable source must never lose a successful import.
    try {
      const game = await createTrainingActivity(spaceId, req.user!, {
        requestId: parsed.data.requestId, pathId: path.id, type: parsed.data.activity,
      });
      return { path, game };
    } catch (error) {
      req.log.warn({ pathId: path.id, status: error instanceof StudioError ? error.statusCode : 500 }, 'Training game unavailable');
      return { path, gameError: error instanceof StudioError && error.statusCode < 500
        ? error.message : 'Could not prepare the game. Try again from the learning path.' };
    }
  });
}
