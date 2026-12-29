import { Readable } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import { presentedSession, sessionActive } from '../auth/session.js';
import { delegatedUser } from '../lib/delegation.js';
import { getRole, requireSpace } from '../lib/http.js';
import { hasGrant } from '../spaces/permissions.js';
import { search, timeWindow } from './model.js';
import { exportMatches } from './read.js';

const filters = search.omit({ limit: true, offset: true });
// A cursor reserves one of the server's twenty clients. Leave room for
// authorization checks and interactive requests while large files download.
const active = new Set<string>();

export async function memoryExportRoutes(app: FastifyInstance) {
  app.post('/spaces/:spaceId/observations/export', async (req, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    const { spaceId } = req.params as { spaceId: string };
    const role = await requireSpace(req, reply, spaceId, 'viewer', 'export');
    if (!role) return;
    const userId = req.user!.id;
    const session = presentedSession(req);
    if (
      !session ||
      session.userId !== userId ||
      delegatedUser(req) ||
      !(await hasGrant(spaceId, userId, 'export'))
    )
      return reply.code(403).send({ error: 'Sign in with export permission to download memory.' });
    const parsed = filters.safeParse(req.body);
    if (!parsed.success || !timeWindow(parsed.data.since, parsed.data.until))
      return reply.code(400).send({ error: 'Check the memory filters and the date range.' });
    if (active.has(userId) || active.size >= 4)
      return reply.code(429).send({ error: 'Memory exports are busy. Try again shortly.' });
    const permitted = async () =>
      (await sessionActive(session)) &&
      (await getRole(userId, spaceId, 'export')) === role &&
      (await hasGrant(spaceId, userId, 'export'));
    const rows = exportMatches(
      { personal: true, userId, spaceId, role },
      { ...parsed.data, offset: 0, limit: 50 },
      permitted,
    );
    const stream = Readable.from(rows, { objectMode: false });
    active.add(userId);
    stream.once('close', () => active.delete(userId));
    reply.header('Content-Disposition', 'attachment; filename="set-memory.json"');
    return reply.type('application/json').send(stream);
  });
}
