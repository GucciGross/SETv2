import test from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import type Stripe from 'stripe';
import { entitlement, publicPlan, subscriptionRoutes, withCloudStatus } from '../src/billing/subscriptions.js';
import { validatePublicDeployment } from '../src/deployment.js';
import { checkEndpoints, mailTransport, requiredEvents } from '../src/billing/preflight.js';

test('preflight reports transport precedence without credentials or delivery claims', () => {
  const smtp = { SMTP_HOST: 'smtp.example.invalid' };
  const rest = { FORWARDEMAIL_API_KEY: 'fixture' };
  assert.throws(() => mailTransport({}), /mail/);
  assert.equal(mailTransport(smtp), 'SMTP');
  assert.equal(mailTransport(rest), 'Forward Email REST');
  assert.equal(mailTransport({ ...smtp, ...rest }), 'Forward Email REST with SMTP fallback');
});

const workspace = 'garden';
const customer = 'cus_garden';
const price = 'price_monthly';
test('launch check rejects missing webhook deliveries or a portal without cancellation', () => {
  const origin = 'https://set.example';
  const hook = { url: origin + '/api/billing/webhook', livemode: false, status: 'enabled', enabled_events: requiredEvents } as Stripe.WebhookEndpoint;
  const portal = { active: true, livemode: false, features: { payment_method_update: { enabled: true },
    invoice_history: { enabled: true }, subscription_cancel: { enabled: true, mode: 'at_period_end' },
    subscription_update: { enabled: false } } } as Stripe.BillingPortal.Configuration;
  checkEndpoints(origin, [hook], portal);
  assert.throws(() => checkEndpoints(origin, [{ ...hook, enabled_events: ['invoice.paid'] }], portal), /events/);
  assert.throws(() => checkEndpoints(origin, [hook]), /portal/);
  assert.throws(() => checkEndpoints(origin, [{ ...hook, livemode: true }], portal), /webhook/);
});
const item = { price: { id: price }, quantity: 1, current_period_end: 2_000_000_000 };
const sub = (patch = {}) => ({
  id: 'sub_garden', customer, status: 'active', metadata: { setSpaceId: workspace },
  latest_invoice: { status: 'paid', amount_paid: 2700 }, items: { data: [item] },
  cancel_at_period_end: false, ...patch,
}) as unknown as Stripe.Subscription;
const catalog = [
  { id: 'team' as const, priceId: price, workspaceLimit: 1 },
  { id: 'multi' as const, priceId: 'price_multi', workspaceLimit: 5 },
];
const resolve = (...subscriptions: Stripe.Subscription[]) => entitlement(subscriptions, workspace, customer, catalog);
test('public price uses charge units and rejects metered or zero-priced plans', () => {
  const plan = { active: true, type: 'recurring', billing_scheme: 'per_unit', unit_amount: 1200, currency: 'jpy', livemode: false,
    recurring: { interval: 'month', interval_count: 1, usage_type: 'licensed' } } as Stripe.Price;
  assert.equal(publicPlan(plan).amount, '1200');
  assert.equal(publicPlan({ ...plan, currency: 'usd' }).amount, '12.00');
  assert.throws(() => publicPlan({ ...plan, unit_amount: 0 }));
  assert.throws(() => publicPlan({ ...plan, recurring: { ...plan.recurring!, usage_type: 'metered' } }));
});

test('only the paid Stripe item determines capacity, including after switching plans', () => {
  const multi = sub({ items: { data: [{ ...item, price: { id: 'price_multi' } }] } });
  assert.equal(resolve(multi)?.plan, 'multi');
  assert.equal(resolve(multi)?.workspaceLimit, 5);
  const team = sub({ metadata: { setSpaceId: workspace, plan: 'multi', workspaceLimit: '100' } });
  assert.equal(resolve(team)?.plan, 'team');
  assert.equal(resolve(team)?.workspaceLimit, 1);
  assert.equal(resolve(multi, team)?.through, null);
  assert.equal(entitlement([multi], workspace, customer, catalog.slice(0, 1))?.status, 'review');
  assert.equal(resolve(sub({ items: { ...multi.items, has_more: true } }))?.through, null);
});

