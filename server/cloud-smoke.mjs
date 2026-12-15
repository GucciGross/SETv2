// Run only inside the disposable SET Cloud test service with the preload in
// test/fixtures/cloud-preload.mjs. See docs/CLOUD_LAUNCH.md for setup.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { stripe } from './dist/billing/subscriptions.js';
import { one, pool } from './dist/db.js';

const env = process.env;
assert.equal(env.SET_DISPOSABLE_TEST, '1');
assert.equal(env.NODE_OPTIONS, '--import=/app/cloud-preload.mjs');
assert.match(env.STRIPE_SECRET_KEY, /^sk_test_fixture/);
assert.equal(env.SET_CLOUD_PRICE_ID, 'price_fixture');
assert.match(env.APP_URL, /^https:\/\/127\.0\.0\.1:\d+$/);

async function api(actor, method, path, payload, expected = 200, extra = {}) {
  const response = await fetch('http://127.0.0.1:4000/api' + path, {
    method, headers: { ...(actor ? { authorization: 'Bearer ' + actor.token } : {}),
      ...(payload ? { 'content-type': 'application/json' } : {}), ...extra },
    body: JSON.stringify(payload), redirect: 'error',
  });
  assert.equal(response.status, expected, method + ' ' + path + ' expected ' + expected + ' got ' + response.status);
  return response.json();
}

async function signup(name) {
  const email = randomUUID() + '@example.invalid';
  const password = randomUUID();
  assert.deepEqual(await api(null, 'POST', '/auth/register', { email, name, password }), { checkEmail: true });
  await api(null, 'POST', '/auth/login', { email, password }, 401);
  const token = readFileSync('/tmp/' + email, 'utf8');
  await api(null, 'POST', '/auth/reset', { token, password });
  await api(null, 'POST', '/auth/reset', { token, password }, 400);
  const actor = { email, password, ...await api(null, 'POST', '/auth/login', { email, password }) };
  await api(actor, 'PUT', '/users/onboarding', { welcomed: true });
  return actor;
}

function event(type, data) {
  return { id: 'evt_' + randomUUID(), object: 'event', type, livemode: false, data: { object: data } };
}
async function send(body, status = 200, invalid = false) {
  const signature = stripe.webhooks.generateTestHeaderString({
    payload: JSON.stringify(body) + (invalid ? ' ' : ''), secret: env.STRIPE_WEBHOOK_SECRET,
  });
  return api(null, 'POST', '/billing/webhook', body, status, { 'stripe-signature': signature });
}

assert.equal((await api(null, 'GET', '/meta')).deployment.edition, 'cloud');
assert.deepEqual((await api(null, 'GET', '/cloud/plan')).plan, { amount: '9.99', currency: 'USD', interval: 'month', count: 1 });
const owner = await signup('Linden');
const member = await signup('Robin');
const [locked] = (await api(owner, 'GET', '/spaces')).spaces;
assert.equal(locked.cloud.active, false);
assert.equal(locked.kind, 'team');
const lockedId = locked.id;
const path = '/spaces/' + lockedId;
const bill = path + '/subscription';
const status = async () => (await api(owner, 'GET', bill)).cloud;
await api(owner, 'GET', path + '/members?subscription=success', undefined, 402);
await api(member, 'GET', bill, undefined, 403);
await api(null, 'POST', bill + '/checkout', {}, 401);
await api(owner, 'POST', '/spaces', { name: 'Another' }, 409);
const [a,b] = await Promise.all([1,2].map(() => api(owner, 'POST', bill + '/checkout', { price: 'ignored', quantity: 23 })));
assert.equal(a.url, b.url);
assert.equal((await status()).active, false);
await api(owner, 'DELETE', '/users/me', undefined, 409);
console.log('PASS verified Cloud signup, role checks, locked content, one checkout under concurrent retries');

function state(id, patch = {}) {
  const customer = 'cus_' + id;
  const sub = {
    object: 'subscription', customer, id: 'sub_' + id, status: 'active', metadata: { setSpaceId: id },
    latest_invoice: { status: 'paid', amount_paid: 999 },
    items: { data: [{ price: { id: env.SET_CLOUD_PRICE_ID }, quantity: 1, current_period_end: Math.floor(Date.now()/1000) + 86400 }] },
    ...patch,
  };
  writeFileSync('/tmp/' + customer, JSON.stringify(sub));
  return sub;
}

