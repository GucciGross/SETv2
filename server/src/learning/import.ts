import { setWriter } from '../pages/writer.js';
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
import {
  trainingSchema,
  portableCourse,
  assetList,
  prepareRichLessons,
  materialize,
  importBytes,
} from './trainingSchema.js';
import { authorPackage, exportPackage, readCourseFile, readCourseUpload } from './coursePackage.js';
import { attachPractice, describePractice, discardPractice, stagePractice, type Transfer, type StagedExercise } from './practicePackage.js';
import { digest } from '../files/storage.js';
import { stageAttachment } from '../files/attachments.js';

export { trainingSchema };

// Activity generation is an import option, separate from the saved draft.
const importSchema = trainingSchema.extend({
  lessons: portableCourse.shape.lessons,
  assets: assetList.optional(),
  activity: z.enum(trainingActivityTypes).optional(),
});
type Training = z.infer<typeof importSchema>;
type Params = { spaceId: string };

export async function readUpload(req: FastifyRequest, maxMiB = 10) {
  let file: { filename: string; data: Buffer } | undefined;
  const limits = { fileSize: maxMiB * 1024 * 1024, files: 1, fields: 0, parts: 2 };
  for await (const part of req.parts({ limits })) {
    if (file || part.type !== 'file') throw new DocumentError('Choose one document.');
    const data = await part.toBuffer();
    if (part.file.truncated) throw new DocumentError('Choose a file no larger than ' + maxMiB + ' MiB.');
    file = { filename: part.filename, data };
  }
  if (!file) throw new DocumentError('Choose a document.');
  return file;
}

export function prepare(lessons: { markdown: string }[]) {
  if (lessons.reduce((n, lesson) => n + lesson.markdown.length, 0) > 200_000) {
    throw new DocumentError('Shorten the combined lesson text to 200,000 characters.');
  }
  return lessons.map(({ markdown }, i) => {
    try {
      assertTrainingMarkdown(markdown);
      return JSON.stringify(mdToDoc(markdown));
    } catch (error) {
      throw new DocumentError(
        'Lesson ' +
          (i + 1) +
          ' â€” ' +
          (error instanceof DocumentError ? error.message : 'Check the Markdown in this lesson.'),
      );
    }
  });
}

// A concurrent retry waits on the unique request key. The winner commits the
// pages, links, ordered path and receipt together, with no automatic assignment.
type Staged = Awaited<ReturnType<typeof stageAttachment>>;
async function createTraining(spaceId: string, userId: string, body: Training, transfer?: Transfer) {
  const key = [spaceId, userId, body.requestId];
  const hash = createHash('sha256').update(JSON.stringify(body)).update(transfer?.digest??'').digest('hex');
  const staged: Staged[] = [];
  const practice: StagedExercise[] = [];
  const rich =
    body.assets?.length || body.lessons.some((l) => l.content)
      ? prepareRichLessons(body.lessons, body.assets)
      : null;
  if (rich?.files.length || transfer) {
    // Do not charge quota a second time when retrying after a lost response.
    const prior = await pool.query(
      `SELECT lp.*, lp.due_date::text AS due_date FROM training_imports ti
       JOIN learning_paths lp ON lp.id=ti.path_id AND lp.space_id=ti.space_id
       WHERE ti.space_id=$1 AND ti.created_by=$2 AND ti.request_id=$3 AND ti.body_hash=$4`,
      [...key, hash],
    );
    if (prior.rowCount) return { path: prior.rows[0], created: false, conflict: false };
  }
  try {
    const locations = new Map<string, string>();
    for (const file of rich?.files ?? []) {
      const pending = await stageAttachment(spaceId, file.name, file.mime, file.data);
      staged.push(pending);
      locations.set('media/' + file.id, '/api/files/' + pending.file.id);
    }
    const lessons = rich ? materialize(rich.lessons, locations) : body.lessons;
    const content = rich ? lessons.map((l) => JSON.stringify(l.content)) : prepare(lessons);
    if (transfer) {
      try { await stagePractice(spaceId,transfer,lessons.length,practice); }
      catch (error) {
        if (error instanceof DocumentError) throw error;
        throw new DocumentError('An exercise could not be validated in Studio. Check its content and libraries. No path was created.');
      }
    }
    return await commitTraining(spaceId, userId, { ...body, lessons }, content, hash, staged, practice);
  } finally {
    for (const pending of staged) await pending.discard().catch(() => {});
    await discardPractice(spaceId,practice);
  }
}

