// SET_DISPOSABLE_TEST=1 node --import tsx gateway-smoke.mjs
// Real SQL and Fastify routes, simulated provider. Never accepts an endpoint,
// credentials or a project name from the caller. Requires an already cached DB image.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import Fastify from 'fastify';
import { createGateway } from './src/app.ts';
import { PostgresMeter } from './src/meter.ts';
import { configure, plan, receipt } from './src/policy.ts';

if (process.env.SET_DISPOSABLE_TEST !== '1') throw Error('Requires SET_DISPOSABLE_TEST=1');
const originalEnv = process.env;
const originalFetch = globalThis.fetch;
const project = 'set-gateway-' + randomBytes(8).toString('hex');
const cwd = mkdtempSync(join(tmpdir(), project));
const password = randomBytes(24).toString('hex');
const compose = (...args) => execFileSync('docker', ['compose', '-p', project, '-f', '-', ...args], {
  cwd, encoding: 'utf8',
  env: { ...Object.fromEntries(Object.entries(originalEnv).filter(([key]) => !key.startsWith('COMPOSE_'))),
    POSTGRES_PASSWORD: password },
  input: `
services:
  db:
    image: pgvector/pgvector@sha256:e6d8e5e37ceb25639628e11ca011b90ff6f2b7beb9c2698b2575f3b0038a4c30
    ports: ["127.0.0.1::5432"]
    environment: [POSTGRES_PASSWORD, POSTGRES_USER=set, POSTGRES_DB=set]
    tmpfs: [/var/lib/postgresql/data]
`,
});

