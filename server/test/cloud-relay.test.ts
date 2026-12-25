import { createHash, randomUUID } from 'node:crypto';
import { pool } from '../src/db.js';
import { oauth, consentRequest } from '../src/relay/oauth.js';
import { dispatch } from '../src/relay/dispatch.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { createEdge } from '../src/relay/edge.js';
import { digest, secret, grants } from '../src/relay/shared.js';
import { effectivePermissions } from '../src/spaces/permissions.js';
import { formatCard } from '../src/operations/cards.js';
import { script } from '../src/relay/portal.js';
import Fastify from 'fastify';
import { config } from '../src/config.js';
import { issueTokenPair } from '../src/mcp/oauth.js';
import { mcpRoutes } from '../src/mcp/routes.js';

test('Hermes receives the Relay setup guide on read-only MCP connection and reconnect', async (t) => {
  const app = Fastify();
  const enabled = config.mcpEnabled;
  config.mcpEnabled = true;
  t.after(async () => {
    config.mcpEnabled = enabled;
    await app.close();
  });
  t.mock.method(pool, 'query', async (sql: string) => {
    if (sql.includes('INSERT INTO mcp_tokens')) return { rows: [{ agent_id: crypto.randomUUID() }] };
    if (sql.includes('FROM memberships')) return { rows: [{ role: 'viewer' }] };
    if (sql.includes('SELECT t.status, a.policy')) return { rows: [{ status: 'active', policy: 'observe' }] };
    return { rows: [] };
  });
  await mcpRoutes(app);
  const token = await issueTokenPair(randomUUID(), randomUUID(), 'hermes', 'mcp:read');
  for (const id of [1, 2]) {
    const response = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: { authorization: 'Bearer ' + token.access_token },
      payload: { jsonrpc: '2.0', id, method: 'initialize' },
    });
    assert.equal(response.statusCode, 200);
    const { instructions } = response.json().result;
    assert.match(instructions, /Enable SET Cloud Relay and set up Slack approvals/);
    assert.match(instructions, /\/SET-AGENT\.md/);
    assert.match(instructions, /Ask before sending test cards/);
  }
});

test('Relay channels require explicit grants, respect role order and allow personal denial', () => {
  for (const permission of [...Object.values(grants), 'relayManage'] as const) {
    const viewer = {
      role: 'viewer',
      defaults: {},
      custom_roles: ['first', 'last'],
      overrides: {},
      roles: [
        { id: 'first', name: 'First', color: '#abcdef', rules: { [permission]: true } },
        { id: 'last', name: 'Last', color: '#abcdef', rules: { [permission]: false } },
      ],
    };
    for (const role of ['viewer', 'editor'])
      assert(!effectivePermissions({ ...viewer, role, roles: [] }).includes(permission));
    assert(effectivePermissions(viewer).includes(permission));
    assert(!effectivePermissions({ ...viewer, overrides: { [permission]: false } }).includes(permission));
    assert(effectivePermissions({ ...viewer, roles: [], role: 'owner' }).includes(permission));
  }
});
test('Relay card links identify the exact work item or page without authentication material', () => {
  const origin = 'https://fixture.relay.test';
  const page = { path: '/app/space/fixture/page/123', title: 'Example', body: 'Body', fields: [] };
  assert.equal(formatCard(page, origin).url, origin + '/#page/123');
  assert.equal(
    formatCard({ ...page, work: { id: 'item', version: 1, buttons: [] } }, origin).url,
    origin + '/#work/item',
  );
  assert.doesNotThrow(() => new Function(script));
});
test('Relay isolates hosts, rejects unauthorized polls and expired routes, never forwards arbitrary APIs', async (t) => {
  const token = secret(),
    device = secret(),
    route = digest(token).slice(0, 32),
    host = route + '.relay.test';
  let active = true;
  const edge = createEdge(async (id, key) => active && id === route && (!key || key === token), 'relay.test');
  t.after(() => edge.close());
  const post = (url: string, payload = {}, key?: string, extra = {}) =>
    edge.inject({
      method: 'POST',
      url,
      payload,
      headers: { host, ...(key ? { authorization: 'Bearer ' + key } : {}), ...extra },
    });
  assert.equal((await post('/api/auth/login')).statusCode, 404);
  assert.equal((await post('/api/codex')).statusCode, 404);
  assert.equal((await post('/v1/poll')).statusCode, 403);
  assert.equal((await post('/v1/poll', {}, device)).statusCode, 403);
  assert.equal((await post('/v1/poll?bypass=true')).statusCode, 403);
  assert.equal((await post('/remote', {}, device, { origin: 'https://unrelated.invalid' })).statusCode, 403);
  assert.equal((await post('/api/mcp', {}, device, { host: host + '.invalid' })).statusCode, 404);
  assert.equal((await post('/v1/r/' + digest('wrong'))).statusCode, 404);
  assert.equal((await post('/v1/r/' + digest(route))).statusCode, 503);
  assert.equal((await post('/remote')).statusCode, 401);
  const poll = post('/v1/poll', {}, token).then((r) => r.json());
  await sleep(25);
  const result = post('/remote', { action: 'home' }, device).then((r) => r);
  const job = await poll;
  assert.deepEqual(job.packet, { kind: 'browser', token: device, body: { action: 'home' } });
  const payload = { id: job.id, response: { status: 409, data: { error: 'Changed' } } };
  assert.equal((await post('/v1/reply', payload, device)).statusCode, 403);
  assert.equal((await post('/v1/reply', payload, token)).statusCode, 204);
  assert.equal((await result).statusCode, 409);
  assert.equal((await post('/v1/reply', payload, token)).statusCode, 404);
  active = false;
  assert.equal((await post('/v1/poll', {}, token)).statusCode, 403);
  assert.equal((await post('/remote', {}, device)).statusCode, 403);
});