async function commitTraining(
  spaceId: string,
  userId: string,
  body: Training,
  content: string[],
  hash: string,
  staged: Staged[],
  practice: StagedExercise[],
) {
  const key = [spaceId, userId, body.requestId];
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await setWriter(client, { user: userId, key: body.requestId, hash });
    const claimed = await client.query(
      `INSERT INTO training_imports (space_id, created_by, request_id, body_hash)
       VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
      [...key, hash],
    );
    if (!claimed.rowCount) {
      const { rows } = await client.query(
        `SELECT lp.*, lp.due_date::text AS due_date FROM training_imports ti
         JOIN learning_paths lp ON lp.id = ti.path_id AND lp.space_id = ti.space_id
         WHERE ti.space_id = $1 AND ti.created_by = $2 AND ti.request_id = $3 AND ti.body_hash = $4`,
        [...key, hash],
      );
      await client.query('COMMIT');
      return { path: rows[0], created: false };
    }
    // Serialize a first save and a direct publish on the same key. An edited
    // draft must match the version the author opened. The content removal
    // rolls back with any later error, and a receipt replay skips this step.
    const consumed =
      body.draftVersion === undefined
        ? await client.query(
            `INSERT INTO training_drafts (space_id, created_by, request_id, content)
         VALUES ($1, $2, $3, NULL) ON CONFLICT DO NOTHING`,
            key,
          )
        : await client.query(
            `UPDATE training_drafts SET content = NULL, version = version + 1, updated_at = now()
         WHERE space_id = $1 AND created_by = $2 AND request_id = $3 AND version = $4 AND content IS NOT NULL`,
            [...key, body.draftVersion],
          );
    if (consumed.rowCount !== 1) {
      await client.query('ROLLBACK');
      return { path: undefined, created: false, conflict: true };
    }
    if (staged.length) {
      const activated = await client.query(
        `UPDATE files SET pending_until=NULL WHERE space_id=$1 AND id=ANY($2::uuid[]) AND pending_until>now()`,
        [spaceId, staged.map((p) => p.file.id)],
      );
      if (activated.rowCount !== staged.length)
        throw new DocumentError('A media upload expired. Retry publication.');
    }
    const items = [];
    for (const [i, { title, markdown, note, recall }] of body.lessons.entries()) {
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO pages (space_id, title, markdown, content, created_by)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [spaceId, title, markdown, content[i], userId],
      );
      items.push({ pageId: rows[0].id, note, recall });
    }
    for (const [i, { markdown }] of body.lessons.entries()) {
      if (markdown.includes('[[')) {
        await syncLinks(
          items[i].pageId,
          spaceId,
          markdown,
          async (sql, params) => (await client.query(sql, params)).rows,
        );
      }
    }
    const {
      rows: [path],
    } = await client.query(
      `INSERT INTO learning_paths (space_id, title, description, items) VALUES ($1, $2, $3, $4) RETURNING *`,
      [spaceId, body.title, body.description, JSON.stringify(items)],
    );
    await attachPractice(client,spaceId,userId,path.id,items.map(i=>i.pageId),practice);
    await client.query(
      'UPDATE training_imports SET path_id = $4 WHERE space_id = $1 AND created_by = $2 AND request_id = $3',
      [...key, path.id],
    );
    // A lost COMMIT response could mean the files are already visible.
    // Leave any remaining hidden reservations to the expiry cleanup.
    staged.length = 0;
    practice.length = 0;
    await client.query('COMMIT');
    return { path, created: true };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function importTraining(spaceId: string, userId: string, body: Training, transfer?:Transfer) {
  const result = await createTraining(spaceId, userId, body,transfer);
  if (result.created) {
    const { path } = result;
    bus.publish({ spaceId, type: 'page_created', payload: { pageId: path.items[0].pageId } });
    void recordActivity(spaceId, userId, 'training_imported', { pathId: path.id, lessons: path.items.length,
      ...(transfer && { practiceDrafts:transfer.activities.length }) });
  }
  return result;
}

export async function trainingRoutes(app: FastifyInstance) {
  app.get<{ Params: Params & { pathId: string; editionId: string } }>(
    '/spaces/:spaceId/training/paths/:pathId/editions/:editionId/package',
    async (req, reply) => {
      const { spaceId, pathId, editionId } = req.params;
      if (![spaceId, pathId, editionId].every((value) => z.string().uuid().safeParse(value).success))
        return reply.code(400).send({ error: 'Invalid course or edition.' });
      if (!(await requireSpace(req, reply, spaceId))) return;
      if (!(await requireSurface(reply, spaceId, 'paths'))) return;
      reply.header('Cache-Control', 'private, no-store');
      const options=z.object({version:z.enum(['1','2']).default('1'),review:z.string().regex(/^[a-f0-9]{64}$/).optional()})
        .safeParse(req.query);
      if (!options.success) return reply.code(400).send({error:'Unknown course package version.'});
      if (options.data.version==='2') {
        if (!await requireSpace(req,reply,spaceId,'editor','training') || !await requireSpace(req,reply,spaceId,'editor','h5p')) return;
        try {
          const file=await authorPackage(spaceId,pathId,editionId,req.user!);
          if (!file) return reply.code(404).send({error:'Course or edition not found.'});
          if (!options.data.review) return file.summary;
          if (options.data.review!==file.summary.review || file.summary.issues.length)
            return reply.code(409).send({error:'Review the current draft placements and library requirements before export.'});
          const data=await file.build();
          return reply.type('application/zip').header('Content-Disposition','attachment; filename="edition-'+file.number+'-practice.zip"').send(data);
        } catch (error) {
          return reply.code(400).send({error:error instanceof DocumentError ? error.message :
            'A practice draft or local media file is unavailable. Check the attached activities in H5P Studio.'});
        }
      }
      try {
        const file = await exportPackage(spaceId, pathId, editionId);
        if (!file) return reply.code(404).send({ error: 'Course or edition not found.' });
        return reply
          .type('application/zip')
          .header('Content-Disposition', `attachment; filename="edition-${file.number}.zip"`)
          .send(file.data);
      } catch (error) {
        if (error instanceof DocumentError) return reply.code(400).send({ error: error.message });
        throw error;
      }
    },
  );

  app.post<{ Params: Params }>('/spaces/:spaceId/training/preview', async (req, reply) => {
    const { spaceId } = req.params;
    if (!(await requireSpace(req, reply, spaceId, 'editor', 'training'))) return;
    if (!(await requireSurface(reply, spaceId, 'paths'))) return;
    if (!req.isMultipart()) return reply.code(400).send({ error: 'Choose a document.' });
    try {
      reply.header('Cache-Control', 'private, no-store');
      const file = await readUpload(req, 36);
      if (/\.zip$/i.test(file.filename)) {
        const {preview,practice}=readCourseUpload(file);
        if (!practice) return preview;
        if (!await requireSpace(req,reply,spaceId,'editor','h5p')) return;
        const summary=await describePractice(spaceId,req.user!,practice);
        return {...preview,practice:{...summary,review:digest(file.data)}};
      }
      if (file.data.length > 10 * 1024 * 1024)
        return reply.code(413).send({ error: 'Choose a document no larger than 10 MiB.' });
      if (/\.json$/i.test(file.filename)) return readCourseFile(file);
      const preview = await previewDocument(file, { rich: true });
      if (preview.assets?.length || preview.lessons.some(lesson => lesson.content)) prepareRichLessons(preview.lessons, preview.assets);
      return preview;
    } catch (error) {
      if (error instanceof app.multipartErrors.RequestFileTooLargeError) {
        return reply.code(413).send({ error: 'Choose a document up to 10 MiB or a course ZIP up to 36 MiB.' });
      }
      return reply
        .code(400)
        .send({ error: error instanceof DocumentError ? error.message : 'Upload one readable document.' });
    }
  });

  // Recheck the exact bytes reviewed, the new workspace and installed libraries.
  // Raw H5P parameters never enter the ordinary draft or generation endpoints.
  app.post<{Params:Params}>('/spaces/:spaceId/training/import-package',async (req,reply)=>{
    const {spaceId}=req.params;
    if (!await requireSpace(req,reply,spaceId,'editor','training') ||
        !await requireSpace(req,reply,spaceId,'editor','h5p') || !await requireSurface(reply,spaceId,'paths')) return;
    reply.header('Cache-Control','private, no-store');
    const input=z.object({requestId:z.string().uuid(),review:z.string().regex(/^[a-f0-9]{64}$/),version:z.literal('2')}).safeParse(req.query);
    if (!input.success || !req.isMultipart()) return reply.code(400).send({error:'Review a version 2 course ZIP before importing.'});
    try {
      const file=await readUpload(req,36);
      if (input.data.review!==digest(file.data)) return reply.code(409).send({error:'The ZIP changed. Review it again.'});
      const {preview,practice}=readCourseUpload(file);
      if (!practice) throw new DocumentError('Use the standard course import for this file.');
      if ((preview.assets?.length || practice.assets.length) && !await requireSpace(req,reply,spaceId,'editor','files')) return;
      const {warnings,...course}=preview;
      const result=await importTraining(spaceId,req.user!.id,{...course,requestId:input.data.requestId},
        {...practice,user:req.user!,digest:input.data.review});
      if (!result.path) return reply.code(409).send({error:'Import ID already used. Check the destination path.'});
      return {path:result.path,practiceDrafts:practice.activities.length};
    } catch (error) {
      if (error instanceof app.multipartErrors.RequestFileTooLargeError) return reply.code(413).send({error:'Choose a course ZIP up to 36 MiB.'});
      if (error instanceof DocumentError) return reply.code(400).send({error:error.message});
      throw error;
    }
  });

  app.post<{ Params: Params }>(
    '/spaces/:spaceId/training/import',
    { bodyLimit: importBytes },
    async (req, reply) => {
      const { spaceId } = req.params;
      if (!(await requireSpace(req, reply, spaceId, 'editor', 'training'))) return;
      if (!(await requireSurface(reply, spaceId, 'paths'))) return;
      const parsed = importSchema.safeParse(req.body);
      if (!parsed.success || JSON.stringify(parsed.data).includes('\\u0000')) {
        return reply.code(400).send({ error: 'Check the path title, lessons and recall questions.' });
      }
      if (parsed.data.assets?.length && !(await requireSpace(req, reply, spaceId, 'editor', 'files'))) return;
      let result;
      try {
        result = await importTraining(spaceId, req.user!.id, parsed.data);
      } catch (error) {
        if (error instanceof DocumentError) return reply.code(400).send({ error: error.message });
        throw error;
      }
      if (result.conflict)
        return reply
          .code(409)
          .send({ error: 'This draft changed or was deleted. Check your saved drafts before continuing.' });
      const { path } = result;
      if (!path)
        return reply
          .code(409)
          .send({ error: 'This import already finished. Check Learning Paths before starting another.' });
      if (!parsed.data.activity) return { path };
      // A missing library or unsuitable source must never lose a successful import.
      try {
        const game = await createTrainingActivity(spaceId, req.user!, {
          requestId: parsed.data.requestId,
          pathId: path.id,
          type: parsed.data.activity,
        });
        return { path, game };
      } catch (error) {
        req.log.warn(
          { pathId: path.id, status: error instanceof StudioError ? error.statusCode : 500 },
          'Training game unavailable',
        );
        return {
          path,
          gameError:
            error instanceof StudioError && error.statusCode < 500
              ? error.message
              : 'Could not prepare the game. Try again from the learning path.',
        };
      }
    },
  );
}
