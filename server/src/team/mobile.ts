import type { FastifyInstance } from 'fastify';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { requireUser, requireSpace } from '../lib/http.js';
import { activeSpaceSql } from '../lib/cloud-access.js';
import { mdToDoc } from '../lib/markdown.js';
import { bus } from '../lib/events.js';
import { syncLinks } from '../pages/routes.js';
import { q, one } from '../db.js';

export async function capture(space: string, user: string, id: string, title: string, markdown: string) {
  const hash = createHash('sha256')
    .update(JSON.stringify([title, markdown]))
    .digest('hex');
  const saved = await one<{ page_id: string; created: boolean }>(
    `WITH reserved AS (
  INSERT INTO mobile_captures(space_id,user_id,request_id,digest) VALUES($1,$2,$3,$4)
  ON CONFLICT DO NOTHING RETURNING page_id
 ), created AS (
  INSERT INTO pages(id,space_id,created_by,title,markdown,content)
  SELECT page_id,$1,$2,$5,$6,$7 FROM reserved RETURNING id
 ), event AS (
  INSERT INTO activities(space_id,user_id,type,payload) SELECT $1,$2,'page_created',jsonb_build_object('title',$5::text,'pageId',id) FROM created
 ) SELECT id AS page_id,true AS created FROM created`,
    [space, user, id, hash, title, markdown, JSON.stringify(mdToDoc(markdown))],
  );
  if (!saved)
    return one<{ page_id: string; created: boolean }>(
      'SELECT page_id,false AS created FROM mobile_captures WHERE space_id=$1 AND user_id=$2 AND request_id=$3 AND digest=$4',
      [space, user, id, hash],
    );
  await syncLinks(saved.page_id, space, markdown);
  bus.publish({ spaceId: space, type: 'page_created', payload: { pageId: saved.page_id } });
  return saved;
}

export async function deliver(send: typeof fetch = fetch) {
  const rows = await q<{ notice: string; token: string; user_id: string }>(`WITH ready AS (
  SELECT d.notice,d.token,n.user_id FROM mobile_delivery d JOIN notifications n ON n.id=d.notice
  JOIN mobile_devices m ON m.token=d.token AND m.user_id=n.user_id AND m.registered_at<=n.created_at
  JOIN memberships b ON b.user_id=n.user_id AND b.space_id=n.space_id
  WHERE d.retry_at<=now() AND d.attempts<4 AND NOT n.read AND n.created_at>now()-interval '1 day'
  AND ${activeSpaceSql('n.space_id')} ORDER BY d.retry_at LIMIT 20 FOR UPDATE OF d SKIP LOCKED
 ) UPDATE mobile_delivery d SET attempts=attempts+1,retry_at=now()+interval '5 minutes'
 FROM ready r WHERE d.notice=r.notice AND d.token=r.token RETURNING d.notice,d.token,r.user_id`);
  if (!rows.length) return;
  const response = await send('https://exp.host/--/api/v2/push/send', {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
    headers: {
      'Content-Type': 'application/json',
      ...(process.env.EXPO_ACCESS_TOKEN ? { Authorization: 'Bearer ' + process.env.EXPO_ACCESS_TOKEN } : {}),
    },
    body: JSON.stringify(
      rows.map((r) => ({ to: r.token, title: 'SET', body: 'You have a new workspace notification.' })),
    ),
  });
  if (!response.ok) return;
  const tickets = ((await response.json()) as any).data;
  for (const [i, r] of rows.entries()) {
    if (tickets?.[i]?.status === 'ok')
      await q('DELETE FROM mobile_delivery WHERE notice=$1 AND token=$2', [r.notice, r.token]);
    if (tickets?.[i]?.details?.error === 'DeviceNotRegistered')
      await q('DELETE FROM mobile_devices WHERE token=$1 AND user_id=$2', [r.token, r.user_id]);
  }
}
export function mobileRoutes(app: FastifyInstance) {
  app.post('/spaces/:spaceId/capture', async (req, reply) => {
    const { spaceId } = req.params as { spaceId: string };
    if (!(await requireSpace(req, reply, spaceId, 'editor', 'capture'))) return;
    const b = z
      .object({
        requestId: z.string().uuid(),
        title: z.string().trim().min(1).max(300),
        markdown: z.string().max(120000),
      })
      .parse(req.body);
    return (
      (await capture(spaceId, req.user!.id, b.requestId, b.title, b.markdown)) ??
      reply.code(409).send({ error: 'Capture ID already used.' })
    );
  });
  const enabled = process.env.SET_MOBILE_PUSH === '1';
  app.post('/mobile/device', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const { token, enable } = z
      .object({
        token: z.string().regex(/^(?:Exponent|Expo)PushToken\[[\w-]{10,200}\]$/),
        enable: z.boolean(),
      })
      .parse(req.body);
    if (enable && !enabled) return reply.code(409).send({ error: 'Push is disabled on this installation.' });
    if (enable)
      await q(
        `INSERT INTO mobile_devices(token,user_id) VALUES($1,$2) ON CONFLICT(token) DO UPDATE SET user_id=$2,registered_at=now()`,
        [token, user.id],
      );
    else await q('DELETE FROM mobile_devices WHERE token=$1 AND user_id=$2', [token, user.id]);
    return { ok: true };
  });
  if (enabled) {
    const timer = setInterval(() => {
      void deliver().catch(() => app.log.warn('Mobile delivery failed'));
    }, 30000);
    timer.unref();
    app.addHook('onClose', async () => clearInterval(timer));
  }
}
