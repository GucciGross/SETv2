import { issueDevice } from './oauth.js';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { presentedSession } from '../auth/session.js';
import { one, q } from '../db.js';
import { config } from '../config.js';
import { requireSpace, getRole } from '../lib/http.js';
import { delegatedUser } from '../lib/delegation.js';
import { hasGrant } from '../spaces/permissions.js';
import { tx } from '../operations/core.js';
import { startRelay } from '../connect/relay-client.js';
import {
  channels,
  cloud,
  connector,
  digest,
  domain,
  enabled,
  grants,
  hex,
  origin,
  record,
  revoked,
} from './shared.js';
import { dispatch } from './dispatch.js';

const base = '/spaces/:spaceId/relay';
type Link = { space_id: string; route: string; seed: string; domain: string; cloud: string };
const active = (row: Link) =>
  enabled &&
  row.domain === domain &&
  row.cloud === cloud &&
  digest(connector(row.seed)).slice(0, 32) === row.route;
async function personal(
  req: FastifyRequest,
  reply: FastifyReply,
  mode: 'owner' | 'manage' | 'user' = 'user',
) {
  reply.header('Cache-Control', 'no-store');
  const session = presentedSession(req);
  if (!session || delegatedUser(req) || !req.headers.authorization?.startsWith('Bearer ')) {
    reply.code(401).send({ error: 'Sign in directly to manage remote access.' });
    return;
  }
  const { spaceId: space } = req.params as { spaceId: string };
  const role = await requireSpace(req, reply, space, mode === 'owner' ? 'owner' : 'viewer');
  if (!role) return;
  const manage = role === 'owner' || (await hasGrant(space, session.userId, 'relayManage'));
  if (mode === 'manage' && !manage) {
    reply.code(403).send({ error: 'Requires remote access management.' });
    return;
  }
  return { space, role, manage, user: session.userId, version: session.version };
}
const post = (path: string, data: object, key?: string) =>
  fetch(cloud + '/api/relay/' + path, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
    headers: { 'content-type': 'application/json', ...(key ? { authorization: 'Bearer ' + key } : {}) },
    body: JSON.stringify(data),
  });
