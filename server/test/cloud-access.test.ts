import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { setImmediate } from 'node:timers/promises';
import Fastify from 'fastify';
import multipart from '@fastify/multipart';
import { pool } from '../src/db.js';
import { getMembershipRole, getRole, requireSpace } from '../src/lib/http.js';
import { signToken } from '../src/lib/tokens.js';
import { bus } from '../src/lib/events.js';
import { collabRoutes } from '../src/collab/routes.js';
import { channelRoutes } from '../src/channels/routes.js';
import { contentRoutes } from '../src/api/routes.js';
import { pageRoutes } from '../src/pages/routes.js';
import { installAssetAccess } from '../src/files/access.js';
import { authorizeGrant } from '../src/h5p/service.js';
import { runAgentLoop } from '../src/agents/engine.js';
import { mcpRoutes } from '../src/mcp/routes.js';
import { issueTokenPair } from '../src/mcp/oauth.js';
import { codegraphRoutes } from '../src/team/codegraph.js';
import { copilotVoiceRoutes } from '../src/copilotkit/voice.js';
import { deliverBrief } from '../src/study/briefScheduler.js';

const user = crypto.randomUUID(), space = crypto.randomUUID(), other = crypto.randomUUID(), file = crypto.randomUUID();
const token = signToken({ id: user, name: 'Reader', email: 'reader@example.test' });
const headers = { authorization: 'Bearer ' + token };

function fixture(t: TestContext) {
  const before = process.env.SET_DEPLOYMENT_MODE;
  process.env.SET_DEPLOYMENT_MODE = 'cloud';
  t.after(() => {
    if (before === undefined) delete process.env.SET_DEPLOYMENT_MODE;
    else process.env.SET_DEPLOYMENT_MODE = before;
  });
  const active = new Set([other]);
  const gated = 'FROM public.cloud_active_spaces';
  t.mock.method(pool, 'query', (async (sql: string, params: string[]) => {
    if (sql.startsWith('SELECT role') && sql.includes('FROM memberships')) {
      assert.equal(params[0], user);
      if (![space, other].includes(params[1])) return { rows: [] };
      const role = params[1] === space ? 'owner' : 'editor';
      return { rows: [{ role, active: sql.includes(gated) ? active.has(params[1]) : true }] };
    }
    if (sql.startsWith('SELECT space_id FROM pages')) return { rows: [{ space_id: space }] };
    if (sql.includes('FROM files WHERE')) return { rows: [{ id: file, spaceId: space }] };
    if (sql.includes('INSERT INTO mcp_tokens')) return { rows: [{ agent_id: crypto.randomUUID() }] };
    if (sql.includes('INSERT INTO workspace_agents')) return { rows: [{ id: crypto.randomUUID() }] };
    if (sql.includes('SELECT t.status, a.policy')) return { rows: [{ status: 'active', policy: 'granted' }] };
    if (sql.includes('SELECT 1 FROM users')) return { rows: [{}] };
    // Public shares, launched activities and scheduled briefs use independent
    // selectors. Require the entitlement in those very queries.
    if (/FROM share_links|FROM h5p_activities|SELECT space_id, role FROM memberships/.test(sql)) {
      assert.ok(sql.includes(gated), sql);
      return { rows: [] };
    }
    assert.fail('Unexpected read or write: ' + sql);
  }) as any);
  const app = Fastify();
  t.after(() => app.close());
  return { active, app };
}

test('subscription checks retain billing membership and avoid disclosing status to nonmembers', async t => {
  const { active, app } = fixture(t);
  app.get('/space/:id', async (req, reply) => {
    if (await requireSpace(req, reply, (req.params as any).id)) return { ok: true };
  });
  await app.register(pageRoutes);
  const read = async (id: string) => app.inject({ url: '/space/' + id, headers });
  assert.equal(await getMembershipRole(user, space), 'owner');
  assert.equal(await getRole(user, space), null);
  assert.equal((await read(space)).statusCode, 402);
  assert.equal((await read(other)).statusCode, 200);
  assert.equal((await read(crypto.randomUUID())).statusCode, 404);
  assert.equal((await app.inject({ url: '/pages/' + file, headers })).statusCode, 402);
  active.add(space);
  assert.equal((await read(space)).statusCode, 200);
  active.clear();
  process.env.SET_DEPLOYMENT_MODE = 'self-hosted';
  assert.equal((await read(space)).statusCode, 200);
  delete process.env.SET_DEPLOYMENT_MODE;
  assert.equal(await getRole(user, space), 'owner');
});