const api = Fastify();
let pool;
const gateways = [];
try {
  compose('up', '-d', '--build', '--pull', 'never');
  const authority = compose('port', 'db', '5432').trim();
  assert.match(authority, /^127\.0\.0\.1:\d+$/);
  process.env = {
    TEMP: cwd, TMP: cwd, TMPDIR: cwd,
    DATABASE_URL: `postgres://set:${password}@${authority}/set`,
    TELEMETRY_ENABLED: '0', JWT_SECRET: randomBytes(32).toString('hex'), SET_DEPLOYMENT_MODE: 'cloud',
    GATEWAY_ENABLED: '1', GATEWAY_URL: 'http://gateway:4100/v1', GATEWAY_CHAT_MODEL: 'text',
    LLM_BASE_URL: 'http://localhost:11434/v1',
  };
  const db = await import('../server/src/db.ts');
  pool = db.pool;
  const { one, q } = db;
  for (let i = 0; i < 50; i++) {
    if (await one('SELECT 1').catch(() => null)) break;
    await wait(250);
  }
  const { migrate } = await import('../server/src/migrate.ts');
  await migrate(pool);
  const { signToken } = await import('../server/src/lib/tokens.ts');
  const { llmRoutes } = await import('../server/src/llm/routes.ts');
  const { ensureBootstrapProvider, getProvider, chatCompletion, embedTexts } = await import('../server/src/llm/router.ts');
  const { callTool } = await import('../server/src/mcp/workspace-tools.ts');
  await llmRoutes(api);
  const config = configure({ ...process.env, GATEWAY_ENABLED: '1', GATEWAY_UPSTREAM_URL: 'https://example.invalid/v1',
    GATEWAY_UPSTREAM_KEY: randomBytes(24).toString('hex'), GATEWAY_PRICES: '{"text":[0.6,2.2],"vector":[1,0]}' });
  let forwards = 0;
  let response = () => Response.json({ usage: { prompt_tokens: 1, completion_tokens: 1 }, choices: [{ message: { content: 'ok' } }] });
  const fake = async () => { forwards++; return response(); };
  const meter = new PostgresMeter(pool);
  gateways.push(createGateway(config, meter, fake), createGateway(config, new PostgresMeter(pool), fake));
  globalThis.fetch = async (url, opts) => {
    assert.equal(url.startsWith(process.env.GATEWAY_URL + '/'), true);
    assert.equal(opts.redirect, 'error');
    const r = await gateways[0].inject({ method: opts.method, url: new URL(url).pathname, headers: opts.headers, payload: opts.body });
    return new Response(r.body, { status: r.statusCode });
  };

  async function user(name) {
    const row = await one("INSERT INTO users(name,email,password_hash) VALUES ($1,$2,'disabled') RETURNING id,name,email",
      [name, name + '@example.test']);
    return { ...row, token: signToken(row) };
  }
  const owner = await user('owner'), other = await user('other'), editor = await user('editor'), viewer = await user('viewer');
  const a = randomUUID(), b = randomUUID();
  await q("INSERT INTO spaces(id,name,owner_id) VALUES ($1,'A',$2),($3,'B',$4)", [a, owner.id, b, other.id]);
  await q("INSERT INTO memberships(space_id,user_id,role) VALUES ($1,$2,'owner'),($3,$4,'owner'),($1,$5,'editor'),($1,$6,'viewer')",
    [a, owner.id, b, other.id, editor.id, viewer.id]);
  await q(`INSERT INTO cloud_subscriptions(space_id,status,paid_through)
    VALUES ($1,'active',now()+interval '1 day'),($2,'active',now()+interval '1 day')`, [a,b]);
  const request = (user, method, url, payload) => api.inject({ url, method, payload, headers: { authorization: 'Bearer ' + user.token } });
  const path = '/spaces/' + a + '/providers';
  const enable = (user = owner) => request(user, 'POST', path + '/platform', {});
  const balance = async id => Number((await one('SELECT COALESCE(sum(amount_cents),0)*10000 AS n FROM credit_ledger WHERE space_id=$1', [id])).n);
  const fund = async (space, micros) => q("INSERT INTO credit_ledger(space_id,kind,amount_cents) VALUES ($1,'grant',$2::numeric/10000)", [space,micros]);
  const caps = async billing => q(`INSERT INTO settings(space_id,data) VALUES ($1,$2)
    ON CONFLICT (space_id) DO UPDATE SET data=EXCLUDED.data`, [a, { billing }]);

  // Cloud does not inherit Community environment credentials. No MCP grants
  // by an ordinary owner or by an allowlisted non-owner.
  await ensureBootstrapProvider(a);
  assert.equal(await getProvider(a), null);
  const grant = (id, role) => callTool('grant_credits', { amountUsd: 1 }, { userId: id, role, spaceId: a });
  await assert.rejects(grant(owner.id, 'owner'), /administrator/);
  process.env.SET_PLATFORM_ADMIN_IDS = editor.id;
  await assert.rejects(grant(editor.id, 'editor'), /Owner/);
  assert.equal(await balance(a), 0);
  assert.equal((await enable(editor)).statusCode, 403);
  const issued = await Promise.all([enable(), enable()]);
  assert.deepEqual(issued.map(r => r.statusCode).sort(), [200,409]);
  assert.equal(issued.some(r => r.body.includes('sk-set-')), false);
  const p = await getProvider(a);
  assert.ok(p && p.chat_model === 'text');
  const provider = '/providers/' + p.id;
  assert.equal(await getProvider(b,p.id), null);
  assert.equal((await request(other,'POST',provider + '/test')).statusCode, 404);
  assert.equal((await request(viewer,'POST',provider + '/test')).statusCode, 403);
  const allowed = 'https://api.openai.com/v1';
  for (const input of [{ name: 'changed' }, { apiKey: null }, { baseUrl: allowed }]) {
    assert.equal((await request(owner,'PATCH',provider,input)).statusCode, 403);
  }
  for (const input of [{ baseUrl: p.base_url }, { baseUrl: allowed, apiKey: p.api_key }, { baseUrl: 'http://localhost:11434/v1' }]) {
    for (const endpoint of [path, path + '/test'])
      assert.equal((await request(editor,'POST',endpoint,{ name: 'Synthetic', ...input })).statusCode, 400);
  }
  assert.equal((await request(editor,'POST',path,{ name: 'Synthetic', baseUrl: allowed })).statusCode, 200);
  assert.equal((await request(editor,'DELETE',provider)).statusCode, 403);
  assert.deepEqual((await request(editor,'GET','/spaces/' + a + '/ai/detect-local')).json(), { servers: [] });
  assert.equal(forwards, 0);

  const payload = { model: 'text', messages: [{ role: 'user', content: 'Hello' }], max_tokens: 5 };
  const call = (app = gateways[0], space = a) => app.inject({ method: 'POST', url: '/v1/chat/completions', payload,
    headers: { authorization: 'Bearer ' + p.api_key, 'x-set-space-id': space } });
  const planned = plan(config, 'chat', payload);
  await fund(b, 1000);
  assert.equal((await call(gateways[0],b)).statusCode, 401);
  assert.equal((await call()).json().reason, 'credits_exhausted');
  await fund(a, planned.limit.micros - 1);
  assert.equal((await call()).json().reason, 'credits_exhausted');
  await fund(a, 1);
  await caps({ capTokens: planned.limit.prompt + planned.limit.completion - 1 });
  assert.equal((await call()).json().reason, 'cap_tokens');
  await caps({ capUsd: (planned.limit.micros - 1) / 1e6 });
  assert.equal((await call()).json().reason, 'cap_usd');
  await caps({});
  const identity = await meter.identify(a,p.api_key);
  await q("UPDATE cloud_subscriptions SET status='past_due' WHERE space_id=$1", [a]);
  assert.equal((await call()).statusCode, 401);
  await assert.rejects(meter.reserve(identity,planned), /credentials/);
  await q("UPDATE cloud_subscriptions SET status='active' WHERE space_id=$1", [a]);
  assert.equal(forwards, 0);

  // Two independent gateway instances race for enough fractional credit to fund exactly one hold.
  const attempts = await Promise.all(gateways.map(app => call(app)));
  assert.deepEqual(attempts.map(r => r.statusCode).sort(), [200,429]);
  assert.equal(forwards, 1);
  assert.equal(await balance(a), planned.limit.micros - 3);
  assert.equal(await balance(b), 1000);
  assert.deepEqual((await one('SELECT total_tokens,estimated,cost_usd FROM usage_events WHERE space_id=$1',[a])),
    { total_tokens: 2, estimated: false, cost_usd: '0.000003' });

  process.env.SET_PLATFORM_ADMIN_IDS = owner.id;
  await grant(owner.id, 'owner');
  let before = await balance(a);
  assert.equal(before, planned.limit.micros - 3 + 1e6);
  const messages = payload.messages;
  assert.equal((await chatCompletion(p,null,{ messages })).content, 'ok');
  await assert.rejects(chatCompletion({ ...p, base_url: allowed },null,{ messages }), /available/);
  await assert.rejects(chatCompletion({ ...p, space_id: b },null,{ messages }), /401/);
  response = () => Response.json({ data: [{ embedding: [1, 2] }], usage: { total_tokens: 9 } });
  assert.deepEqual((await embedTexts({ ...p, embed_model: 'vector' }, ['x'])).vectors, [[1,2]]);
  assert.equal(await balance(a), before - 12);
  before = await balance(a);

  // A ledger failure rolls back both tables. Replaying settlement cannot
  // release a different workspace's money or double-debit this event.
  const hold = await meter.reserve(identity,planned);
  const bits = receipt(planned,{ prompt_tokens: 1, completion_tokens: 1 });
  await meter.settle({ ...hold, spaceId: b },bits);
  await q("ALTER TABLE credit_ledger ADD CONSTRAINT synthetic_failure CHECK(kind <> 'usage') NOT VALID");
  await assert.rejects(meter.settle(hold,bits));
  assert.equal(await balance(a), before - planned.limit.micros);
  assert.equal((await one('SELECT estimated FROM usage_events WHERE id=$1',[hold.eventId])).estimated, true);
  await q('ALTER TABLE credit_ledger DROP CONSTRAINT synthetic_failure');
  await Promise.all([meter.settle(hold,bits),meter.settle(hold,bits)]);
  assert.equal(await balance(a), before - 3);
  response = () => new Response(null,{ status: 400 });
  assert.equal((await call()).statusCode, 502);
  assert.equal(await balance(a), before - 3);
  response = () => Response.json({ choices: [] });
  assert.equal((await call()).statusCode, 502);
  assert.equal(await balance(a), before - 3 - planned.limit.micros);
  assert.equal((await request(owner,'DELETE',provider)).statusCode, 200);
  assert.equal((await call()).statusCode, 401);
  assert.equal(await balance(b), 1000);
  assert.equal((await one('SELECT count(*)::int n FROM gateway_keys WHERE space_id=$1 AND revoked_at IS NOT NULL',[a])).n, 1);

  // A manually invoiced workspace has no subscription or prepaid funds.
  // Settle against the account on the original reservation, exactly once.
  const c = randomUUID(), account = randomUUID();
  await q("INSERT INTO spaces(id,name,owner_id) VALUES ($1,'Dock',$2)", [c, owner.id]);
  await q("INSERT INTO memberships(space_id,user_id,role) VALUES ($1,$2,'owner')", [c, owner.id]);
  await q(`INSERT INTO enterprise_accounts(id,name,slug,invoice_ref,request_id,fingerprint)
    VALUES ($1,'Dock','dock','test',gen_random_uuid(),'test')`, [account]);
  await q('INSERT INTO cloud_subscriptions(space_id,enterprise_id,enterprise_request_id) VALUES ($1,$2,gen_random_uuid())', [c,account]);
  assert.equal((await request(owner,'POST','/spaces/'+c+'/providers/platform',{})).statusCode,200);
  const invoiced = await meter.identify(c,(await getProvider(c)).api_key);
  const pending = await meter.reserve(invoiced,planned);
  const rejected = await meter.reserve(invoiced,planned);
  await meter.settle(rejected,null);
  await Promise.all([meter.settle(pending,bits),meter.settle(pending,bits)]);
  assert.equal((await q('SELECT id FROM credit_ledger WHERE space_id=$1',[c])).length,0);
  assert.equal((await q("SELECT id FROM notifications WHERE space_id=$1 AND type='billing'",[c])).length,0);
  assert.deepEqual(await q('SELECT enterprise_id,total_tokens,estimated,cost_usd FROM usage_events WHERE space_id=$1',[c]),
    [{ enterprise_id: account, total_tokens: 2, estimated: false, cost_usd: '0.000003' }]);
  assert.deepEqual(await q('SELECT account_id,cost_usd FROM enterprise_ai_receipts WHERE space_id=$1',[c]),
    [{ account_id: account, cost_usd: '0.000003' }]);

  process.env.SET_DEPLOYMENT_MODE = 'self-hosted';
  await ensureBootstrapProvider(b);
  assert.equal((await getProvider(b)).name, 'Default (env)');
  assert.equal((await request(owner,'GET',path)).json().gatewayEnabled, false);
  assert.equal((await request(owner,'POST',path,{ name: 'Local', baseUrl: 'http://localhost:11434/v1' })).statusCode, 200);
  console.log('PASS gateway and server routes, two tenants, subscription and grant denials, two replicas, atomic ledger, Community');
} finally {
  process.env = originalEnv;
  globalThis.fetch = originalFetch;
  try {
    await Promise.all([api, ...gateways].map(app => app.close()));
    await pool?.end();
  } finally {
    compose('stop');
    rmdirSync(cwd);
  }
}
