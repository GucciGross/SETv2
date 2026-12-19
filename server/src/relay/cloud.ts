import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { presentedSession } from '../auth/session.js';
import { one, q } from '../db.js';
import { tx } from '../operations/core.js';
import { digest, domain, hex, origin, secret, validDomain } from './shared.js';
import { createEdge } from './edge.js';

export function cloudRelay(app: FastifyInstance) {
  const available = process.env.SET_RELAY_EDGE === '1';
  const account = (req: FastifyRequest) => req.headers.authorization && presentedSession(req)?.userId;
  app.get('/relay/status', async (_req, reply) => {
    reply.header('Cache-Control', 'no-store');
    return { available, domain: available ? domain : null };
  });
  app.get('/relay', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const id = account(req);
    if (!id) return reply.code(401).send();
    const links = await q(
      'SELECT route,created,seen FROM relay_links WHERE account=$1 ORDER BY created DESC',
      [id],
    );
    return { available, links: links.map((link) => ({ ...link, url: origin(link.route) })) };
  });
  app.delete('/relay/:route', async (req, reply) => {
    const id = account(req);
    if (!id) return reply.code(401).send();
    await q('DELETE FROM relay_links WHERE route=$1 AND account=$2', [(req.params as any).route, id]);
    return { ok: true };
  });
  if (!available) return;
  if (!validDomain) throw Error('Set a dedicated SET_RELAY_DOMAIN for Cloud Relay.');
  app.post('/relay/code', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const id = account(req);
    if (!id) return reply.code(401).send();
    const code = secret();
    await q(
      `INSERT INTO relay_claims VALUES($1,$2,now()+interval '10 minutes')
      ON CONFLICT(account) DO UPDATE SET digest=excluded.digest,expires=excluded.expires`,
      [id, digest(code)],
    );
    return { code };
  });
  app.post('/relay/claim', { bodyLimit: 512 }, async (req, reply) => {
    const input = z.object({ code: hex, keyHash: hex }).strict().safeParse(req.body);
    if (!input.success) return reply.code(400).send();
    const { code, keyHash } = input.data;
    const route = keyHash.slice(0, 32);
    const claimed = await tx(async (db) => {
      const {
        rows: [row],
      } = await db.query('DELETE FROM relay_claims WHERE digest=$1 AND expires>now() RETURNING account', [
        digest(code),
      ]);
      if (!row) return false;
      await db.query('INSERT INTO relay_links(route,account,digest) VALUES($1,$2,$3)', [
        route,
        row.account,
        keyHash,
      ]);
      return true;
    });
    if (!claimed) return reply.code(403).send();
    return { url: origin(route) };
  });
  app.post('/relay/release', { bodyLimit: 512 }, async (req, reply) => {
    const key = req.headers.authorization?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
    if (!key) return reply.code(401).send();
    await q('DELETE FROM relay_links WHERE digest=$1', [digest(key)]);
    return { ok: true };
  });
  // Separate origin and listener. No Cloud API, session cookies or login routes here.
  const edge = createEdge(async (route, key) => {
    if (key)
      return !!(await one(
        `UPDATE relay_links SET seen=now()
      WHERE route=$1 AND digest=$2 RETURNING route`,
        [route, digest(key)],
      ));
    return !!(await one('SELECT 1 FROM relay_links WHERE route=$1', [route]));
  });
  app.addHook('onReady', async () => {
    await edge.listen({ host: '0.0.0.0', port: 8790 });
  });
  app.addHook('onClose', async () => {
    await edge.close();
  });
}
