import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import { config } from '../src/config.js';
import { pool } from '../src/db.js';
import { signToken } from '../src/lib/tokens.js';
import { authorizationRoutes, mcpDiscovery } from '../src/mcp/authorization.js';
import { pendingGrants, verifyMcpToken } from '../src/mcp/oauth.js';

const origin = 'https://study.example.test:8443';
const clientId = 'test-client';
const callback = 'http://127.0.0.1:54231/callback?site=demo';
const verifier = randomBytes(32).toString('base64url');
const challenge = createHash('sha256').update(verifier).digest('base64url');
const state = 'poll 1+2=&?';
const userId = randomUUID(), spaceId = randomUUID(), viewer = randomUUID();
const session = { authorization: 'Bearer ' + signToken({ id: userId, email: 'editor@example.test', name: 'Editor' }) };

async function fixture(t: TestContext) {
  const old = { mcpEnabled: config.mcpEnabled, appUrl: config.appUrl };
  config.mcpEnabled = true;
  config.appUrl = origin + '/';
  const app = Fastify();
  t.after(async () => { Object.assign(config, old); await app.close(); });
  t.mock.method(pool, 'query', async (sql: string, values: string[]) => {
    if (sql.includes('FROM mcp_clients')) return { rows: values[0] === clientId && values[1] === callback
      ? [{ client_name: 'Test client' }] : [] };
    if (sql.includes('FROM memberships')) return { rows: values[0] !== userId ? []
      : values[1] === spaceId ? [{ role: 'editor' }] : values[1] === viewer ? [{ role: 'viewer' }] : [] };
    if (sql.includes('INSERT INTO mcp_tokens')) return { rows: [] };
    throw new Error('Unexpected SQL in OAuth fixture');
  });
  await app.register(mcpDiscovery);
  await app.register(authorizationRoutes, { prefix: '/api' });
  const authorize = (params: Record<string, string> = {}) => app.inject({
    url: '/api/oauth/authorize?' + new URLSearchParams({
      client_id: clientId, redirect_uri: callback, code_challenge: challenge, code_challenge_method: 'S256',
      response_type: 'code', state, ...params,
    }),
  });
  const begin = async (scope: string) => {
    const res = await authorize({ scope });
    assert.equal(res.statusCode, 302);
    assert.match(res.headers.location!, /^\/oauth\/consent\?request=[0-9a-f]{64}$/);
    return new URL(res.headers.location!, origin).searchParams.get('request')!;
  };
  const consent = (payload: object) => app.inject({ method: 'POST', url: '/api/oauth/consent', payload, headers: session });
  const exchange = (code: string, params: Record<string, string> = {}) => app.inject({
    method: 'POST', url: '/api/oauth/token',
    headers: { 'content-type': 'application/x-www-form-urlencoded; charset=UTF-8' },
    payload: new URLSearchParams({ grant_type: 'authorization_code', code, client_id: clientId,
      redirect_uri: callback, code_verifier: verifier, ...params }).toString(),
  });
  return { app, authorize, begin, consent, exchange };
}

test('discovery uses APP_URL and retains the configured port through a proxy', async t => {
  const { app } = await fixture(t);
  const headers = { host: 'proxy.example.test', 'x-forwarded-host': 'other.example.test', 'x-forwarded-proto': 'http' };
  const resource = await app.inject({ url: '/.well-known/oauth-protected-resource/api/mcp', headers });
  assert.equal(resource.json().resource, origin + '/api/mcp');
  const server = await app.inject({ url: '/.well-known/oauth-authorization-server', headers });
  assert.equal(server.json().token_endpoint, origin + '/api/oauth/token');
  assert.deepEqual(server.json().token_endpoint_auth_methods_supported, ['none']);
});

