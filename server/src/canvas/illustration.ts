import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { presentedSession } from '../auth/session.js';
import { uploadOnce } from '../files/history.js';
import { matchesMedia } from '../learning/trainingSchema.js';
import { requireSpace } from '../lib/http.js';
import { requireSurface } from '../surfaces.js';

const request = z.strictObject({
  requestId: z.string().uuid(),
  version: z.coerce.number().int().positive().max(2147483647),
  frameId: z.string().uuid().toLowerCase().optional(),
});

// The author supplies the raster and chooses its source. We verify the file
// bounds and the source identity, not the artistic contents of the pixels.
export function illustrationRoutes(app: FastifyInstance) {
  app.post<{ Params: { spaceId: string } }>('/spaces/:spaceId/canvas/artwork', async (req, reply) => {
    const { spaceId } = req.params;
    if (!(await requireSpace(req, reply, spaceId, 'editor', 'files'))) return;
    if (presentedSession(req)?.userId !== req.user!.id)
      return reply.code(403).send({ error: 'Use your personal session to insert a drawing.' });
    if (!(await requireSurface(reply, spaceId, 'canvas'))) return;
    const query = request.safeParse(req.query);
    if (!query.success) return reply.code(400).send({ error: 'Choose a saved canvas version.' });
    const { version, frameId, requestId } = query.data;
    const file = await req.file({ limits: { files: 1, fileSize: 20 * 1024 * 1024 } });
    if (!file || file.mimetype !== 'image/png') return reply.code(400).send({ error: 'Choose a PNG image.' });
    const data = await file.toBuffer();
    if (
      file.file.truncated ||
      data.length < 33 ||
      !matchesMedia(data, 'image/png') ||
      data.toString('ascii', 12, 16) !== 'IHDR' ||
      ![data.readUInt32BE(16), data.readUInt32BE(20)].every((n) => n > 0 && n <= 4096)
    )
      return reply.code(422).send({ error: 'Choose a PNG up to 4096 pixels per side.' });
    const name = 'Canvas v' + version + (frameId ? ' · ' + frameId.slice(0, 8) : '') + '.png';
    const image = await uploadOnce(
      spaceId,
      req.user!.id,
      requestId,
      { name, mime: 'image/png', data },
      { version, frameId },
    );
    return { image };
  });
}
