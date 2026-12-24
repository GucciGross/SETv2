import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { randomBytes, randomInt, createHmac } from 'node:crypto';
import nacl from 'tweetnacl';
import { z } from 'zod';
import { config } from '../config.js';
import { one, q } from '../db.js';
import { requireSpace, getRole } from '../lib/http.js';
import { runDelegated, delegatedUser } from '../lib/delegation.js';
import { presentedSession } from '../auth/session.js';
import { saveAttachment } from '../files/attachments.js';
import { phoneIntelligenceRoute } from './intelligence.js';
import { localRelay } from '../relay/local.js';
import { destination, digest as relayDigest } from '../relay/shared.js';
import { hasGrant } from '../spaces/permissions.js';
import { relayConfig, startRelay } from './relay-client.js';

const digest = (s: string) =>
  createHmac('sha256', config.jwtSecret)
    .update('set-connect-v1/' + s)
    .digest('hex');
const keys = nacl.box.keyPair.fromSecretKey(Buffer.from(digest('server-key'), 'hex'));
const publicKey = Buffer.from(keys.publicKey).toString('hex');
const packet = z.object({
  key: z.string().regex(/^[0-9a-f]{64}$/),
  nonce: z.string().regex(/^[0-9a-f]{48}$/),
  box: z.string().min(24).max(11000000),
});
const message = z
  .object({
    id: z.string().uuid(),
    time: z.number().int(),
    method: z.enum(['GET', 'POST', 'PATCH']),
    path: z.string().max(200),
    body: z.unknown().optional(),
  })
  .strict();
