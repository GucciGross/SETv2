import type { FastifyInstance } from 'fastify';
import path from 'node:path';
import { z } from 'zod';
import { q } from '../db.js';
import { requireSpace } from '../lib/http.js';
import { fileHistoryRoutes, uploadOnce } from './history.js';
import { completeUpload, saveAttachment, startUpload, storageCapabilities } from './attachments.js';

const MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf', '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json',
};

const upload = z.object({
  name: z.string().trim().min(1).max(255).regex(/^[^\x00-\x1f\x7f]+$/),
  mime: z.string().max(128).regex(/^[a-z0-9.+_-]+\/[a-z0-9.+_-]+$/i).default('application/octet-stream'),
  size: z.number().int().positive().max(100 * 1024 * 1024),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();

/** Upload/list stay space-scoped; reads are authorized by files/access.ts. */
export async function fileRoutes(app: FastifyInstance) {
  fileHistoryRoutes(app);
  (await import('./indexing.js')).indexRoutes(app);
  app.get('/spaces/:spaceId/files/storage', async (req, reply) => {
    const { spaceId } = req.params as { spaceId: string };
    if (!(await requireSpace(req, reply, spaceId, 'editor', 'files'))) return;
    return storageCapabilities(spaceId);
  });
  app.post('/spaces/:spaceId/files/uploads', async (req, reply) => {
    const { spaceId } = req.params as { spaceId: string };
    if (!(await requireSpace(req, reply, spaceId, 'editor', 'files'))) return;
    const parsed = upload.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid file name, MIME type, size or SHA-256 digest.' });
    reply.header('Cache-Control', 'private, no-store');
    return startUpload(spaceId, req.user!.id, parsed.data);
  });
  app.post('/spaces/:spaceId/files/uploads/:id/complete', async (req, reply) => {
    const { spaceId, id } = req.params as { spaceId: string; id: string };
    if (!(await requireSpace(req, reply, spaceId, 'editor', 'files'))) return;
    if (!z.string().uuid().safeParse(id).success) return reply.code(400).send({ error: 'Invalid upload ID' });
    return { files: [await completeUpload(spaceId, req.user!.id, id)] };
  });
  app.post('/spaces/:spaceId/files', async (req, reply) => {
    const spaceId = (req.params as any).spaceId;
    if (!(await requireSpace(req, reply, spaceId, 'editor', 'files'))) return;
    const files = req.files ? await req.files() : [];
    const parsed = z.object({ requestId: z.string().uuid().toLowerCase().optional() }).safeParse({
      requestId: req.headers['idempotency-key'] ?? (req.query as any).requestId,
    });
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid retry key.' });
    let single: { name: string; mime: string; data: Buffer } | undefined;
    const created: any[] = [];
    for await (const file of files) {
      const buf = await file.toBuffer();
      if (file.file.truncated) return reply.code(413).send({ error: 'Attachment too large.' });
      const ext = path.extname(file.filename).toLowerCase() || '';
      const mime = file.mimetype || MIME_BY_EXT[ext] || 'application/octet-stream';
      if (parsed.data.requestId) {
        if (single) return reply.code(400).send({ error: 'Use one file per retry key.' });
        let name = file.filename;
        // Expo percent-encodes multipart filenames. A browser can send literal
        // percent signs, so decode only an explicitly marked mobile upload.
        if (req.headers['x-set-filename-encoding'] === 'percent') {
          try {
            name = decodeURIComponent(name);
          } catch {
            return reply.code(400).send({ error: 'Invalid filename encoding.' });
          }
          const checked = upload.shape.name.safeParse(name);
          if (!checked.success || /[/\\]/.test(checked.data) || checked.data === '.' || checked.data === '..')
            return reply.code(400).send({ error: 'Invalid filename.' });
          name = checked.data;
        }
        single = { name, mime, data: buf };
      } else created.push(await saveAttachment(spaceId, file.filename, mime, buf));
    }
    if (single && parsed.data.requestId)
      created.push(await uploadOnce(spaceId,req.user!.id,parsed.data.requestId,single));
    return { files: created };
  });
  app.get('/spaces/:spaceId/files', async (req, reply) => {
    const spaceId = (req.params as any).spaceId;
    if (!(await requireSpace(req, reply, spaceId))) return;
    const rows = await q(`SELECT f.id,f.name,f.mime,f.size_bytes,f.created_at,h.id AS series_id,h.history_id
      FROM file_heads h JOIN files f ON f.id=h.current_id AND f.space_id=h.space_id
      WHERE f.space_id=$1 AND f.pending_until IS NULL ORDER BY f.created_at DESC LIMIT 100`, [spaceId]);
    return { files: rows };
  });
}
