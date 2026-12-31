import Fastify from 'fastify';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test, type TestContext } from 'node:test';
import { config } from '../src/config.js';
import { pool } from '../src/db.js';

// Load the Cloud-only catalog with synthetic settings. Never use operator keys.
const original = process.env;
const env = { ...original, SET_DEPLOYMENT_MODE: 'cloud', SET_CLOUD_PRICE_ID: 'price_team',
  SET_CLOUD_MULTI_PRICE_ID: 'price_multi', SET_CLOUD_MULTI_WORKSPACE_LIMIT: '5',
  STRIPE_SECRET_KEY: 'rk_test_fixture', STRIPE_WEBHOOK_SECRET: 'whsec_fixture' };
process.env = env;
const { BILLING_TOOLS } = await import('../src/billing/tools.js');
const { stripe, subscriptionRoutes } = await import('../src/billing/subscriptions.js');
process.env = original;

function setup(t: TestContext, role = 'owner') {
  const appUrl = config.appUrl;
  config.appUrl = 'https://set.example.invalid/';
  process.env = { ...env };
  t.after(() => { config.appUrl = appUrl; process.env = original; });
  const ctx = { role, userId: randomUUID(), spaceId: randomUUID() };
  const membership = { role, active: true };
  const row = {
    space_id: ctx.spaceId, plan: 'multi', active: true, status: 'active', paid_through: new Date('2031-03-01'),
    cancel_at_period_end: false, workspace_limit: '5', used: 3, owns_payer: true,
    billing_space_id: null as string | null, subscription_id: 'sub_private', customer_id: 'cus_private',
    checkout_id: 'cs_private', name: 'Secret sibling',
  };
  const db = t.mock.method(pool, 'query', async (sql: string, params: unknown[]) => {
    assert.match(sql, /^SELECT /);
    if (sql.includes('FROM cloud_subscriptions b')) {
      assert.deepEqual(params, [[ctx.spaceId], null]);
      return { rows: [row] };
    }
    assert.match(sql, /FROM memberships WHERE user_id/);
    assert.deepEqual(params, [ctx.userId, ctx.spaceId]);
    return { rows: [membership] };
  });
  const forbidden = async () => { throw Error('Unexpected external request'); };
  const outbound = [
    t.mock.method(stripe!.prices, 'retrieve', forbidden),
    t.mock.method(stripe!.billingPortal.sessions, 'create', forbidden),
    t.mock.method(stripe!.checkout.sessions, 'create', forbidden),
    t.mock.method(globalThis, 'fetch', forbidden),
  ];
  t.after(() => { for (const request of outbound) assert.equal(request.mock.callCount(), 0); });
  const run = (name: string, args: unknown = {}) => BILLING_TOOLS.find(tool => tool.name === name)!.run(args, ctx);
  return { run, row, membership, db, ctx };
}

test('read-only Cloud tools report workspace counts and local plan options without calling Stripe', async t => {
  const { run, row } = setup(t);
  assert.equal(BILLING_TOOLS.length, 3);
  for (const tool of BILLING_TOOLS) {
    assert.equal(tool.scope, 'mcp:read');
    assert.equal(tool.annotations.readOnlyHint, true);
    assert.equal(tool.annotations.openWorldHint, false);
  }
  assert.deepEqual(await run('list_cloud_plans'), { plans: [
    { id: 'team', workspaceLimit: 1, price: null }, { id: 'multi', workspaceLimit: 5, price: null },
  ] });
  assert.deepEqual(await run('get_cloud_subscription'), {
    active: true, status: 'active', covered: false, plan: 'multi', canManage: true,
    paidThrough: row.paid_through, cancelAtPeriodEnd: false, used: 3, workspaceLimit: 5, remaining: 2,
  });
});