test('existing delegation, grant renewal and agent execution stop when a paid period ends', async t => {
  const { active, app } = fixture(t);
  await app.register(contentRoutes, { prefix: '/v1' });
  await app.register(mcpRoutes);
  active.add(space);
  const grant = await app.inject({ method: 'POST', url: '/v1/spaces/' + space + '/grants', headers,
    payload: { scopes: ['documents:read'] } });
  assert.equal(grant.statusCode, 200);
  const pair = await issueTokenPair(user, space, 'test', 'mcp:read');
  const ping = () => app.inject({ method: 'POST', url: '/mcp', headers: { authorization: 'Bearer ' + pair.access_token },
    payload: { jsonrpc: '2.0', id: 1, method: 'ping' } });
  assert.equal((await ping()).statusCode, 200);
  active.delete(space);
  assert.equal((await ping()).statusCode, 403);
  const refresh = await app.inject({ method: 'POST', url: '/oauth/token',
    payload: { grant_type: 'refresh_token', refresh_token: pair.refresh_token } });
  assert.equal(refresh.json().error, 'invalid_grant');
  assert.equal((await app.inject({ url: '/v1/spaces/' + space + '/documents/' + file,
    headers: { authorization: 'Bearer ' + grant.json().token } })).statusCode, 404);
  const events: string[] = [];
  await runAgentLoop({ source: 'slack', userId: user, spaceId: space, message: 'Hello', emit: type => events.push(type) });
  assert.deepEqual(events, ['RUN_ERROR']);
});

test('public links, assets, H5P launches, voice, scheduled briefs and new-space imports respect Cloud access', async t => {
  const { app } = fixture(t);
  await app.register(multipart);
  installAssetAccess(app);
  await app.register(pageRoutes);
  await app.register(codegraphRoutes);
  await app.register(copilotVoiceRoutes);
  const share = 'fixture-share-token';
  assert.equal((await app.inject({ url: '/share/' + share })).statusCode, 404);
  assert.equal((await app.inject({ url: '/api/files/' + file + '?share=' + share })).statusCode, 404);
  assert.equal((await app.inject({ url: '/api/files/' + file, headers })).statusCode, 404);
  await assert.rejects(authorizeGrant({ sub: user, space, activity: file, mode: 'play', revision: 1, content: '1',
    epoch: 1, nonce: crypto.randomUUID(), parentOrigin: 'https://example.test' }), { statusCode: 404 });
  assert.deepEqual(await deliverBrief(user), []);
  assert.equal((await app.inject({ method: 'POST', url: '/copilot/voice/transcribe?spaceId=' + space, headers })).statusCode, 402);
  const upload = await app.inject({ method: 'POST', url: '/spaces/' + other + '/import-codegraph',
    headers: { ...headers, 'content-type': 'multipart/form-data; boundary=test' },
    payload: '--test\r\nContent-Disposition: form-data; name="newSpace"\r\n\r\n1\r\n--test--\r\n' });
  assert.equal(upload.statusCode, 402);
});

test('Cloud never mounts the operator-controlled channel listener, even for an active workspace', async t => {
  const { app } = fixture(t);
  await app.register(channelRoutes);
  for (const url of ['/spaces/' + other + '/channels', '/channels/heartbeat', '/channels/agent/run']) {
    assert.equal((await app.inject({ method: 'POST', url, headers })).statusCode, 404);
  }
  assert.equal((await app.inject({ url: '/channels/resolve', headers })).statusCode, 404);
  process.env.SET_DEPLOYMENT_MODE = 'self-hosted';
  const community = Fastify();
  t.after(() => community.close());
  await community.register(channelRoutes);
  assert.equal((await community.inject({ url: '/channels/resolve', headers })).statusCode, 403);
});

test('a joined Cloud socket stops receiving events at expiry', async t => {
  const { active } = fixture(t);
  const socket = new EventEmitter();
  const messages: string[] = [];
  let status = 0;
  Object.assign(socket, { readyState: 1, send: (message: string) => messages.push(JSON.parse(message).type),
    close: (code: number) => { status = code; socket.emit('close'); } });
  await collabRoutes({ get: (_path: string, _opts: any, handle: any) => handle(socket, { headers }) } as any);
  t.after(() => { socket.emit('close'); });
  socket.emit('message', JSON.stringify({ type: 'join', spaceId: other }));
  await setImmediate();
  assert.ok(messages.includes('joined'));
  messages.length = 0;
  active.clear();
  bus.publish({ spaceId: other, type: 'page_updated', payload: {} });
  await setImmediate();
  assert.deepEqual(messages, []);
  assert.equal(status, 4003);
});