test('paid access ends at the earlier of the item period and scheduled cancellation', () => {
  assert.equal(resolve(sub())?.through?.getTime(), 2e12);
  const state = resolve(sub({ cancel_at: 1_900_000_000 }));
  assert.equal(state?.status, 'active');
  assert.equal(state?.cancel, true);
  assert.equal(state?.through?.getTime(), 1.9e12);
  assert.equal(resolve(sub({ status: 'canceled' }), sub())?.status, 'active');
  assert.equal(resolve(sub({ customer: 'cus_other' })), null);
  assert.equal(resolve(sub({ metadata: { setSpaceId: 'other' } })), null);
});
test('unpaid, unexpanded, duplicate and wrong-price subscriptions cannot grant access', () => {
  for (const patch of [
    { status: 'past_due' }, { status: 'paused' }, { status: 'canceled' }, { status: 'trialing' },
    { latest_invoice: 'in_unexpanded' }, { latest_invoice: { status: 'open', amount_paid: 1 } },
    { latest_invoice: { status: 'void', amount_paid: 0 } },
    { items: { data: [{ ...item, price: { id: 'price_other' } }] } },
    { items: { data: [{ ...item, quantity: 2 }] } }, { items: { data: [item, item] } },
  ]) assert.equal(resolve(sub(patch))?.through, null);
  assert.equal(resolve(sub(), sub())?.through, null);
});

test('a paid $0 invoice from a 100% promotion code grants the period', () => {
  const state = resolve(sub({ latest_invoice: { status: 'paid', amount_paid: 0 } }));
  assert.equal(state?.status, 'active');
  assert.equal(state?.through?.getTime(), 2e12);
});
test('Community does not mount subscriptions or perform a billing lookup', async t => {
  const env = process.env;
  process.env = { ...env, SET_DEPLOYMENT_MODE: 'self-hosted' };
  const app = Fastify();
  t.after(async () => { process.env = env; await app.close(); });
  subscriptionRoutes(app);
  assert.equal((await app.inject('/spaces/anything/subscription')).statusCode, 404);
  assert.equal((await app.inject('/cloud/plan')).statusCode, 404);
  for (const [method, path] of [['POST', 'workspaces'], ['DELETE', 'workspaces/child'], ['POST', 'cancel-checkout']] as const) {
    assert.equal((await app.inject({ method, url: '/spaces/anything/subscription/' + path })).statusCode, 404);
  }
  const spaces = [{ id: 'plain', role: 'viewer' as const }];
  assert.equal(await withCloudStatus(spaces), spaces);
});
test('Cloud fails closed with partial billing or open signup without mail', () => {
  const env = {
    SET_DEPLOYMENT_MODE: 'cloud', APP_URL: 'https://set.example', WEB_ORIGIN: 'https://set.example',
    DATABASE_URL: 'postgres://example:example-only-password@db/set', JWT_SECRET: 'x'.repeat(48),
  };
  const paid = { ...env, STRIPE_SECRET_KEY: 'rk_test_fixture', STRIPE_WEBHOOK_SECRET: 'whsec_fixture', SET_CLOUD_PRICE_ID: 'price_fixture' };
  validatePublicDeployment(env);
  validatePublicDeployment(paid);
  for (const key of ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'SET_CLOUD_PRICE_ID']) {
    assert.throws(() => validatePublicDeployment({ ...paid, [key]: '' }), /Stripe/);
  }
  assert.throws(() => validatePublicDeployment({ ...env, REGISTRATION_OPEN: '1' }), /Stripe/);
  assert.throws(() => validatePublicDeployment({ ...paid, REGISTRATION_OPEN: '1' }), /email/);
  validatePublicDeployment({ ...paid, REGISTRATION_OPEN: '1', SMTP_HOST: 'example.invalid' });
  const enterprise = { ...env, SET_ENTERPRISE_DOMAIN: 'example.test', SET_ENTERPRISE_OPERATOR_IDS: '22222222-2222-4222-8222-222222222222',
    GATEWAY_ENABLED: '1', GATEWAY_URL: 'http://gateway', GATEWAY_CHAT_MODEL: 'example' };
  validatePublicDeployment(enterprise);
  assert.throws(() => validatePublicDeployment({ ...enterprise, SET_ENTERPRISE_OPERATOR_IDS: '' }), /Stripe/);
  assert.throws(() => validatePublicDeployment({ ...enterprise, REGISTRATION_OPEN: '1' }), /Stripe/);
  assert.throws(() => validatePublicDeployment({ ...enterprise, STRIPE_SECRET_KEY: 'sk_test_fixture' }), /Stripe/);
  assert.throws(() => validatePublicDeployment({ ...enterprise, SET_ENTERPRISE_OPERATOR_IDS: '*' }), /UUID/);
  for (const domain of ['', '*', 'www.example/path', 'https://set.example', 'relay.example']) {
    assert.throws(() => validatePublicDeployment({ ...enterprise, SET_ENTERPRISE_DOMAIN: domain, SET_RELAY_DOMAIN: 'relay.example' }),
      /SET_ENTERPRISE_DOMAIN/);
  }
});