test('an invoiced workspace exposes no billing reference, checkout or prepaid requirement', async t => {
  const { run, row } = setup(t);
  Object.assign(row, { enterprise_id: crypto.randomUUID(), invoice_ref: 'private', status: 'unsubscribed', plan: null,
    checkout_id: null, subscription_id: null, customer_id: null, paid_through: null });
  assert.deepEqual(await run('get_cloud_subscription'), {
    active: true, status: 'active', covered: false, plan: 'enterprise', canManage: false,
  });
  const handoff = await run('review_cloud_billing', { action: 'portal' });
  assert.ok('nextStep' in handoff && handoff.nextStep.includes('invoiced separately'));
  assert.doesNotMatch(JSON.stringify(handoff), /private|stripe/i);
});

test('owner billing handoffs always point to the connected SET workspace and never take a target', async t => {
  const { run, ctx, row } = setup(t);
  const url = config.appUrl + 'app/space/' + ctx.spaceId + '/settings?tab=billing';
  for (const action of ['subscription', 'portal', 'link', 'unlink']) {
    const result = await run('review_cloud_billing', { action });
    assert.ok('reviewUrl' in result && result.nextStep);
    assert.deepEqual(result, { action, nextStep: result.nextStep, reviewUrl: url, changed: false });
    assert.doesNotMatch(JSON.stringify(result), /stripe\.com|private|Secret sibling/);
  }
  row.billing_space_id = randomUUID();
  assert.deepEqual(await run('get_cloud_subscription'), {
    active: true, status: 'active', plan: 'multi', covered: true, canManage: false,
  });
  const handoff = await run('review_cloud_billing', { action: 'portal' });
  assert.ok('reviewUrl' in handoff && handoff.reviewUrl === url);
  assert.ok(!JSON.stringify(handoff).includes(row.billing_space_id));
  for (const tool of BILLING_TOOLS) {
    await assert.rejects(run(tool.name, { action: 'link', spaceId: randomUUID() }), /arguments/);
  }
  await assert.rejects(run('review_cloud_billing', { action: 'checkout' }), /Choose/);
});

for (const role of ['viewer', 'editor']) {
  test(role + ' sees coverage without billing management or related workspace details', async t => {
    const { run } = setup(t, role);
    assert.deepEqual(await run('get_cloud_subscription'), {
      active: true, status: 'active', plan: 'multi', covered: false, canManage: false,
    });
    await assert.rejects(run('review_cloud_billing', { action: 'link' }), /owner/);
  });
}

test('inactive, stale and non-Cloud grants cannot retrieve billing details', async t => {
  const { run, membership, db } = setup(t);
  membership.role = 'viewer';
  await assert.rejects(run('review_cloud_billing', { action: 'unlink' }), /membership/);
  membership.role = 'owner';
  membership.active = false;
  await assert.rejects(run('get_cloud_subscription'), /membership/);
  await assert.rejects(run('list_cloud_plans'), /membership/);
  process.env.SET_DEPLOYMENT_MODE = 'self-hosted';
  await assert.rejects(run('get_cloud_subscription'), /SET Cloud/);
  assert.equal(db.mock.callCount(), 3);
});

test('an incomplete price catalog can recover without refetching the healthy plan', async t => {
  process.env = { ...env };
  t.after(() => { process.env = original; });
  const app = Fastify();
  t.after(() => app.close());
  subscriptionRoutes(app);
  const start = Date.now();
  const calls: string[] = [];
  t.mock.method(stripe!.prices, 'retrieve', async (id: string) => {
    calls.push(id);
    if (id === 'price_team' && calls.length === 1) throw Error('Offline');
    return { active: true, type: 'recurring', billing_scheme: 'per_unit', unit_amount: 1200,
      currency: 'usd', livemode: false, recurring: { interval: 'month', interval_count: 1, usage_type: 'licensed' } };
  });
  const partial = await app.inject('/cloud/plan');
  assert.equal(partial.headers['cache-control'], 'no-store');
  assert.deepEqual(partial.json().plans.map((plan: { id: string }) => plan.id), ['multi']);
  t.mock.method(Date, 'now', () => start + 5000);
  const retry = await app.inject('/cloud/plan');
  assert.equal(retry.headers['cache-control'], 'public, max-age=60');
  assert.equal(retry.json().plans.length, 2);
  assert.deepEqual(calls, ['price_team', 'price_multi', 'price_team']);
});
