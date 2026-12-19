import { presentedSession } from '../auth/session.js';
import type { FastifyInstance } from 'fastify';
import { requireUser } from '../lib/http.js';
import { CanvasError, readCanvas, saveCanvas } from './service.js';

export async function canvasRoutes(app: FastifyInstance) {
  app.route<{ Params: { spaceId: string } }>({
    method: ['GET', 'PUT'], url: '/spaces/:spaceId/canvas', bodyLimit: 1024 * 1024 + 1024,
    async handler(req, reply) {
      reply.header('Cache-Control', 'private, no-store');
      const user = await requireUser(req, reply);
      if (!user) return;
      const { spaceId } = req.params;
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(spaceId))
        return reply.code(400).send({ error: 'Invalid workspace ID.' });
      const actor = { spaceId, userId: user.id, interactive: presentedSession(req)?.userId === user.id };
      try {
        return req.method === 'PUT' ? await saveCanvas(actor, req.body) : await readCanvas(actor);
      } catch (error) {
        if (error instanceof CanvasError) return reply.code(error.status).send({ error: error.message });
        throw error;
      }
    },
  });
}
