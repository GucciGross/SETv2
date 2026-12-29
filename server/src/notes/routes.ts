import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { presentedSession, sessionActive } from '../auth/session.js';
import { delegatedUser } from '../lib/delegation.js';
import { getRole, requireSpace } from '../lib/http.js';
import { readAttachment } from '../files/storage.js';
import { conflict } from '../pages/history.js';
import { createPage } from '../pages/routes.js';
import { human } from '../mcp/personal.js';
import { listExcerpts } from './excerpts.js';
import { hasGrant, type Permission } from '../spaces/permissions.js';
import { maxBytes, maxFile } from './archive.js';
import { create, edit, excerpt, folder, uuid, validText } from './model.js';
import {
  agentAccess,
  changeAccess,
  grant,
  listNotes,
  newNote,
  notesChanged,
  noteHistory,
  readNote,
  saveNote,
} from './service.js';
import { advance, indexStatus, meaning, setIndex } from './related.js';
import { attachFile, importNotes, preview, privateAsset } from './transfer.js';
import { exportNotes } from './export.js';
import { imports, reviewImport, undoRequest } from './undoImport.js';

const root = '/spaces/:spaceId/notes';
const offset = z.coerce.number().int().min(0).max(1000000).default(0);
const page = z.object({ offset, search: validText(200).default(''), trashed: z.enum(['0', '1']).optional() });
const access = z.object({ agentId: uuid, expected: grant, permission: grant }).strict();
const versions = z.object({ offset, version: uuid.optional() });
const transfer = z
  .object({
    folder: folder.default(''),
    collisions: z.enum(['skip','copy']).default('skip'),
    requestId: uuid.optional(),
    digest: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
  })
  .strict()
  .refine((v) => !!v.requestId === !!v.digest);

function checked<T extends z.ZodTypeAny>(schema: T, raw: unknown): z.output<T> {
  const value = schema.safeParse(raw);
  if (!value.success)
    conflict('Check the note field ' + (value.error.issues[0]?.path.join('.') || 'details') + '.', 400);
  return value.data;
}
async function session(req: FastifyRequest, reply: FastifyReply, write?: Permission) {
  const { spaceId, id } = checked(z.object({ spaceId: uuid, id: uuid.optional() }), req.params);
  if (!(await requireSpace(req, reply, spaceId, write ? 'editor' : 'viewer', write))) return;
  const userId = req.user!.id;
  if (delegatedUser(req) || presentedSession(req)?.userId !== userId)
    conflict('Sign in to open your private notes.', 403);
  return { spaceId, userId, id };
}