export function localRelay(app: FastifyInstance, mobile: (body: unknown, space: string) => Promise<unknown>) {
  const clients = new Map<string, ReturnType<typeof startRelay>>();
  function start(link: Link) {
    if (!active(link) || clients.has(link.route)) return;
    const { space_id: space, route } = link;
    const client = startRelay(
      async (packet) => {
        try {
          return await dispatch(app, space, route, packet, mobile);
        } catch (error) {
          const code = error instanceof z.ZodError ? 400 : (error as any)?.status;
          return {
            status: [400, 403, 404, 409].includes(code) ? code : 503,
            data: { error: 'Request failed. Refresh before trying again.' },
          };
        }
      },
      { url: origin(route), token: connector(link.seed), route },
      () => {
        revoked.add(route);
        void record(space, null, 'Cloud disconnected').catch(() => {});
      },
    );
    clients.set(route, client);
  }
  app.addHook('onListen', async () => {
    if (enabled) for (const link of await q('SELECT * FROM relay_settings')) start(link);
  });
  const cleanup = setInterval(() => {
    if (!enabled) return;
    void (async () => {
      const links = await q('SELECT route FROM relay_settings');
      for (const [route, client] of clients)
        if (!links.some((l) => l.route === route)) {
          client.stop();
          clients.delete(route);
          revoked.delete(route);
        }
      await q('DELETE FROM relay_devices WHERE expires<now()');
      await q("DELETE FROM relay_events WHERE created<now()-interval '30 days'");
    })().catch(() => app.log.warn('Relay cleanup failed'));
  }, 300000);
  cleanup.unref();
  app.addHook('onClose', async () => {
    clearInterval(cleanup);
    for (const client of clients.values()) client.stop();
  });
  app.get(base, async (req, reply) => {
    const a = await personal(req, reply);
    if (!a) return;
    const { space, user, manage, role } = a;
    const row = await one('SELECT * FROM relay_settings WHERE space_id=$1', [space]);
    const available = row && active(row) && !revoked.has(row.route);
    const devices = await q(
      `SELECT d.id,d.kind,d.label,d.paired,d.seen,d.expires,u.name FROM relay_devices d JOIN users u ON u.id=d.user_id
      WHERE d.space_id=$1 AND ($2 OR d.user_id=$3) AND d.expires>now() ORDER BY d.expires DESC`,
      [space, manage, user],
    );
    const events = manage
      ? await q(
          `SELECT e.event,e.created,u.name FROM relay_events e LEFT JOIN users u ON u.id=e.user_id
      WHERE e.space_id=$1 ORDER BY e.created DESC LIMIT 30`,
          [space],
        )
      : [];
    const allowed = async (kind: keyof typeof grants) =>
      !!(available && row.features[kind] && (await hasGrant(space, user, grants[kind])));
    return {
      enabled,
      cloud: enabled ? cloud : undefined,
      standalone: enabled && cloud === 'https://' + domain,
      manage,
      owner: role === 'owner',
      devices,
      events,
      link: row
        ? {
            url: 'https://' + row.route + '.' + row.domain,
            features: row.features,
            state: !available ? 'Disconnected' : clients.get(row.route)?.online() ? 'Online' : 'Connecting',
          }
        : null,
      browser: await allowed('browser'),
      mobile: (await allowed('mobile')) && !!(await getRole(user, space, 'connect')),
      mcp: config.mcpEnabled && (await allowed('mcp')) && !!(await getRole(user, space, 'mcpUse')),
      write: role !== 'viewer',
    };
  });
  app.post(base + '/pair', async (req, reply) => {
    const a = await personal(req, reply, 'owner');
    if (!a) return;
    const code = hex.safeParse((req.body as any)?.code);
    if (!enabled || !code.success)
      return reply.code(400).send({ error: 'Configure Relay and enter a valid pairing code.' });
    const seed = randomUUID(),
      keyHash = digest(connector(seed)),
      route = keyHash.slice(0, 32);
    if (await one('SELECT 1 FROM relay_settings WHERE space_id=$1', [a.space]))
      return reply.code(409).send({ error: 'Disconnect the current route first.' });
    try {
      const response = await post('claim', { code: code.data, keyHash });
      if (!response.ok || ((await response.json()) as any).url !== origin(route)) throw Error();
    } catch {
      return reply
        .code(400)
        .send({
          error: 'Check the relay address, domain and pairing code. Codes expire after ten minutes.',
        });
    }
    const link = await one(
      `INSERT INTO relay_settings(space_id,seed,route,domain,cloud)
      SELECT $1,$2,$3,$4,$5 WHERE EXISTS(SELECT 1 FROM memberships WHERE user_id=$6 AND space_id=$1 AND role='owner')
      ON CONFLICT DO NOTHING RETURNING *`,
      [a.space, seed, route, domain, cloud, a.user],
    );
    if (!link) {
      await post('release', {}, connector(seed)).catch(() => {});
      return reply.code(409).send({ error: 'Workspace changed. Refresh and try again.' });
    }
    start(link);
    await record(a.space, a.user, 'Workspace paired');
    return { ok: true };
  });
  app.delete(base, async (req, reply) => {
    const a = await personal(req, reply, 'owner');
    if (!a) return;
    const link = await one('DELETE FROM relay_settings WHERE space_id=$1 RETURNING *', [a.space]);
    if (link) {
      clients.get(link.route)?.stop();
      clients.delete(link.route);
      revoked.delete(link.route);
      await record(a.space, a.user, 'Workspace disconnected');
      if (active(link)) await post('release', {}, connector(link.seed)).catch(() => {});
    }
    return { ok: true };
  });
  app.post(base + '/channels', async (req, reply) => {
    const a = await personal(req, reply, 'manage');
    if (!a) return;
    const flags = channels.safeParse(req.body);
    if (!flags.success) return reply.code(400).send({ error: 'Invalid channel settings.' });
    await tx(async (db) => {
      await db.query('UPDATE relay_settings SET features=$1 WHERE space_id=$2', [flags.data, a.space]);
      await db.query('DELETE FROM relay_devices WHERE space_id=$1 AND NOT ($2::jsonb->>kind)::boolean', [
        a.space,
        flags.data,
      ]);
    });
    const list = Object.entries(flags.data)
      .filter(([, on]) => on)
      .map(([name]) => name);
    await record(a.space, a.user, list.length ? 'Enabled · ' + list.join(', ') : 'All channels disabled');
    return { ok: true };
  });
  app.post(base + '/devices', async (req, reply) => {
    const a = await personal(req, reply);
    if (!a) return;
    const parsed = z
      .object({
        kind: z.enum(['mcp', 'browser']),
        label: z.string().trim().min(1).max(64),
        write: z.boolean().default(false),
      })
      .strict()
      .safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Enter a device name.' });
    const { kind, label, write } = parsed.data;
    const { space, user, version } = a;
    const isMcp = kind === 'mcp';
    if (
      !(await hasGrant(space, user, grants[kind])) ||
      (isMcp &&
        (!config.mcpEnabled || !(await getRole(user, space, 'mcpUse')) || (write && a.role === 'viewer')))
    )
      return reply.code(403).send({ error: 'Check your role and server settings.' });
    const row = await one('SELECT * FROM relay_settings WHERE space_id=$1', [space]);
    const key =
      row &&
      active(row) &&
      !revoked.has(row.route) &&
      (await issueDevice(space, user, version, label, kind, write, row.route));
    if (!key) return reply.code(409).send({ error: 'Enable this channel first.' });
    return { key };
  });
  app.delete(base + '/devices/:id', async (req, reply) => {
    const a = await personal(req, reply);
    if (!a) return;
    const id = z
      .string()
      .uuid()
      .safeParse((req.params as any).id);
    const row =
      id.success &&
      (await one(
        'DELETE FROM relay_devices WHERE space_id=$1 AND id=$2 AND ($3 OR user_id=$4) RETURNING kind',
        [a.space, id.data, a.manage, a.user],
      ));
    if (!row) return reply.code(404).send({ error: 'Device unavailable.' });
    await record(a.space, a.user, row.kind + ' revoked');
    return { ok: true };
  });
  return async (space: string) => {
    if (!enabled) return false;
    const row = await one('SELECT route FROM relay_settings WHERE space_id=$1', [space]);
    return !!(row && clients.get(row.route)?.online());
  };
}