type Message = z.infer<typeof message>;
const ok = (data: unknown) => ({ status: 200, data });
const error = (status: number, reason: string) => ({ status, data: { error: reason } });
const expired = () => error(401, 'Pair this device again from your SET dashboard.');
async function settings(space:string,user:string) {
  const hosted=await destination(space,user,'mobile');
  const relay = relayConfig();
  const remote = process.env.SET_CONNECT_PUBLIC_URL || '';
  const local = process.env.SET_CONNECT_LOCAL_URL || '';
  return {
    v: 1,
    key: publicKey,
    local,
    remote,
    relay: hosted ? hosted + '/v1/r/' + relayDigest(new URL(hosted).hostname.split('.')[0]) : relay && relay.url.startsWith('https://') ? relay.url + '/v1/r/' + relay.route : '',
  };
}
async function personal(req: FastifyRequest, reply: FastifyReply) {
  const { spaceId } = req.params as any;
  const session = presentedSession(req);
  if (!session || delegatedUser(req) || !req.headers.authorization?.startsWith('Bearer ')) {
    reply.code(403).send({ error: 'Sign in directly to manage phones.' });
    return;
  }
  if (!(await requireSpace(req, reply, spaceId, 'viewer', 'connect'))) return;
  reply.header('Cache-Control', 'no-store');
  return { spaceId, user: session.userId, version: session.version };
}
export function connectRoutes(app: FastifyInstance) {
  const base = '/spaces/:spaceId/connect';
  let guesses = 0,
    reset = 0;
  const permitted = (secret: string) => {
    if (secret.length === 64) return true;
    if (Date.now() >= reset) {
      guesses = 0;
      reset = Date.now() + 60000;
    }
    return ++guesses <= 10;
  };
  async function dispatch(key: string, m: Message, viaRelay: boolean, bound?:string) {
    if (m.method === 'POST' && m.path === '/pair') {
      const data = z
        .object({
          ticket: z.string().regex(/^(?:[0-9]{8}|[a-f0-9]{64})$/),
          label: z.string().trim().min(1).max(64),
        })
        .strict()
        .parse(m.body);
      if (viaRelay && data.ticket.length !== 64)
        return error(403, 'Scan the dashboard QR code for relay pairing.');
      if (!permitted(data.ticket)) return error(429, 'Wait a minute before trying another code.');
      if(bound){
        const invite=await one('SELECT user_id FROM connect_invites WHERE space_id=$1 AND qr_hash=$2',[bound,digest('ticket/'+data.ticket)]);
        if(!invite||!await hasGrant(bound,invite.user_id,'relayMobile'))return expired();
      }
      const row = await one(
        `WITH used AS (
    DELETE FROM connect_invites i USING users u,memberships m WHERE u.id=i.user_id AND u.session_version=i.version
    AND (m.role='owner' OR COALESCE((m.access_rules->>'connect')::boolean,true))
    AND m.user_id=u.id AND m.space_id=i.space_id AND i.expires_at>now()
    AND (i.code_hash=$1 OR i.qr_hash=$1)
    AND ($4::uuid IS NULL OR (i.space_id=$4 AND (m.role='owner' OR COALESCE((m.access_rules->>'relayMobile')::boolean,false))))
    RETURNING i.space_id,i.user_id,i.version,i.full_intelligence)
    INSERT INTO connect_devices(space_id,user_id,version,public_key,label,full_intelligence)
    SELECT space_id,user_id,version,$2,$3,full_intelligence FROM used RETURNING id,user_id,space_id`,
        [digest('ticket/' + data.ticket), key, data.label,bound??null],
      );
      return row
        ? ok({ ...row, server: await settings(row.space_id,row.user_id) })
        : error(401, 'Code unavailable or expired. Generate another on the dashboard.');
    }
    const user = await one(
      `SELECT d.id AS device_id,d.full_intelligence,d.space_id,u.id,u.name,u.email FROM connect_devices d JOIN users u ON u.id=d.user_id AND u.session_version=d.version WHERE d.public_key=$1 AND d.expires_at>now()`,
      [key],
    );
    if (!user) return expired();
    const spaceId = user.space_id;
    if(bound&&(bound!==spaceId||!await hasGrant(spaceId,user.id,'relayMobile')))return expired();
    const role = await getRole(user.id, spaceId, 'connect');
    if (!role) return expired();
    const fresh = await one(
      'INSERT INTO connect_requests(device_id,request_id) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING request_id',
      [user.device_id, m.id],
    );
    if (!fresh) return error(409, 'Request already handled.');
    await q(
      "UPDATE connect_devices SET last_seen=now() WHERE id=$1 AND last_seen<now()-interval '30 seconds'",
      [user.device_id],
    );
    const { method, path, body } = m;
    if (method === 'POST' && path === '/auth/logout') {
      await q('DELETE FROM connect_devices WHERE id=$1', [user.device_id]);
      return ok({ ok: true });
    }
    if (method === 'GET' && path === '/spaces') {
      const space = await one('SELECT id,name FROM spaces WHERE id=$1', [spaceId]);
      return ok({ spaces: [{ ...space, role }], server: await settings(spaceId,user.id) });
    }
    const prefix = '/spaces/' + spaceId;
    if (method === 'POST' && path === prefix + '/files') {
      if (role === 'viewer') return error(403, 'Editor access required.');
      const file = z
        .object({
          name: z
            .string()
            .min(1)
            .max(255)
            .regex(/^[^\\/\x00-\x1f]+$/),
          type: z.string().regex(/^[\w.+-]+\/[\w.+-]+$/),
          data: z.string().max(6990508),
        })
        .parse(body);
      const bytes = Buffer.from(file.data, 'base64');
      if (!bytes.length || bytes.length > 5242880) return error(413, 'Files must be at most 5 MiB.');
      const saved = await saveAttachment(spaceId, file.name, file.type, bytes);
      return ok({ files: [{ id: saved.id, name: saved.name }] });
    }
    const page = /^\/pages\/([0-9a-f-]{36})$/.test(path.split('?')[0]);
    let route = phoneIntelligenceRoute(spaceId, method, path, user.full_intelligence, role === 'owner') ?? '';
    if (route.endsWith('/providers') || route.endsWith('/providers/platform')) {
      if (!body || typeof body !== 'object' || Array.isArray(body) || (body as any).isDefault !== false)
        return error(400, 'Add a provider without changing default chat.');
    }
    if (
      method === 'GET' &&
      [
        prefix + '/mytasks',
        prefix + '/procedure-tasks',
        prefix + '/pages',
        prefix + '/activity?limit=100',
        prefix + '/activity?limit=100&type=agent_edit',
        prefix + '/mcp/agents',
      ].includes(path)
    )
      route = path.split('?')[0].replace(prefix, '/spaces/:spaceId');
    if (method === 'GET' && path.startsWith(prefix + '/procedure-tasks/') &&
        /^[a-f0-9-]{36}$/.test(path.slice((prefix + '/procedure-tasks/').length)))
      route = '/spaces/:spaceId/procedure-tasks/:releaseId';
    if (method === 'POST' && path === prefix + '/capture') route = '/spaces/:spaceId/capture';
    if (
      page &&
      ((method === 'GET' && !path.includes('?')) ||
        (method === 'PATCH' && path.endsWith('?markdownOnly=1') && path.split('?').length === 2))
    )
      route = '/pages/:id';
    if (!route) return error(403, 'Operation unavailable on paired devices.');
    const result = await runDelegated(
      {
        pairedPhone: true,
        fullPhoneIntelligence: user.full_intelligence,
        user: { id: user.id, email: user.email, name: user.name },
        spaceId,
        method,
        route: '/api' + route,
      },
      async () =>
        await app.inject({
          method,
          url: '/api' + path,
          payload: method === 'GET' ? undefined : (body as any),
        }),
    );
    if (result.rawPayload.length > 5000000) return error(413, 'Open this large response in the web app.');
    return { status: result.statusCode, data: result.json() };
  }
  async function handle(raw: unknown, viaRelay: boolean,bound?:string) {
    const wire = packet.parse(raw);
    const peer = Buffer.from(wire.key, 'hex');
    const bytes = nacl.box.open(
      Buffer.from(wire.box, 'base64'),
      Buffer.from(wire.nonce, 'hex'),
      peer,
      keys.secretKey,
    );
    if (!bytes) throw Error('Invalid envelope');
    const m = message.parse(JSON.parse(Buffer.from(bytes).toString()));
    let result;
    try {
      result =
        Math.abs(Date.now() - m.time) > 120000
          ? error(400, 'Check device time.')
          : await dispatch(wire.key, m, viaRelay,bound);
    } catch (e) {
      result =
        e instanceof z.ZodError
          ? error(400, 'Invalid request.')
          : error(503, 'Request failed. Refresh before retrying.');
    }
    const nonce = randomBytes(24);
    const box = nacl.box(Buffer.from(JSON.stringify({ ...result, id: m.id })), nonce, peer, keys.secretKey);
    return { nonce: nonce.toString('hex'), box: Buffer.from(box).toString('base64') };
  }
  const hostedOnline=localRelay(app,(raw,space)=>handle(raw,true,space));
  let relay: ReturnType<typeof startRelay> | undefined;
  app.addHook('onListen', async () => {
    relay = startRelay((packet) => handle(packet, true));
  });
  const cleanup = setInterval(() => {
    void (async () => {
      await q("DELETE FROM connect_requests WHERE received_at<now()-interval '6 minutes'");
      await q('DELETE FROM connect_invites WHERE expires_at<now()');
      await q('DELETE FROM connect_devices WHERE expires_at<now()');
    })().catch(() => app.log.warn('Connect cleanup failed'));
  }, 300000);
  cleanup.unref();
  app.addHook('onClose', async () => {
    clearInterval(cleanup);
    relay?.stop();
  });
  app.get('/connect/info', async () => ({ v: 1, key: publicKey }));
  app.post('/connect/rpc', { bodyLimit: 12000000 }, async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    try {
      return await handle(req.body, false);
    } catch {
      return reply.code(400).send({ error: 'Invalid encrypted request.' });
    }
  });
  app.get(base, async (req, reply) => {
    const a = await personal(req, reply);
    if (!a) return;
    return {
      pending: !!(await one(
        'SELECT 1 FROM connect_invites WHERE space_id=$1 AND user_id=$2 AND expires_at>now()',
        [a.spaceId, a.user],
      )),
      server: await settings(a.spaceId,a.user),
      online: await hostedOnline(a.spaceId)||!!relay?.online(),
      devices: await q(
        'SELECT id,label,paired_at,last_seen,expires_at,full_intelligence FROM connect_devices WHERE space_id=$1 AND user_id=$2 AND version=$3 AND expires_at>now() ORDER BY paired_at DESC',
        [a.spaceId, a.user, a.version],
      ),
    };
  });
  app.post(base, async (req, reply) => {
    const a = await personal(req, reply);
    if (!a) return;
    const { full } = z
      .object({ full: z.boolean().default(false) })
      .strict()
      .parse(req.body ?? {});
    const code = String(randomInt(100000000)).padStart(8, '0'),
      ticket = randomBytes(32).toString('hex');
    await q(
      `INSERT INTO connect_invites(space_id,user_id,version,code_hash,qr_hash,full_intelligence) VALUES($1,$2,$3,$4,$5,$6)
     ON CONFLICT(space_id,user_id) DO UPDATE SET full_intelligence=$6,version=$3,code_hash=$4,qr_hash=$5,expires_at=excluded.expires_at`,
      [a.spaceId, a.user, a.version, digest('ticket/' + code), digest('ticket/' + ticket), full],
    );
    return { code, qr: { ...await settings(a.spaceId,a.user), ticket }, ttl: 120 };
  });
  app.delete(base + '/invite', async (req, reply) => {
    const a = await personal(req, reply);
    if (!a) return;
    await q('DELETE FROM connect_invites WHERE space_id=$1 AND user_id=$2', [a.spaceId, a.user]);
    return { ok: true };
  });
  app.patch(base + '/devices/:id/intelligence', async (req, reply) => {
    const a = await personal(req, reply);
    if (!a) return;
    const { full } = z.object({ full: z.boolean() }).strict().parse(req.body);
    const id = z
      .string()
      .uuid()
      .parse((req.params as { id: string }).id);
    const row = await one(
      'UPDATE connect_devices SET full_intelligence=$1 WHERE id=$2 AND space_id=$3 AND user_id=$4 AND version=$5 AND expires_at>now() RETURNING id',
      [full, id, a.spaceId, a.user, a.version],
    );
    if (!row) return reply.code(404).send({ error: 'Device unavailable.' });
    return { ok: true };
  });
  app.delete(base + '/devices/:id', async (req, reply) => {
    const a = await personal(req, reply);
    if (!a) return;
    await q('DELETE FROM connect_devices WHERE space_id=$1 AND user_id=$2 AND id=$3', [
      a.spaceId,
      a.user,
      z
        .string()
        .uuid()
        .parse((req.params as any).id),
    ]);
    return { ok: true };
  });
  return hostedOnline;
}
