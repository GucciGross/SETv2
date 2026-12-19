import { consentRequest, oauth } from './oauth.js';
import type { FastifyInstance } from 'fastify';
import { AsyncLocalStorage } from 'node:async_hooks';
import { z } from 'zod';
import { one, q } from '../db.js';
import { getRole } from '../lib/http.js';
import { runDelegated } from '../lib/delegation.js';
import { hasGrant } from '../spaces/permissions.js';
import { inbox, readWork, decide, transition } from '../operations/work.js';
import { view } from '../operations/cards.js';
import { digest, grants, secret, hex, record } from './shared.js';

const denied = { status: 403, data: { error: 'Access denied. Check your device and role in SET.' } };
const ok = (data: unknown) => ({ status: 200, data });
const id = z.string().uuid();
const action = z.discriminatedUnion('action', [
  z.object({ action: z.literal('home') }),
  z.object({ action: z.literal('logout') }),
  z.object({ action: z.literal('page'), id }),
  z.object({
    action: z.literal('save'),
    id,
    revision: z.string().regex(/^[a-f0-9]{32}$/),
    markdown: z.string().max(200000),
  }),
  z.object({ action: z.literal('paths') }),
  z.object({ action: z.literal('notebooks') }),
  z.object({
    action: z.literal('progress'),
    id,
    itemIndex: z.number().int().nonnegative(),
    pageId: id,
    done: z.boolean(),
  }),
  z.object({ action: z.literal('work'), id }),
  z.object({
    action: z.literal('respond'),
    id,
    version: z.number().int().positive(),
    verb: z.enum(['approve', 'reject', 'accept', 'decline', 'complete']),
  }),
]);
const packet = z
  .object({
    kind: z.enum(['mobile', 'slack', 'browser', 'mcp', 'oauth']),
    op: z.string().optional(),
    token: hex.optional(),
    body: z.unknown(),
  })
  .strict();
