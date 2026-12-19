// Disposable Compose only. Mount as /app/cloud-preload.mjs in a fresh test
// container. The runtime image and product never import or select a test client.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { stripe } from './dist/billing/subscriptions.js';

const env = process.env;
assert.equal(env.SET_DISPOSABLE_TEST, '1');
assert.match(env.APP_URL, /^https:\/\/127\.0\.0\.1:\d+$/);
assert.match(env.STRIPE_SECRET_KEY, /^sk_test_fixture/);
assert.equal(env.FORWARDEMAIL_API_KEY, 'fixture');
assert.equal(env.SET_CLOUD_PRICE_ID, 'price_fixture');
assert.equal(env.SET_CLOUD_MULTI_PRICE_ID, 'price_multi');
assert.equal(env.SET_CLOUD_MULTI_WORKSPACE_LIMIT, '2');
assert.equal(env.SMTP_HOST, '');
const sessions = new Map();
const fetchLocal = globalThis.fetch;
globalThis.fetch = async (url, options) => {
  if (url.startsWith('https://models.example.invalid/api/coding/paas/v4/')) {
    assert.equal(options.headers.authorization, 'Bearer fixture-user-key');
    assert.equal(options.headers['x-set-space-id'], undefined);
    assert.equal(options.redirect, 'error');
    assert.ok(options.dispatcher);
    const body = JSON.parse(options.body);
    if (url.endsWith('/chat/completions') && body.model === 'fixture-chat')
      return Response.json({ choices: [{ message: { content: 'OK' } }] });
    if (url.endsWith('/embeddings') && body.model === 'fixture-vector')
      return Response.json({ data: [{ embedding: [1, 0, 1] }] });
    return new Response('Unsupported model', { status: 404 });
  }
  if (url === 'https://api.forwardemail.net/v1/emails') {
    const { to, text } = JSON.parse(options.body);
    assert.match(to, /^[a-z0-9-]+@example\.invalid$/);
    const token = text.match(/\/reset\?token=([a-f0-9]{64})/);
    if (token) writeFileSync('/tmp/' + to, token[1], { mode: 0o600 });
    return new Response('{}');
  }
  assert.equal(new URL(url).hostname, '127.0.0.1');
  return fetchLocal(url, options);
};
stripe.customers.create = async ({ metadata }) => ({ id: 'cus_' + metadata.setSpaceId });
const prices = new Map([[env.SET_CLOUD_PRICE_ID, 999], [env.SET_CLOUD_MULTI_PRICE_ID, 2499]]);
stripe.prices.retrieve = async id => {
  assert.ok(prices.has(id));
  return { id, product: 'prod_' + id, type: 'recurring', billing_scheme: 'per_unit', unit_amount: prices.get(id), currency: 'usd',
    recurring: { usage_type: 'licensed', interval: 'month', interval_count: 1 }, active: true, livemode: false };
};
stripe.webhookEndpoints.list = async () => ({ data: [{
  url: env.APP_URL + '/api/billing/webhook', status: 'enabled', livemode: false, enabled_events: ['*'],
}] });
stripe.billingPortal.configurations.list = async () => ({ data: [{
  active: true, livemode: false, features: {
    payment_method_update: { enabled: true }, invoice_history: { enabled: true },
    subscription_cancel: { enabled: true, mode: 'at_period_end' }, subscription_update: { enabled: false },
  },
}] });
stripe.checkout.sessions.create = async params => {
  assert.equal(params.mode, 'subscription');
  assert.equal(params.allow_promotion_codes, true);
  assert.equal(params.customer, 'cus_' + params.client_reference_id);
  const price = params.line_items[0].price;
  assert.ok(prices.has(price));
  assert.deepEqual(params.line_items, [{ price, quantity: 1 }]);
  assert.equal(params.subscription_data.metadata.setSpaceId, params.client_reference_id);
  const id = 'cs_' + randomUUID();
  const session = { id, status: 'open', url: 'https://checkout.stripe.com/' + price + '/' + id, expires_at: Math.floor(Date.now()/1000) + 3600 };
  sessions.set(id, session);
  return session;
};
stripe.checkout.sessions.retrieve = async id => sessions.get(id);
stripe.checkout.sessions.expire = async id => {
  const session = sessions.get(id);
  assert.equal(session.status, 'open');
  session.status = 'expired';
  session.url = null;
  return session;
};
stripe.billingPortal.sessions.create = async ({ customer }) => ({ url: 'https://billing.stripe.com/' + customer });
stripe.subscriptions.list = async ({ customer }) => {
  let state;
  try { state = JSON.parse(readFileSync('/tmp/' + customer, 'utf8')); }
  catch (e) { if (e.code === 'ENOENT') return { data: [] }; throw e; }
  if (state.retry) throw Error('Simulated network failure');
  return { data: [state] };
};
