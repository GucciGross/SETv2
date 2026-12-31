import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import Fastify from 'fastify';

test('old checkout routes reject new purchases and saved sessions while existing owners retain recovery', async t => {
  const original = process.env;
  process.env = {
    SET_DEPLOYMENT_MODE: 'cloud', APP_URL: 'https://set.example.invalid', JWT_SECRET: randomUUID(),
    REGISTRATION_OPEN: '1', GATEWAY_ENABLED: '1', GATEWAY_URL: 'https://gateway.example.invalid',
    SET_CLOUD_PRICE_ID: 'price_team', SET_CLOUD_MULTI_PRICE_ID: 'price_multi',
    STRIPE_SECRET_KEY: 'rk_test_fixture', STRIPE_WEBHOOK_SECRET: 'whsec_fixture',
  };
  t.after(() => { process.env = original; });
  const { billingRoutes } = await import('../src/billing/routes.js');
  const { stripe, webhookSecret } = await import('../src/billing/subscriptions.js');
  const { signToken } = await import('../src/lib/tokens.js');
  const { installSessionGuard } = await import('../src/auth/session.js');
  const { pool } = await import('../src/db.js');
  assert.ok(stripe && webhookSecret);
  const forbidden = async () => { throw Error('Unexpected provider request'); };
  const requests = [
    t.mock.method(stripe.checkout.sessions, 'create', forbidden),
    t.mock.method(stripe.checkout.sessions, 'retrieve', forbidden),
    t.mock.method(stripe.checkout.sessions, 'expire', forbidden),
    t.mock.method(stripe.customers, 'create', forbidden),
    t.mock.method(stripe.products, 'create', forbidden),
    t.mock.method(stripe.prices, 'create', forbidden),
    t.mock.method(stripe.prices, 'retrieve', forbidden),
    t.mock.method(stripe.prices, 'list', forbidden),
  ];
  const space = randomUUID(), base = '/api/spaces/' + space;
  const invoices = t.mock.method(stripe.subscriptions, 'list', async ({ customer }) => {
    assert.equal(customer, 'cus_saved');
    return { data: [{ id: 'sub_saved', customer, metadata: { setSpaceId: space }, status: 'active',
      latest_invoice: { status: 'paid' }, cancel_at_period_end: true,
      items: { data: [{ price: { id: 'price_team' }, quantity: 1, current_period_end: Math.floor(Date.now()/1000) + 86400 }] },
    }] };
  });
  const portal = t.mock.method(stripe.billingPortal.sessions, 'create', async ({ customer }) => {
    assert.equal(customer, 'cus_saved');
    return { url: 'https://portal.example.invalid/history' };
  });
  const db = new PGlite();
  const app = Fastify();
  t.after(async () => { await app.close(); await db.close(); });
  await db.exec(`CREATE TABLE users (id uuid PRIMARY KEY, session_version int DEFAULT 0);
    CREATE TABLE revoked_sessions (session_id text PRIMARY KEY, expires_at timestamptz);
    CREATE TABLE spaces (id uuid PRIMARY KEY, name text);
    CREATE TABLE memberships (space_id uuid, user_id uuid, role text);
    CREATE TABLE usage_events (created_at timestamptz);`);
  for (const migration of ['026_credits', '115_cloud_subscriptions', '116_cloud_workspace_plans', '180_enterprise_accounts']) {
    await db.exec(readFileSync(new URL('../sql/' + migration + '.sql', import.meta.url), 'utf8'));
  }
  const query = async (sql: string, args: unknown[] = []) => {
    const result = await db.query(sql, args);
    return { ...result, rowCount: result.rows.length || result.affectedRows };
  };
  t.mock.method(pool, 'query', query as any);
  const transactions = t.mock.method(pool, 'connect', (async () => ({ query, release() {} })) as any);
  installSessionGuard(app);
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (req, body, done) => {
    (req as any).rawBody = body;
    done(null, JSON.parse(String(body)));
  });
  await app.register(billingRoutes, { prefix: '/api' });
  const headers = async (role: string) => {
    const id = randomUUID();
    await query('INSERT INTO users(id) VALUES ($1)', [id]);
    await query('INSERT INTO memberships VALUES ($1,$2,$3)', [space, id, role]);
    return { authorization: 'Bearer ' + signToken({ id, name: role, email: role + '@example.invalid' }) };
  };
  const owner = await headers('owner'), viewer = await headers('viewer');
  await query("INSERT INTO spaces VALUES ($1,'Garden')", [space]);
  const subscription = base + '/subscription';
  const checkout = subscription + '/checkout?plan=multi&subscription=success';
  const post = (url: string, payload: object, headers = owner) => app.inject({ method: 'POST', url, payload, headers });
  const denied = async (url: string, payload: object) => {
    const result = await post(url, payload);
    assert.equal(result.statusCode, 410);
    assert.equal(result.headers['cache-control'], 'no-store');
    assert.ok(!result.headers.location && !('url' in result.json()));
  };
  assert.equal((await app.inject(checkout)).statusCode, 404);
  assert.equal((await app.inject(base + '/billing/checkout?amountCents=1000')).statusCode, 404);
  assert.equal((await app.inject({ method: 'POST', url: checkout })).statusCode, 401);
  assert.equal((await post(checkout, {}, viewer)).statusCode, 403);
  await Promise.all([denied(checkout, {}), denied(checkout, { plan: 'multi' })]);
  assert.deepEqual((await query('SELECT * FROM cloud_subscriptions')).rows, []);
  await query(`INSERT INTO cloud_subscriptions (space_id,customer_id,checkout_id,checkout_plan,checkout_until)
    VALUES ($1,'cus_saved','cs_open','team',now()+interval '1 hour')`, [space]);
  const status = async () => (await app.inject({ url: subscription, headers: owner })).json().cloud;
  const pending = await status();
  assert.equal(pending.status, 'pending');
  assert.equal(pending.checkoutEnabled, false);
  await denied(checkout, { plan: 'team', checkout_id: 'cs_open' });
  assert.deepEqual(await status(), pending);
  await query(`UPDATE cloud_subscriptions SET status='active', subscription_id='sub_saved', plan='team',
    paid_through=now()+interval '1 day', checkout_id=NULL, checkout_plan=NULL, checkout_until=NULL`);
  await query("INSERT INTO credit_ledger(space_id,kind,amount_cents,ref) VALUES ($1,'purchase',1000,'cs_receipt')", [space]);
  assert.equal((await post(base + '/billing/checkout', { amountCents: 1000 }, viewer)).statusCode, 403);
  await denied(base + '/billing/checkout', { amountCents: 1000 });
  const billing = (await app.inject({ url: base + '/billing', headers: owner })).json();
  assert.equal(billing.enabled, false);
  assert.deepEqual(billing.packs, []);
  assert.equal(billing.balanceCents, 1000);
  assert.equal(billing.history[0].ref, 'cs_receipt');
  assert.equal((await status()).active, true);
  await query("UPDATE cloud_subscriptions SET status='past_due'");
  await denied(checkout, { plan: 'team' });
  assert.equal(transactions.mock.callCount(), 0);
  assert.equal(portal.mock.callCount(), 0);
  assert.equal(invoices.mock.callCount(), 0);

  // A signed renewal for the existing subscription can restore access once.
  const payload = JSON.stringify({ id: 'evt_saved', type: 'invoice.paid', livemode: false,
    data: { object: { object: 'invoice', customer: 'cus_saved' } } });
  const signature = stripe.webhooks.generateTestHeaderString({ payload, secret: webhookSecret });
  const send = (sig: string) => app.inject({ method: 'POST', url: '/api/billing/webhook', payload,
    headers: { 'content-type': 'application/json', 'stripe-signature': sig } });
  assert.equal((await send('invalid')).statusCode, 400);
  assert.equal((await status()).active, false);
  for (let i = 0; i < 2; i++) assert.equal((await send(signature)).statusCode, 200);
  assert.equal(invoices.mock.callCount(), 1);
  assert.equal((await status()).active, true);
  assert.equal((await status()).cancelAtPeriodEnd, true);
  assert.deepEqual((await query('SELECT event_id FROM cloud_billing_events')).rows, [{ event_id: 'evt_saved' }]);
  await query("UPDATE cloud_subscriptions SET status='canceled'");
  await denied(checkout, { plan: 'team' });
  assert.equal((await post(subscription + '/portal', {}, viewer)).statusCode, 403);
  assert.deepEqual((await post(subscription + '/portal', {})).json(), { url: 'https://portal.example.invalid/history' });
  assert.equal(portal.mock.callCount(), 1);
  for (const request of requests) assert.equal(request.mock.callCount(), 0);
});
