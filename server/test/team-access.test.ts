import test from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import { config } from '../src/config.js';
import { pool } from '../src/db.js';
import { signToken } from '../src/lib/tokens.js';
import { oidcRoutes, oidcEnabled } from '../src/auth/oidc.js';
import { spaceRoutes } from '../src/spaces/routes.js';

test('team role checks reject demotion, non-owners and missing targets, with silent retries', async t => {
  const app = Fastify();
  t.after(() => app.close());
  await spaceRoutes(app);
  const id = crypto.randomUUID(), space = crypto.randomUUID(), target = crypto.randomUUID();
  const token = signToken({ id, name: 'Owner', email: 'owner@example.invalid' });
  let role = 'viewer', state = 'protected', events = 0;
  t.mock.method(pool, 'query', (async (sql: string, args: string[]) => {
    if (sql.includes('INSERT INTO activities')) { events++; return { rows: [] }; }
    if (sql.includes('WITH target')) {
      assert.deepEqual(args, [space, target, 'editor', id]);
      assert.match(sql, /s.owner_id = m.user_id/);
      assert.match(sql, /NOT t.protected AND t.role <> /);
      return { rows: state === 'absent' ? [] : [{ protected: state === 'protected', changed: state === 'change' }] };
    }
    return { rows: [{ role }] };
  }) as any);
  const patch = async () => (await app.inject({ method: 'PATCH', url: '/spaces/' + space + '/members/' + target,
    headers: { authorization: 'Bearer ' + token }, payload: { role: 'editor' } })).statusCode;
  assert.equal(await patch(), 403);
  role = 'editor';
  assert.equal(await patch(), 403);
  role = 'owner';
  assert.equal(await patch(), 409);
  state = 'absent';
  assert.equal(await patch(), 404);
  state = 'change';
  assert.equal(await patch(), 200);
  state = 'retry';
  assert.equal(await patch(), 200);
  assert.equal(events, 1);
});

test('Slack checks team and verified email before matching an existing account', async t => {
  const app = Fastify();
  const original = { ...config.oidc }, open = config.registrationOpen;
  t.after(async () => { config.oidc = original; config.registrationOpen = open; await app.close(); });
  Object.assign(config.oidc, { issuer: 'https://slack.com', clientId: 'fixture', clientSecret: 'fixture', slackTeamId: '' });
  assert.equal(oidcEnabled(), false);
  config.oidc.slackTeamId = 'T123';
  config.registrationOpen = false;
  await oidcRoutes(app);
  let team = 'T456', verified = true, queries = 0, exists = false;
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url.endsWith('openid-configuration')) return Response.json({
      authorization_endpoint: 'https://slack.com/openid/connect/authorize',
      token_endpoint: 'https://slack.com/token', userinfo_endpoint: 'https://slack.com/info',
    });
    if (url.endsWith('/token')) return Response.json({ access_token: 'fixture' });
    return Response.json({ ok: true, sub: 'U123', 'https://slack.com/team_id': team,
      email: 'test@example.invalid', email_verified: verified });
  });
  t.mock.method(pool, 'query', (async (sql: string) => {
    queries++;
    assert.match(sql, /SELECT .* FROM users/);
    return { rows: exists ? [{ id: crypto.randomUUID(), email: 'test@example.invalid', name: 'Test', session_version: 0 }] : [] };
  }) as any);
  async function signIn() {
    const login = await app.inject('/auth/oidc/login');
    const params = new URL(login.headers.location!).searchParams;
    assert.equal(params.get('team'), 'T123');
    const response = await app.inject({ url: '/auth/oidc/callback?code=fixture&state=' + params.get('state'),
      cookies: { set_oidc_state: login.cookies[0].value } });
    return response.headers.location!;
  }
  assert.match(await signIn(), /slack_workspace_denied/);
  team = 'T123'; verified = false;
  assert.match(await signIn(), /unverified_email/);
  assert.equal(queries, 0);
  verified = true;
  assert.match(await signIn(), /registration_closed/);
  exists = true;
  assert.match(await signIn(), /set_token=/);
});