test('Relay OAuth ties consent to one route and rechecks the browser at code exchange', async (t) => {
  const space = randomUUID(),
    device = randomUUID(),
    route = secret().slice(0, 32),
    user = randomUUID();
  let paired = true;
  t.mock.method(pool, 'query', (async (sql: string) => {
    if (sql.includes('FROM mcp_clients')) return { rows: [{ client_name: 'Agent' }] };
    if (sql.includes('FROM relay_devices')) return { rows: paired ? [{ user_id: user, version: 1 }] : [] };
    if (sql.includes('FROM memberships')) return { rows: [{ role: 'owner' }] };
    throw Error('Unexpected database action');
  }) as any);
  const client_id = 'remote-' + route + '-' + randomUUID(),
    redirect_uri = 'https://example.invalid/callback',
    verifier = secret();
  const input = {
    client_id,
    redirect_uri,
    code_challenge_method: 'S256',
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
  };
  const authorize = (extra = {}) => oauth(space, route, 'authorize', { ...input, ...extra });
  assert.equal((await authorize({ scope: 'mcp:read mcp:drafts' })).status, 400);
  assert.equal((await authorize({ scope: 'mcp:read mcp:reply' })).status, 400);
  assert.equal((await authorize({ code_challenge_method: 'plain' })).status, 400);
  assert.equal((await authorize({ resource: 'https://unrelated.invalid/api/mcp' })).status, 400);
  const { request } = (await authorize()).data as any;
  assert.equal((await consentRequest(space, 'other', device, { request })).status, 400);
  const approve = () => consentRequest(space, route, device, { request, choice: 'read' });
  const { redirect_to } = (await approve()).data as any;
  assert.equal((await approve()).status, 400);
  const code = new URL(redirect_to).searchParams.get('code');
  paired = false;
  const redeem = () =>
    oauth(space, route, 'token', {
      grant_type: 'authorization_code',
      client_id,
      redirect_uri,
      code_verifier: verifier,
      code,
    });
  assert.deepEqual((await redeem()).data, { error: 'access_denied' });
  paired = true;
  assert.deepEqual((await redeem()).data, { error: 'invalid_grant' });
});
test('disabled channels stop previously authenticated requests before local execution', async (t) => {
  t.mock.method(pool, 'query', (async (sql: string) => {
    assert.match(sql, /SELECT features FROM relay_settings/);
    return { rows: [{ features: {} }] };
  }) as any);
  for (const kind of ['mobile', 'slack', 'browser', 'mcp', 'oauth']) {
    const result = await dispatch(
      {} as any,
      randomUUID(),
      'route',
      { kind, token: secret(), body: {} },
      async () => assert.fail('Phone called'),
    );
    assert.equal(result.status, 403);
  }
});
