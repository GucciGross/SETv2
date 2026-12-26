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
  const access = { role: 'editor' };
  const used = new Set<string>();
  t.after(async () => { Object.assign(config, old); await app.close(); });
  t.mock.method(pool, 'query', async (sql: string, values: string[]) => {
    if (sql.includes('FROM mcp_clients')) return { rows: values[0] === clientId && values[1] === callback
      ? [{ client_name: 'Test client' }] : [] };
    if (sql.includes('FROM memberships')) return { rows: values[0] !== userId ? []
      : values[1] === spaceId ? [{ role: access.role }] : values[1] === viewer ? [{ role: 'viewer' }] : [] };
    if (sql.includes('UPDATE mcp_tokens') && sql.includes('refresh_hash')) {
      if (used.has(values[6])) return { rows: [] };
      used.add(values[6]);
      return { rows: [{ agent_id: randomUUID() }] };
    }
    if (sql.includes('INSERT INTO mcp_tokens')) return { rows: [{ agent_id: randomUUID() }] };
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
  const refresh = (token: string, scope?: string) => app.inject({ method: 'POST', url: '/api/oauth/token',
    payload: { grant_type: 'refresh_token', refresh_token: token, client_id: clientId, scope } });
  return { app, authorize, begin, consent, exchange, refresh, access };
}

test('discovery uses APP_URL and retains the configured port through a proxy', async t => {
  const { app } = await fixture(t);
  const headers = { host: 'proxy.example.test', 'x-forwarded-host': 'other.example.test', 'x-forwarded-proto': 'http' };
  const resource = await app.inject({ url: '/.well-known/oauth-protected-resource/api/mcp', headers });
  assert.equal(resource.json().resource, origin + '/api/mcp');
  const server = await app.inject({ url: '/.well-known/oauth-authorization-server', headers });
  assert.equal(server.json().token_endpoint, origin + '/api/oauth/token');
  assert.deepEqual(server.json().token_endpoint_auth_methods_supported, ['none']);
  assert.deepEqual(server.json().scopes_supported, ['mcp:read', 'mcp:write', 'mcp:drafts', 'mcp:reply']);
  assert.deepEqual(resource.json().scopes_supported, server.json().scopes_supported);
});

test('reject invalid callbacks, challenges, scopes and wrong resource indicators', async t => {
  const { app, authorize } = await fixture(t);
  for (const uri of ['http://example.test/cb', 'https://example.test/cb#fragment', 'file:///tmp/cb']) {
    const res = await app.inject({ method: 'POST', url: '/api/oauth/register', payload: { redirect_uris: [uri] } });
    assert.equal(res.json().error, 'invalid_client_metadata');
  }
  for (const params of [{ code_challenge_method: 'plain' }, { code_challenge: '' }, { response_type: 'token' },
    { redirect_uri: 'https://example.test/cb' }, { resource: origin + '/api/other' }, { scope: 'mcp:read billing' },
    { scope: 'mcp:reply' }, { scope: 'mcp:drafts' }, { scope: 'mcp:write mcp:drafts' }]) {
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
  assert.deepEqual(info.json(), { userId, email: 'editor@example.test', clientName: 'Test client', redirectUri: callback, canReply: false, canWrite: false, canDrafts: false });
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

const draftRead = 'mcp:read mcp:drafts';
const draftWrite = 'mcp:read mcp:write mcp:drafts';
const codeOf = (response: { json(): { redirect_to: string } }) => new URL(response.json().redirect_to).searchParams.get('code')!;

test('omitted and ordinary scopes cannot include private drafts through approval or refresh', async t => {
  const { app, authorize, consent, exchange, refresh } = await fixture(t);
  for (const params of [{}, { scope: 'mcp:read mcp:write' }]) {
    const response = await authorize(params);
    const request = new URL(response.headers.location!, origin).searchParams.get('request')!;
    const info = await app.inject({ url: '/api/oauth/consent?request=' + request, headers: session });
    assert.equal(info.json().canDrafts, false);
    assert.equal(info.json().canReply, !params.scope);
    const grant = { action: 'approve', userId, spaceId, request };
    assert.equal((await consent({ ...grant, scope: draftWrite })).json().error, 'invalid_scope');
    const code = codeOf(await consent({ ...grant, scope: 'mcp:read mcp:write' }));
    const token = (await exchange(code)).json().refresh_token;
    assert.equal((await refresh(token, draftRead)).json().error, 'invalid_scope');
    assert.equal((await refresh(token)).json().scope, 'mcp:read mcp:write');
  }
});

test('reply access needs a matching client request, consent and a current author role', async t => {
  const { app, begin, consent, exchange, refresh, access } = await fixture(t);
  const scope = 'mcp:read mcp:reply';
  const grant = { action: 'approve', userId, spaceId, scope };
  const read = await begin('mcp:read');
  assert.equal((await consent({ ...grant, request: read })).json().error, 'invalid_scope');
  const request = await begin('mcp:reply mcp:read');
  const info = (await app.inject({ url: '/api/oauth/consent?request=' + request, headers: session })).json();
  assert.equal(info.canReply, true);
  assert.equal(info.canWrite, false);
  assert.equal(info.canDrafts, false);
  assert.equal((await consent({ ...grant, request, scope: 'mcp:read mcp:write' })).json().error, 'invalid_scope');
  assert.equal((await consent({ ...grant, request, spaceId: viewer })).statusCode, 403);
  const direct = { clientId, spaceId, redirectUri: callback, codeChallenge: challenge, scope };
  assert.equal((await consent({ ...direct, spaceId: viewer })).statusCode, 403);
  const issued = (await exchange(codeOf(await consent({ ...grant, request })))).json();
  assert.equal(issued.scope, scope);
  for (const wider of ['mcp:read mcp:write', draftRead]) {
    assert.equal((await refresh(issued.refresh_token, wider)).json().error, 'invalid_scope');
  }
  const rotated = (await refresh(issued.refresh_token)).json();
  assert.equal(rotated.scope, scope);
  const code = codeOf(await consent(direct));
  access.role = 'viewer';
  assert.equal((await exchange(code)).json().error, 'invalid_grant');
  assert.equal((await refresh(rotated.refresh_token)).json().error, 'invalid_grant');
  assert.equal((await refresh(rotated.refresh_token, 'mcp:read')).json().scope, 'mcp:read');
});

test('an editor can decline draft access or grant it independently of workspace write access', async t => {
  const { app, begin, consent, exchange, refresh } = await fixture(t);
  const grant = { action: 'approve', userId, spaceId };
  const requested = await begin('mcp:drafts mcp:write mcp:read');
  const narrow = codeOf(await consent({ ...grant, request: requested, scope: 'mcp:read mcp:write' }));
  assert.equal((await exchange(narrow)).json().scope, 'mcp:read mcp:write');
  const request = await begin(draftRead);
  const info = (await app.inject({ url: '/api/oauth/consent?request=' + request, headers: session })).json();
  assert.equal(info.canDrafts, true);
  assert.equal(info.canWrite, false);
  assert.equal((await consent({ ...grant, request, scope: draftWrite })).json().error, 'invalid_scope');
  assert.equal((await consent({ ...grant, request, scope: draftRead, spaceId: viewer })).statusCode, 403);
  const code = codeOf(await consent({ ...grant, request, scope: draftRead }));
  const pair = (await exchange(code)).json();
  assert.equal(verifyMcpToken(pair.access_token)?.scope, draftRead);
  assert.equal((await refresh(pair.refresh_token, draftWrite)).json().error, 'invalid_scope');
  const reduced = (await refresh(pair.refresh_token, 'mcp:read')).json();
  assert.equal(verifyMcpToken(reduced.access_token)?.scope, 'mcp:read');
  assert.equal((await refresh(pair.refresh_token)).json().error, 'invalid_grant');
  assert.equal((await refresh(reduced.refresh_token, draftRead)).json().error, 'invalid_scope');
});

test('direct draft grants check roles at approval, exchange and refresh', async t => {
  const { consent, exchange, refresh, access } = await fixture(t);
  const grant = { clientId, spaceId, redirectUri: callback, codeChallenge: challenge, scope: draftWrite };
  assert.equal((await consent({ ...grant, scope: 'mcp:drafts' })).statusCode, 400);
  assert.equal((await consent({ ...grant, spaceId: viewer })).statusCode, 403);
  const pair = (await exchange(codeOf(await consent(grant)))).json();
  assert.equal(pair.scope, draftWrite);
  const stale = codeOf(await consent(grant));
  access.role = 'viewer';
  assert.equal((await exchange(stale)).json().error, 'invalid_grant');
  assert.equal((await refresh(pair.refresh_token)).json().error, 'invalid_grant');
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

test('Run in SET is an independent browser choice and requires reply access at exchange', async t => {
  const { app, begin, exchange, consent, access } = await fixture(t);
  const scope = 'mcp:read mcp:write';
  const request = await begin(scope);
  const form = { action: 'approve', userId, spaceId, request, scope, runInSet: true };
  const info = await app.inject({ url: '/api/oauth/consent?request=' + request, headers: session });
  assert.equal(info.json().canRunInSet, true);
  assert.equal((await consent({ ...form, scope: 'mcp:read' })).json().error, 'invalid_scope');
  assert.equal((await consent({ ...form, runInSet: 'true' })).statusCode, 400);
  assert.equal((await consent({ ...form, spaceId: viewer })).statusCode, 403);
  const direct = { spaceId, clientId, redirectUri: callback, codeChallenge: challenge, scope };
  assert.equal((await consent({ ...direct, runInSet: true })).statusCode, 400);

  // Extra client parameters never opt in. Only a new installation from a
  // confirmed browser decision should even enter the pickup transaction.
  const normal = codeOf(await consent({ ...direct }));
  assert.equal((await exchange(normal, { runInSet: 'true' })).statusCode, 200);
  const code = codeOf(await consent(form));
  access.role = 'viewer';
  assert.equal((await exchange(code)).json().error, 'invalid_grant');
  access.role = 'owner';
  assert.equal((await exchange(code)).statusCode, 400);
});

test('a new MCP grant and its optional server pickup commit together or roll back', async t => {
  const { begin, consent, exchange } = await fixture(t);
  const scope = 'mcp:read mcp:reply';
  const agent = randomUUID();
  const events: string[] = [];
  let available = true;
  t.mock.method(pool, 'connect', async () => ({
    release: () => events.push('release'),
    query: async (sql: string, values: unknown[]) => {
      const rows = (value: object) => ({ rows: [value] });
      if (['BEGIN','COMMIT','ROLLBACK'].includes(sql)) return events.push(sql);
      if (sql.includes('INSERT INTO mcp_tokens')) {
        assert.deepEqual(values.slice(0, 4), [userId, spaceId, clientId, scope]);
        events.push('grant');
        return rows({ agent_id: agent });
      }
      if (sql.includes('FROM workspace_agents')) {
        assert.deepEqual(values, [spaceId, userId, agent]);
        return rows({ policy: 'granted', client_id: clientId, pickup_id: null, pickup_provider: null, pickup_mode: 'client' });
      }
      if (sql.includes('FROM agent_assignment_grants')) return rows({ scope });
      if (sql.includes('UPDATE workspace_agents')) {
        assert.deepEqual(values, [agent, true, 'set', undefined]);
        events.push('pickup');
        return rows({ pickup_id: randomUUID(), pickup_mode: 'set', pickup_provider: null });
      }
      if (sql.includes('INSERT INTO agent_events')) {
        if (!available) throw new Error('Audit unavailable');
        assert.deepEqual(values, [spaceId, userId, agent, 'background_enabled']);
        return events.push('audit');
      }
      throw new Error('Unexpected installation query');
    },
  }));
  const prepare = async () => codeOf(await consent({
    request: await begin(scope), action: 'approve', userId, spaceId, scope, runInSet: true,
  }));
  const code = await prepare();
  assert.deepEqual(events, []);
  const granted = await exchange(code);
  assert.equal(granted.json().installation_id, agent);
  assert.equal(granted.json().scope, scope);
  assert.deepEqual(events.splice(0), ['BEGIN','grant','pickup','audit','COMMIT','release']);
  available = false;
  const other = await prepare();
  assert.equal((await exchange(other)).statusCode, 500);
  assert.deepEqual(events, ['BEGIN','grant','pickup','ROLLBACK','release']);
  assert.equal((await exchange(other)).statusCode, 400);
});