test('reject invalid callbacks, challenges, scopes and wrong resource indicators', async t => {
  const { app, authorize } = await fixture(t);
  for (const uri of ['http://example.test/cb', 'https://example.test/cb#fragment', 'file:///tmp/cb']) {
    const res = await app.inject({ method: 'POST', url: '/api/oauth/register', payload: { redirect_uris: [uri] } });
    assert.equal(res.json().error, 'invalid_client_metadata');
  }
  for (const params of [{ code_challenge_method: 'plain' }, { code_challenge: '' }, { response_type: 'token' },
    { redirect_uri: 'https://example.test/cb' }, { resource: origin + '/api/other' }, { scope: 'mcp:read billing' }]) {
    assert.equal((await authorize(params)).statusCode, 400);
  }
  config.mcpEnabled = false;
  assert.equal((await authorize()).statusCode, 404);
});

test('a browser decision uses the registered destination, account, requested scope and current role exactly once', async t => {
  const { app, begin, consent, exchange } = await fixture(t);
  const request = await begin('mcp:read');
  const url = '/api/oauth/consent?request=' + request;
  assert.equal((await app.inject({ url })).statusCode, 401);
  const info = await app.inject({ url, headers: session });
  assert.equal(info.headers['cache-control'], 'no-store');
  assert.deepEqual(info.json(), { userId, email: 'editor@example.test', clientName: 'Test client', redirectUri: callback, canWrite: false });
  const body = { request, userId, action: 'approve', scope: 'mcp:read', spaceId };
  assert.equal((await consent({ ...body, userId: randomUUID() })).statusCode, 403);
  assert.equal((await consent({ ...body, spaceId: randomUUID() })).statusCode, 403);
  assert.equal((await consent({ ...body, scope: 'mcp:read mcp:write' })).json().error, 'invalid_scope');
  const responses = await Promise.all([consent(body), consent(body)]);
  assert.deepEqual(responses.map(r => r.statusCode).sort(), [200, 400]);
  assert.equal((await app.inject({ url, headers: session })).statusCode, 400);
  const target = new URL(responses.find(r => r.statusCode === 200)!.json().redirect_to);
  assert.equal(target.searchParams.get('site'), 'demo');
  assert.equal(target.searchParams.get('state'), state);
  const code = target.searchParams.get('code')!;
  const pair = await exchange(code, { resource: origin + '/api/mcp' });
  assert.equal(pair.statusCode, 200);
  assert.equal(pair.json().scope, 'mcp:read');
  assert.equal(verifyMcpToken(pair.json().access_token)?.space, spaceId);
  assert.equal((await exchange(code)).json().error, 'invalid_grant');

  const other = await begin('mcp:read mcp:write');
  assert.equal((await consent({ ...body, request: other, scope: 'mcp:read mcp:write', spaceId: viewer })).statusCode, 403);
  const denied = await consent({ request: other, userId, action: 'deny', redirectUri: 'https://ignored.example.test' });
  const destination = new URL(denied.json().redirect_to);
  assert.equal(destination.origin, new URL(callback).origin);
  assert.equal(destination.searchParams.get('error'), 'access_denied');
  assert.equal(destination.searchParams.get('state'), state);
  assert.ok(!destination.searchParams.has('code'));
  assert.equal((await consent({ ...body, request: other })).statusCode, 400);
});

test('direct API grants still require the correct registered client and proof key', async t => {
  const { consent, exchange } = await fixture(t);
  const payload = { clientId, spaceId, redirectUri: callback, codeChallenge: challenge, scope: 'mcp:read' };
  assert.equal((await consent({ ...payload, clientId: 'other' })).statusCode, 400);
  for (const bad of [{ client_id: 'other' }, { code_verifier: 'incorrect' }]) {
    const code = new URL((await consent(payload)).json().redirect_to).searchParams.get('code')!;
    assert.equal((await exchange(code, bad)).json().error, 'invalid_grant');
    assert.equal((await exchange(code)).statusCode, 400);
  }
});

test('unused authorization state expires even without an exchange', t => {
  const pending = pendingGrants<string>();
  const now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const key = pending.store('synthetic')!;
  assert.equal(pending.get(key), 'synthetic');
  t.mock.method(Date, 'now', () => now + 10 * 60_000);
  assert.equal(pending.take(key), undefined);
});