// This context exists only during an internally injected MCP request.
export const remoteMcp = new AsyncLocalStorage<{
  sub: string;
  space: string;
  client_id: string;
  scope: string;
  slack: boolean;
}>();
export async function dispatch(
  app: FastifyInstance,
  space: string,
  route: string,
  raw: unknown,
  mobile: (body: unknown, space: string) => Promise<unknown>,
) {
  const { kind, token, body, op } = packet.parse(raw);
  const link = await one('SELECT features FROM relay_settings WHERE space_id=$1 AND route=$2', [
    space,
    route,
  ]);
  if (kind === 'oauth') {
    if (!link?.features.mcp || (!link.features.browser && op !== 'revoke')) return denied;
    return oauth(space, route, op ?? '', body);
  }
  if (!link?.features[kind]) return denied;
  if (kind === 'mobile') return ok(await mobile(body, space));
  if (kind === 'slack') {
    const { binding } = z.object({ binding: id }).parse(body);
    const b = await one('SELECT user_id FROM slack_bindings WHERE id=$1 AND space_id=$2', [binding, space]);
    if (!b || !(await hasGrant(space, b.user_id, 'relaySlack'))) return denied;
    return inject(app, '/api/hermes/relay', body);
  }
  if (!token) return denied;
  const device = await one(
    `SELECT d.id,d.user_id,d.paired,d.client_id,u.name,u.email,t.scope
    FROM relay_devices d JOIN users u ON u.id=d.user_id AND u.session_version=d.version
    LEFT JOIN mcp_tokens t ON t.token_hash=d.digest AND t.space_id=d.space_id AND t.user_id=d.user_id AND t.client_id=d.client_id AND t.status='active'
    WHERE d.digest=$1 AND d.space_id=$2 AND d.kind=$3 AND d.expires>now()`,
    [digest(token), space, kind],
  );
  if (!device) return { status: 401, data: { error: 'Pair this device again.' } };
  const userId = device.user_id;
  const role = await getRole(userId, space);
  if (!role || !(await hasGrant(space, userId, grants[kind]))) return denied;
  if (!device.paired) {
    if (kind !== 'browser' || (body as any)?.action !== 'pair') return denied;
    const key = secret();
    if (
      !(await one(
        `UPDATE relay_devices SET paired=true,digest=$2,expires=now()+interval '30 days'
      WHERE id=$1 AND NOT paired AND expires>now() RETURNING id`,
        [device.id, digest(key)],
      ))
    )
      return denied;
    await record(space, userId, 'Browser paired');
    return ok({ key });
  }
  const seen = await one(
    `UPDATE relay_devices SET seen=now() WHERE id=$1 AND (seen IS NULL OR seen<now()-interval '15 minutes') RETURNING id`,
    [device.id],
  );
  if (seen) await record(space, userId, kind === 'browser' ? 'Browser connected' : 'MCP connected');
  if (kind === 'mcp') {
    if (!device.scope || !device.client_id) return denied;
    const slack = !!link.features.slack && (await hasGrant(space, userId, 'relaySlack'));
    return remoteMcp.run(
      { sub: userId, space, client_id: device.client_id, scope: device.scope, slack },
      () => inject(app, '/api/mcp', body, token),
    );
  }
  if ((body as any)?.action === 'consent')
    return link.features.mcp ? consentRequest(space, route, device.id, body) : denied;
  const a = action.parse(body);
  const c = { spaceId: space, userId, role, server: app, personal: true };
  if (a.action === 'logout') {
    await q('DELETE FROM relay_devices WHERE id=$1', [device.id]);
    return ok({ ok: true });
  }
  if (a.action === 'home') {
    const workspace = await one('SELECT name FROM spaces WHERE id=$1', [space]);
    const pages = await q(
      'SELECT id,title FROM pages WHERE space_id=$1 AND deleted_at IS NULL AND NOT is_template ORDER BY updated_at DESC',
      [space],
    );
    return ok({
      name: workspace?.name,
      member: device.name,
      pages,
      work: await inbox(c),
      edit: await hasGrant(space, userId, 'pages'),
    });
  }
  if (a.action === 'work') {
    const work = await readWork(c, a.id);
    const card = await view(c, { kind: 'work', id: a.id });
    const buttons = card.work?.buttons ?? [];
    if (work.kind === 'approval' && buttons.includes('reject') && !buttons.includes('approve'))
      buttons.unshift('approve');
    return ok({ work, buttons });
  }
  if (a.action === 'respond') {
    const { verb, id, version } = a;
    const result =
      verb === 'approve' || verb === 'reject'
        ? await decide(c, { id, version, decision: verb })
        : await transition(c, { id, version, action: verb, note: 'Confirmed in SET Cloud Relay' });
    await record(space, userId, 'Work · ' + verb);
    return ok(result);
  }
  if (a.action === 'notebooks') {
    return ok(
      await q('SELECT id,title,description FROM notebooks WHERE space_id=$1 ORDER BY created_at DESC', [
        space,
      ]),
    );
  }
  const method = a.action === 'save' ? 'PATCH' : a.action === 'progress' ? 'POST' : 'GET';
  const pattern =
    a.action === 'paths'
      ? '/spaces/:spaceId/paths'
      : a.action === 'progress'
        ? '/paths/:id/progress'
        : '/pages/:id';
  const path =
    pattern.replace(':spaceId', space).replace(':id', 'id' in a ? a.id : '') +
    (a.action === 'save' ? '?markdownOnly=1' : '');
  const payload =
    a.action === 'save'
      ? { markdown: a.markdown, revision: a.revision }
      : a.action === 'progress'
        ? { itemIndex: a.itemIndex, pageId: a.pageId, done: a.done }
        : undefined;
  const user = { id: userId, email: device.email, name: device.name };
  const result = await runDelegated(
    { user, spaceId: space, method, route: '/api' + pattern, relayBrowser: true },
    async () => await app.inject({ method, url: '/api' + path, payload }),
  );
  if (result.rawPayload.length > 5000000)
    return { status: 413, data: { error: 'Open this resource locally.' } };
  if (result.statusCode < 300 && method !== 'GET')
    await record(space, userId, a.action === 'save' ? 'Page saved' : 'Lesson updated');
  return { status: result.statusCode, data: result.json() };
}
async function inject(app: FastifyInstance, url: string, body: unknown, token?: string) {
  const r = await app.inject({
    url,
    method: 'POST',
    payload: JSON.stringify(body),
    headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
  });
  return { status: r.statusCode, data: r.body ? r.json() : undefined };
}