export async function noteRoutes(app: FastifyInstance) {
  app.addHook('onRequest', async (_, reply) => {
    reply.header('Cache-Control', 'private, no-store');
  });
  app.setErrorHandler((error, req, reply) => {
    if (error.statusCode && error.statusCode < 500)
      return reply.code(error.statusCode).send({
        error: error.statusCode === 413 ? 'File or note too large. Try a smaller one.' : error.message,
      });
    req.log.error({ code: error.code }, 'Private notes request failed');
    return reply.code(500).send({ error: 'Could not confirm this request. Reopen Notes or retry.' });
  });
  app.get(root, async (req, reply) => {
    const owner = await session(req, reply);
    if (!owner) return;
    const { offset, search, trashed } = checked(page, req.query);
    return listNotes(owner, search.trim(), offset, trashed === '1');
  });
  // Keep private search terms out of browser history and proxy request logs.
  app.post(root + '/search', async (req, reply) => {
    const owner = await session(req, reply);
    if (!owner) return;
    const { search, offset, trashed } = checked(page, req.body);
    return listNotes(owner, search.trim(), offset, trashed === '1');
  });
  app.get(root + '/similarity', async (req, reply) => {
    const owner = await session(req, reply);
    if (owner) return indexStatus(owner);
  });
  app.put(root + '/similarity', async (req, reply) => {
    const owner = await session(req, reply);
    if (!owner) return;
    const { expected, enabled } = checked(
      z.strictObject({ expected: uuid.nullable(), enabled: z.boolean() }),
      req.body,
    );
    return setIndex(owner, expected, enabled);
  });
  app.post(root + '/similarity/advance', async (req, reply) => {
    const owner = await session(req, reply);
    if (owner) return advance(owner, checked(z.strictObject({ indexId: uuid }), req.body).indexId);
  });
  app.post(root + '/similarity', async (req, reply) => {
    const owner = await session(req, reply);
    if (!owner) return;
    const { indexId, query } = checked(
      z.strictObject({ indexId: uuid, query: validText(200).refine((q) => q.trim().length >= 2) }),
      req.body,
    );
    return meaning(owner, indexId, query.trim());
  });
  app.post(root, { bodyLimit: 2 * 1024 * 1024 }, async (req, reply) => {
    const owner = await session(req, reply, 'drafts');
    if (owner) return { note: await newNote(owner, checked(create, req.body)) };
  });
  app.get(root + '/:id', async (req, reply) => {
    const owner = await session(req, reply);
    if (owner) return { note: await readNote(owner, owner.id!) };
  });
  app.patch(root + '/:id', { bodyLimit: 2 * 1024 * 1024 }, async (req, reply) => {
    const owner = await session(req, reply, 'drafts');
    if (owner) return { note: await saveNote(owner, owner.id!, checked(edit, req.body)) };
  });
  app.get(root + '/:id/history', async (req, reply) => {
    const owner = await session(req, reply);
    if (!owner) return;
    const { version, offset } = checked(versions, req.query);
    return noteHistory(owner, owner.id!, version, offset);
  });
  app.get(root + '/:id/excerpts', async (req, reply) => {
    const owner = await session(req, reply);
    if (!owner) return;
    if (!human(req)) conflict('Sign in to check the excerpts from your note.', 403);
    return listExcerpts(owner, owner.id!, checked(z.strictObject({ offset }), req.query).offset);
  });
  app.post(root + '/:id/excerpts', async (req, reply) => {
    const owner = await session(req, reply, 'pages');
    if (!owner) return;
    if (!human(req) || !await hasGrant(owner.spaceId, owner.userId, 'drafts'))
      conflict('Sign in with permission to write notes and pages.', 403);
    const { title, passage, baseId, requestId } = checked(excerpt, req.body);
    const page = await createPage({ spaceId: owner.spaceId, title, markdown: passage, requestId },
      owner.userId, { noteId: owner.id!, baseId });
    return { pageId: page.id, pageRevision: page.history_id, requestId };
  });
  app.get(root + '/:id/access', async (req, reply) => {
    const owner = await session(req, reply);
    if (owner) return agentAccess(owner, owner.id!);
  });
  app.put(root + '/:id/access', async (req, reply) => {
    const owner = await session(req, reply);
    if (!owner) return;
    const { agentId, expected, permission } = checked(access, req.body);
    if (
      permission !== 'none' &&
      (!(await hasGrant(owner.spaceId, owner.userId, 'drafts')) ||
        !(await hasGrant(owner.spaceId, owner.userId, 'mcpUse')))
    )
      conflict('Check your draft and connection permissions.', 403);
    const receipt = await changeAccess(owner, owner.id!, agentId, expected, permission);
    notesChanged(owner);
    return receipt;
  });
  async function importer(req: FastifyRequest, reply: FastifyReply) {
    const owner = await session(req, reply, 'drafts');
    if (!owner) return;
    if (!(await hasGrant(owner.spaceId, owner.userId, 'imports'))) conflict('You need import permission.', 403);
    return owner;
  }
  app.get(root + '/imports', async (req, reply) => {
    const owner = await importer(req,reply);
    if (owner) return imports(owner, checked(z.strictObject({ offset }),req.query).offset);
  });
  app.get(root + '/imports/:id', async (req, reply) => {
    const owner = await importer(req,reply);
    if (owner) return reviewImport(owner,owner.id!);
  });
  app.post(root + '/imports/:id/undo', async (req, reply) => {
    const owner = await importer(req,reply);
    if (!owner) return;
    const receipt = await reviewImport(owner, owner.id!, checked(undoRequest,req.body));
    notesChanged(owner);
    return receipt;
  });
  app.post(root + '/import', async (req, reply) => {
    const owner = await importer(req,reply);
    if (!owner) return;
    const file = await req.file({ limits: { fileSize: maxBytes, files: 1, fields: 4 } });
    if (!file) conflict('Choose Markdown, CSV or a ZIP.', 400);
    const bytes = await file.toBuffer();
    const fields = checked(
      transfer,
      Object.fromEntries(
        Object.entries(file.fields).flatMap(([k, f]) =>
          f && !Array.isArray(f) && f.type === 'field' ? [[k, f.value]] : [],
        ),
      ),
    );
    const copy = fields.collisions === 'copy';
    if (!fields.requestId || !fields.digest) return preview(owner, file.filename, bytes, fields.folder,copy);
    const receipt = await importNotes(
      owner,
      file.filename,
      bytes,
      fields.folder,
      fields.requestId,
      fields.digest,
      await hasGrant(owner.spaceId, owner.userId, 'files'),
      copy,
    );
    notesChanged(owner);
    return receipt;
  });
  const download = async (req: FastifyRequest, reply: FastifyReply) => {
    const owner = await session(req, reply);
    if (!owner) return;
    const auth = presentedSession(req)!;
    if (!(await hasGrant(owner.spaceId, owner.userId, 'export'))) conflict('You need export permission.', 403);
    const scope =
      req.method === 'POST'
        ? checked(z.object({ folder }).strict(), req.body)
        : checked(z.object({ id: uuid.optional() }).strict(), req.query);
    const data = await exportNotes(
      owner,
      scope,
      async () =>
        (await sessionActive(auth)) &&
        !!(await getRole(owner.userId, owner.spaceId, 'export')) &&
        (await hasGrant(owner.spaceId, owner.userId, 'export')),
    );
    return reply
      .type('application/zip')
      .header('Content-Disposition', 'attachment; filename="SET-notes.zip"')
      .send(data);
  };
  app.get(root + '/export', download);
  app.post(root + '/export', download);
  for (const kind of ['image', 'attachment'] as const)
    app.post(root + '/' + kind, async (req, reply) => {
      const owner = await session(req, reply, 'drafts');
      if (!owner) return;
      if (!(await hasGrant(owner.spaceId, owner.userId, 'files')))
        conflict('You need file upload permission.', 403);
      const file = await req.file({ limits: { fileSize: maxFile, files: 1 } });
      if (!file) conflict('Choose a file.', 400);
      const key = checked(uuid.optional(), req.headers['idempotency-key']);
      return attachFile(owner, file.filename, await file.toBuffer(), kind, key);
    });
  app.get('/files/notes/:id', async (req, reply) => {
    const user = presentedSession(req);
    if (!user || delegatedUser(req)) return reply.code(401).send({ error: 'Sign in to view this attachment.' });
    const file = await privateAsset(user.userId, checked(uuid, (req.params as { id: string }).id));
    if (!file || !(await getRole(user.userId, file.spaceId)))
      return reply.code(404).send({ error: 'Attachment unavailable.' });
    reply
      .header('Vary', 'Cookie, Authorization')
      .header('X-Content-Type-Options', 'nosniff')
      .header('Content-Security-Policy', "default-src 'none'; sandbox")
      .header('Cross-Origin-Resource-Policy', 'same-origin');
    if (!file.mime.startsWith('image/'))
      reply.header('Content-Disposition', "attachment; filename*=UTF-8''" + encodeURIComponent(file.name));
    return reply.type(file.mime).send(await readAttachment(file));
  });
}
