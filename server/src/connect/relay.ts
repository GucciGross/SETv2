// Standalone process. Only opaque packets and short-lived delivery IDs cross the relay.
import Fastify, { type FastifyReply } from 'fastify';
import { createHash, randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';

export function createRelay(routes: string[]) {
  if (!routes.length || routes.some((id) => !/^[a-f0-9]{64}$/.test(id)))
    throw Error('Supply SHA-256 route IDs for approved connectors.');
  const app = Fastify({ bodyLimit: 16 * 1024 * 1024, requestTimeout: 25000, logger: false });
  const lanes = new Map(
    routes.map((route) => [route, { polls: new Set<FastifyReply>(), jobs: new Map<string, FastifyReply>() }]),
  );
  function wait(reply: FastifyReply, remove: () => void, ms: number, status: number) {
    const timer = setTimeout(() => {
      remove();
      if (!reply.sent) reply.code(status).send();
    }, ms);
    const done = () => {
      clearTimeout(timer);
      remove();
    };
    reply.raw.once('finish', done);
    reply.raw.once('close', done);
  }
  app.addHook('onRequest', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    if (req.headers.origin) return reply.code(403).send();
  });
  app.get('/health', async () => ({ ok: true }));
  app.post('/v1/r/:route', (req, reply) => {
    const lane = lanes.get((req.params as any).route);
    const poll = lane?.polls.values().next().value;
    if (!lane || !poll || lane.jobs.size >= 8) return reply.code(503).send();
    lane.polls.delete(poll);
    const id = randomUUID();
    lane.jobs.set(id, reply);
    wait(reply, () => lane.jobs.delete(id), 22000, 504);
    poll.send({ id, packet: req.body });
  });
  for (const action of ['poll', 'reply']) {
    app.post('/v1/' + action, (req, reply) => {
      const token = req.headers.authorization?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
      const lane = token && lanes.get(createHash('sha256').update(token).digest('hex'));
      if (!lane) return reply.code(403).send();
      if (action === 'poll') {
        if (lane.polls.size >= 6) return reply.code(429).send();
        lane.polls.add(reply);
        wait(reply, () => lane.polls.delete(reply), 18000, 204);
        return;
      }
      const body = req.body as any;
      const job = lane.jobs.get(body?.id);
      if (!job) return reply.code(404).send();
      lane.jobs.delete(body.id);
      if (body.response) job.send(body.response);
      else job.code(400).send();
      return reply.code(204).send();
    });
  }
  return app;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const app = createRelay((process.env.SET_CONNECT_ROUTES || '').split(',').map((s) => s.trim()));
  await app.listen({ port: 8787, host: process.env.SET_RELAY_BIND || '127.0.0.1' });
}