const paid = event('invoice.paid', { object: 'invoice', customer: 'cus_' + lockedId });
await send(paid, 400, true);
await send({ ...paid, livemode: true }, 400);
state(lockedId, { retry: true });
await send(paid, 503);
state(lockedId);
await Promise.all([send(paid), send(paid)]);
assert.equal((await status()).active, true);
assert.equal((await one('SELECT count(*)::int n FROM cloud_billing_events WHERE event_id=$1', [paid.id])).n, 1);
await api(owner, 'POST', bill + '/checkout', {}, 409);
await api(owner, 'DELETE', '/users/me', undefined, 409);
await api(owner, 'POST', path + '/invite', { email: member.email, role: 'viewer' });
await api(member, 'GET', path + '/members');
await api(member, 'POST', bill + '/portal', {}, 403);
await api(member, 'POST', bill + '/checkout', {}, 403);
assert.equal((await api(member, 'GET', bill)).cloud.canManage, false);
const active = (await api(owner, 'POST', '/spaces', { name: 'Willow studio' })).space;
const second = '/spaces/' + active.id;
await api(owner, 'POST', second + '/subscription/checkout', {});
state(active.id);
await send(event('invoice.paid', { object: 'invoice', customer: 'cus_' + active.id }));
await api(owner, 'POST', second + '/invite', { email: member.email, role: 'viewer' });
console.log('PASS signature, test/live separation, transaction rollback, duplicate delivery, paid owner and viewer');

const pack = { object: 'checkout.session', id: 'cs_' + randomUUID(), customer: 'cus_' + lockedId,
  client_reference_id: lockedId, metadata: { spaceId: lockedId, packCents: '1000' },
  mode: 'subscription', payment_status: 'paid', currency: 'usd', amount_total: 1000 };
const balance = async () => (await api(owner, 'GET', path + '/billing')).balanceCents;
await send(event('checkout.session.completed', pack));
await send(event('checkout.session.completed', { ...pack, mode: 'payment', currency: 'eur' }));
await send(event('checkout.session.completed', { ...pack, mode: 'payment', payment_status: 'unpaid' }));
assert.equal(await balance(), 0);
for (const kind of ['checkout.session.async_payment_succeeded', 'checkout.session.completed']) {
  await send(event(kind, { ...pack, mode: 'payment', customer: 'cus_separate' }));
}
assert.equal(await balance(), 1000);
await api(owner, 'POST', path + '/billing/checkout', { amountCents: 1000 }, 503);
console.log('PASS independent subscription and prepaid ledgers, exact currency, delayed payment and replay');

state(lockedId, { cancel_at_period_end: true });
await send(event('customer.subscription.updated', { object: 'subscription', customer: 'cus_' + lockedId }));
assert.equal((await status()).cancelAtPeriodEnd, true);
assert.equal((await status()).active, true);
await one("UPDATE cloud_subscriptions SET paid_through=now()-interval '1 second' WHERE space_id=$1", [lockedId]);
await api(member, 'GET', path + '/members', undefined, 402);
state(lockedId, { status: 'past_due' });
await send(event('invoice.payment_failed', paid.data.object));
assert.equal((await status()).active, false);
await api(owner, 'POST', bill + '/checkout', {}, 409);
state(lockedId);
await send(event('invoice.paid', paid.data.object));
assert.equal((await status()).active, true);
state(lockedId, { status: 'canceled' });
await send(event('customer.subscription.deleted', { object: 'subscription', customer: 'cus_' + lockedId }));
await send(event('invoice.paid', paid.data.object)); // stale delivery
assert.equal((await status()).status, 'canceled');
assert.equal((await status()).checkoutEnabled, true);
assert.match((await api(owner, 'POST', bill + '/portal', {})).url, /^https:\/\/billing\.stripe\.com\//);
await api(owner, 'GET', path + '/members', undefined, 402);
await api(member, 'GET', path + '/members', undefined, 402);
await api(member, 'GET', second + '/members');
assert.equal((await one('SELECT count(*)::int n FROM pages WHERE space_id=$1', [lockedId])).n, 1);
writeFileSync('/tmp/cloud-browser.json', JSON.stringify({
  owner, member, lockedId, lockedName: locked.name, activeId: active.id, activeName: active.name,
}), { mode: 0o600 });
console.log('PASS expiry, renewal, cancellation, stale events, preserved data, isolated workspaces and portal recovery');
await pool.end();
