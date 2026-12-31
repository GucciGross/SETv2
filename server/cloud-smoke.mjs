// Run only inside the disposable SET Cloud test service with the preload in
// test/fixtures/cloud-preload.mjs. See docs/CLOUD_LAUNCH.md for setup.
import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { readFileSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { stripe } from './dist/billing/subscriptions.js';
import { one, pool, q } from './dist/db.js';
import { signToken } from './dist/lib/tokens.js';

const env = process.env;
assert.equal(env.SET_DISPOSABLE_TEST, '1');
assert.equal(env.NODE_OPTIONS, '--import=/app/cloud-preload.mjs');
assert.match(env.STRIPE_SECRET_KEY, /^sk_test_fixture/);
assert.equal(env.SET_CLOUD_PRICE_ID, 'price_fixture');
assert.equal(env.SET_CLOUD_MULTI_PRICE_ID, 'price_multi');
assert.equal(env.SET_CLOUD_MULTI_WORKSPACE_LIMIT, '2');
assert.equal(env.SET_ENTERPRISE_DOMAIN, 'set.localhost');
assert.equal(env.SET_ENTERPRISE_OPERATOR_IDS, '00000000-0000-4000-8000-000000000001');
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

// Populate historical state only inside the disposable service. The test has
// no switch to enable signup or purchases in the application.
async function workspace(userId, name) {
  const space = await one("INSERT INTO spaces(name,kind,icon,owner_id) VALUES ($1,'team','',$2) RETURNING *", [name, userId]);
  await q("INSERT INTO memberships(user_id,space_id,role) VALUES ($1,$2,'owner')", [userId, space.id]);
  return space;
}

async function existingAccount(name) {
  const email = randomUUID() + '@example.invalid';
  const password = randomUUID();
  await api(null, 'POST', '/auth/register', { email, name, password }, 403);
  assert.equal(await one('SELECT id FROM users WHERE email=$1', [email]), null);
  const { id } = await one('INSERT INTO users(email,name,password_hash) VALUES ($1,$2,$3) RETURNING id',
    [email, name, await bcrypt.hash(password, 10)]);
  await workspace(id, name + ' workspace');
  const actor = { email, password, ...await api(null, 'POST', '/auth/login', { email, password }) };
  await api(actor, 'PUT', '/users/onboarding', { welcomed: true });
  return actor;
}

async function pendingSession(id, plan = 'team') {
  const session = 'cs_fixture_' + randomUUID();
  await q(`INSERT INTO cloud_subscriptions(space_id,customer_id,checkout_id,checkout_plan,checkout_until)
    VALUES ($1,$2,$3,$4,now()+interval '1 hour') ON CONFLICT (space_id) DO UPDATE
    SET customer_id=excluded.customer_id, checkout_id=excluded.checkout_id, checkout_plan=excluded.checkout_plan,
      checkout_until=excluded.checkout_until`, [id, 'cus_' + id, session, plan]);
  return session;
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
assert.equal((await api(null, 'GET', '/meta')).registrationOpen, false);
assert.deepEqual(await api(null, 'GET', '/cloud/plan'), { plan: null, plans: [] });
const owner = await existingAccount('Linden');
const member = await existingAccount('Robin');
const [locked] = (await api(owner, 'GET', '/spaces')).spaces;
const [foreign] = (await api(member, 'GET', '/spaces')).spaces;
assert.equal(locked.cloud.active, false);
assert.equal(locked.cloud.canLink, true);
assert.equal(locked.kind, 'team');
const lockedId = locked.id;
const path = '/spaces/' + lockedId;
const bill = path + '/subscription';
const status = async () => (await api(owner, 'GET', bill)).cloud;
await api(owner, 'GET', path + '/access', undefined, 402);
await api(owner, 'GET', path + '/members?subscription=success', undefined, 402);
await api(member, 'GET', bill, undefined, 403);
await api(null, 'POST', bill + '/checkout', {}, 401);
await api(owner, 'POST', '/spaces', { name: 'Another' }, 403);
for (const plan of ['team', 'multi']) {
  const denied = await api(owner, 'POST', bill + '/checkout', { plan }, 410);
  assert.ok(!('url' in denied));
}
assert.equal(await one('SELECT * FROM cloud_subscriptions WHERE space_id=$1', [lockedId]), null);
await pendingSession(lockedId);
await Promise.all([1, 2].map(() => api(owner, 'POST', bill + '/checkout', { plan: 'team' }, 410)));
assert.equal((await status()).checkoutEnabled, false);
assert.equal((await status()).checkoutPlan, 'team');
assert.equal((await status()).canLink, false);
assert.equal((await status()).active, false);
await api(owner, 'DELETE', '/users/me', undefined, 409);
console.log('PASS closed signup, existing login, role checks and denied checkout retries');

function state(id, patch = {}, price = env.SET_CLOUD_PRICE_ID) {
  const customer = 'cus_' + id;
  const sub = {
    object: 'subscription', customer, id: 'sub_' + id, status: 'active', metadata: { setSpaceId: id },
    latest_invoice: { status: 'paid', amount_paid: price === env.SET_CLOUD_MULTI_PRICE_ID ? 2499 : 999 },
    items: { data: [{ price: { id: price }, quantity: 1, current_period_end: Math.floor(Date.now()/1000) + 86400 }] },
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
assert.equal((await status()).plan, 'team');
assert.equal((await status()).workspaceLimit, 1);
assert.deepEqual((await api(owner, 'GET', path + '/pages')).pages, []);
const proof = { title: 'Print check', markdown: 'Keep the first sheet in the blue folder.' };
const { page: firstPage } = await api(owner, 'POST', '/pages', { spaceId: lockedId, ...proof });
assert.equal((await one('SELECT count(*)::int n FROM cloud_billing_events WHERE event_id=$1', [paid.id])).n, 1);
await api(owner, 'POST', bill + '/checkout', {}, 410);
await api(owner, 'DELETE', '/users/me', undefined, 409);
await api(owner, 'POST', path + '/invite', { email: member.email, role: 'viewer' });
await api(member, 'GET', path + '/members');
await api(member, 'GET', path + '/access', undefined, 403);
const providerPath = path + '/providers';
const connection = { name: 'Custom', baseUrl: 'https://models.example.invalid/api/coding/paas/v4/',
  apiKey: 'fixture-user-key', chatModel: 'fixture-chat', isDefault: true };
await api(member, 'POST', providerPath, connection, 403);
await api(owner, 'POST', providerPath, { ...connection, baseUrl: 'https://127.0.0.1/v1' }, 400);
const saved = await api(owner, 'POST', providerPath, connection);
assert.equal(saved.test.ok, true);
assert.equal(saved.provider.base_url, connection.baseUrl.slice(0, -1));
assert.ok(!JSON.stringify(saved).includes(connection.apiKey));
const providerUrl = '/providers/' + saved.provider.id;
await api(owner, 'PATCH', providerUrl, { baseUrl: 'https://different.example.invalid/v1' }, 400);
await api(owner, 'PATCH', providerUrl, { chatModel: 'incorrect' }, 422);
await api(owner, 'POST', providerPath, { ...connection, name: 'Bad default', embedModel: 'wrong' }, 422);
const unchanged = (await api(owner, 'GET', providerPath)).providers;
assert.equal(unchanged.length, 1);
assert.equal(unchanged[0].is_default, true);
assert.equal(unchanged[0].chat_model, connection.chatModel);
assert.equal((await api(owner, 'PATCH', providerUrl, { embedModel: 'fixture-vector' })).test.ok, true);
assert.equal((await api(owner, 'POST', providerUrl + '/test')).ok, true);
await api(owner, 'DELETE', providerUrl);
console.log('PASS custom Cloud provider, model tests, role checks and preservation of the previous default');
const access = await api(owner, 'GET', path + '/access');
const custom = { id: randomUUID(), name: 'Reviewer', color: '#336699', rules: { comment: true } };
await api(owner, 'PUT', path + '/access', { version: access.version, policy: { roles: [custom], defaults: {} },
  assignments: [{ id: member.user.id, roles: [custom.id], overrides: {} }] });
const scoped = (await api(member, 'GET', '/spaces')).spaces.find(s => s.id === lockedId);
assert.deepEqual(scoped.permissions, ['comment', ...access.defaultPermissions]);
const changeMember = async (actor, target, action, status = 200) => {
  const list = await api(owner, 'GET', path + '/members');
  const version = [...list.members, ...list.suspended].find(m => m.id === target.user.id).membership_version;
  await api(actor, 'POST', path + '/members/' + target.user.id + '/lifecycle', { action, version }, status);
};
await changeMember(member, owner, 'transfer', 403);
await changeMember(owner, member, 'suspend');
await api(member, 'GET', path + '/members', undefined, 404);
await changeMember(owner, member, 'restore');
assert.ok((await api(member, 'GET', '/spaces')).spaces.find(s => s.id === lockedId).permissions.includes('comment'));
await changeMember(owner, member, 'transfer');
assert.equal((await api(owner, 'GET', bill)).cloud.canManage, false);
assert.equal((await api(member, 'GET', bill)).cloud.canManage, true);
await changeMember(member, owner, 'transfer');
await changeMember(owner, member, 'remove');
await api(member, 'GET', path + '/members', undefined, 404);
await api(owner, 'POST', path + '/invite', { email: member.email, role: 'viewer' });
console.log('PASS Cloud suspension, restoration, billing authority transfer, removal and readmission');
const endpoint = path + '/members/' + member.user.id + '/reset';
await api(member, 'POST', endpoint, {}, 403);
assert.deepEqual(await api(owner, 'POST', endpoint, {}), { ok: true });
const delivered = readFileSync('/tmp/' + member.email, 'utf8');
assert.equal((await one('SELECT count(*)::int n FROM password_resets WHERE user_id=$1 AND NOT used', [member.user.id])).n, 1);
member.password = randomUUID();
await api(null, 'POST', '/auth/reset', { token: delivered, password: member.password });
await api(null, 'POST', '/auth/reset', { token: delivered, password: member.password }, 400);
await api(member, 'GET', '/auth/me', undefined, 401);
Object.assign(member, await api(null, 'POST', '/auth/login', { email: member.email, password: member.password }));
console.log('PASS scoped Cloud permissions and a member reset via the local mail fixture');
await api(member, 'POST', bill + '/portal', {}, 403);
await api(member, 'POST', bill + '/checkout', {}, 403);
assert.equal((await api(member, 'GET', bill)).cloud.canManage, false);
const active = await workspace(owner.user.id, 'Willow studio');
const second = '/spaces/' + active.id;
const multi = second + '/subscription';
const coverage = multi + '/workspaces';
const multiStatus = async () => (await api(owner, 'GET', multi)).cloud;
await api(owner, 'POST', bill + '/workspaces', { spaceId: active.id }, 409);
const pending = await pendingSession(active.id);
await api(owner, 'POST', multi + '/checkout', { plan: 'multi' }, 410);
await api(owner, 'POST', multi + '/cancel-checkout', { plan: 'multi' }, 409);
assert.equal((await multiStatus()).checkoutPlan, 'team');
for (let i = 0; i < 2; i++) {
  assert.deepEqual(await api(owner, 'POST', multi + '/cancel-checkout', { plan: 'team' }), { ok: true });
}
await pendingSession(active.id, 'multi');
await send(event('checkout.session.expired', { object: 'checkout.session', mode: 'subscription',
  customer: 'cus_' + active.id, id: pending }));
assert.equal((await multiStatus()).checkoutPlan, 'multi');
await api(owner, 'POST', multi + '/checkout', { plan: 'multi', price: 'price_fixture', quantity: 3 }, 410);
assert.equal((await multiStatus()).active, false);
state(active.id, {}, env.SET_CLOUD_MULTI_PRICE_ID);
await send(event('invoice.paid', { object: 'invoice', customer: 'cus_' + active.id }));
await api(owner, 'POST', second + '/invite', { email: member.email, role: 'viewer' });
await api(member, 'POST', multi + '/cancel-checkout', { plan: 'multi' }, 403);
console.log('PASS signature, test/live separation, transaction rollback, duplicate delivery, historical session expiry and paid roles');

const root = await multiStatus();
assert.equal(root.plan, 'multi');
assert.equal(root.workspaceLimit, 2);
assert.equal(root.used, 1);
await api(member, 'POST', '/spaces', { name: 'Visitor lab' }, 403);
const target = (await api(owner, 'POST', '/spaces', { name: 'Maple lab' })).space;
await api(owner, 'POST', '/spaces', { name: 'Maple lab' }, 409);
const child = '/spaces/' + target.id;
const childStatus = async actor => (await api(actor, 'GET', child + '/subscription')).cloud;
const link = { spaceId: target.id };
const remove = coverage + '/' + target.id;
assert.equal((await childStatus(owner)).canLink, true);
await api(owner, 'GET', child + '/members', undefined, 402);
await api(owner, 'POST', coverage, { spaceId: foreign.id }, 403);
await api(member, 'POST', coverage, { spaceId: foreign.id }, 403);
await api(owner, 'POST', coverage, { spaceId: lockedId }, 409);
for (const result of await Promise.all([1, 2].map(() => api(owner, 'POST', coverage, link)))) {
  assert.deepEqual(result, { ok: true });
}
assert.equal((await multiStatus()).used, 2);
await api(owner, 'POST', '/spaces', { name: 'Cedar room' }, 403);
const ownerSpaces = (await api(owner, 'GET', '/spaces')).spaces;
for (const cloud of [(await childStatus(owner)), ownerSpaces.find(s => s.id === target.id).cloud]) {
  assert.equal(cloud.active, true);
  assert.equal(cloud.covered, true);
  assert.equal(cloud.billingSpaceId, active.id);
  assert.equal(cloud.canLink, false);
}
await api(owner, 'POST', child + '/subscription/checkout', {}, 410);
await api(owner, 'POST', child + '/subscription/portal', {}, 409);
// The subscription covers access only. Joining the payer never joins the other team.
assert.equal((await api(owner, 'GET', child + '/members')).members.length, 1);
assert.ok(!(await api(member, 'GET', '/spaces')).spaces.some(s => s.id === target.id));
await api(member, 'GET', child + '/members', undefined, 404);
await api(owner, 'POST', child + '/invite', { email: member.email, role: 'viewer' });
await api(member, 'GET', child + '/members');
const viewer = await childStatus(member);
assert.equal(viewer.covered, true);
assert.ok(!viewer.billingSpaceId);
assert.ok(!(await api(member, 'GET', '/spaces')).spaces.find(s => s.id === target.id).cloud.billingSpaceId);
// Owning just the covered workspace cannot disclose or control its payer.
const childRole = child + '/members/' + member.user.id;
await api(owner, 'PATCH', childRole, { role: 'owner' });
assert.ok(!(await childStatus(member)).billingSpaceId);
await api(member, 'POST', child + '/subscription/portal', {}, 409);
await api(member, 'DELETE', remove, undefined, 403);
await api(owner, 'PATCH', childRole, { role: 'viewer' });
const drafts = child + '/page-drafts';
const draft = drafts + '/' + randomUUID();
const workingCopy = { version: 0, title: 'Maple desk', text: 'Keep the return slip.', sources: [] };
assert.equal((await api(owner, 'PUT', draft, workingCopy)).draft.version, 1);
const cloudCatalog = (await api(null, 'GET', '/v1/tools')).tools.map(t => t.name).sort();
assert.deepEqual(cloudCatalog, (await api(null, 'GET', '/mcp/docs.json')).tools.map(t => t.name).sort());
assert.ok(cloudCatalog.includes('get_cloud_subscription') && !cloudCatalog.includes('start_research_run'));
const namedAccess = await api(owner, 'POST', '/v1' + child + '/grants', {
  scopes: ['tools:call'], toolNames: ['get_cloud_subscription', 'read_page_draft', 'review_cloud_billing'],
});
const cloudTool = (name, args, status = 200) => api(namedAccess, 'POST', '/v1' + child + '/tools/' + name, { arguments: args }, status);
const covered = (await cloudTool('get_cloud_subscription', {})).result;
assert.ok(covered.covered && !('billingSpaceId' in covered));
const readPrivate = (status = 200) => cloudTool('read_page_draft', { id: draft.split('/').pop() }, status);
assert.equal((await readPrivate()).result.draft.text, workingCopy.text);
const billingReview = (await cloudTool('review_cloud_billing', { action: 'subscription' })).result;
assert.equal(billingReview.changed, false);
assert.ok(billingReview.reviewUrl.startsWith(env.APP_URL + '/app/space/' + target.id));
console.log('PASS Cloud HTTP and MCP catalogs match, with ' + cloudCatalog.length + ' entries and scoped billing and draft access');
await api(member, 'GET', drafts, undefined, 403);
await api(member, 'GET', draft, undefined, 403);
await api(member, 'POST', draft + '/publish', { version: 1 }, 403);
const extra = await workspace(owner.user.id, 'Cedar room');
await api(owner, 'POST', coverage, { spaceId: extra.id }, 409);
await api(owner, 'GET', '/spaces/' + extra.id + '/members', undefined, 402);
console.log('PASS Multi-workspace capacity, concurrent link retries, protected billing and independent membership');

await one("UPDATE cloud_subscriptions SET paid_through=now()-interval '1 second' WHERE space_id=$1", [active.id]);
await api(member, 'GET', child + '/members', undefined, 402);
await api(member, 'GET', second + '/members', undefined, 402);
await api(owner, 'GET', drafts + '/config', undefined, 402);
await readPrivate(404);
await api(owner, 'GET', draft, undefined, 402);
await api(owner, 'PUT', draft, { ...workingCopy, version: 1, text: 'Changed' }, 402);
await api(owner, 'POST', draft + '/publish', { version: 1 }, 402);
await api(member, 'GET', path + '/members');
await send(event('invoice.paid', { object: 'invoice', customer: 'cus_' + active.id }));
await api(member, 'GET', child + '/members');
assert.equal((await api(owner, 'GET', draft)).draft.text, workingCopy.text);
assert.equal((await readPrivate()).result.draft.text, workingCopy.text);
const copy = await api(owner, 'POST', draft + '/publish', { version: 1 });
assert.equal((await api(member, 'GET', '/pages/' + copy.pageId)).page.markdown, workingCopy.text);
console.log('PASS private drafts follow Cloud access, retain edits during expiry and publish only after renewal');
state(active.id);
await send(event('customer.subscription.updated', { object: 'subscription', customer: 'cus_' + active.id }));
assert.equal((await multiStatus()).plan, 'team');
await api(owner, 'GET', second + '/members');
await api(member, 'GET', child + '/members', undefined, 402);
state(active.id, {}, env.SET_CLOUD_MULTI_PRICE_ID);
await send(event('customer.subscription.updated', { object: 'subscription', customer: 'cus_' + active.id }));
await api(member, 'GET', child + '/members');
for (let i = 0; i < 2; i++) {
  assert.deepEqual(await api(owner, 'DELETE', remove), { ok: true });
}
assert.equal((await multiStatus()).used, 1);
assert.equal((await childStatus(owner)).canLink, true);
await api(member, 'GET', child + '/members', undefined, 402);
await pendingSession(extra.id);
await api(owner, 'POST', coverage, { spaceId: extra.id }, 409);
const extraBill = '/spaces/' + extra.id + '/subscription';
await api(owner, 'POST', extraBill + '/cancel-checkout', { plan: 'team' });
assert.equal((await api(owner, 'GET', extraBill)).cloud.canLink, true);
await api(owner, 'POST', coverage, { spaceId: extra.id });
assert.equal((await api(owner, 'GET', extraBill)).cloud.hasCustomer, false);
await api(owner, 'POST', extraBill + '/portal', {}, 409);
await api(owner, 'DELETE', coverage + '/' + extra.id);
await pendingSession(extra.id);
await api(owner, 'POST', extraBill + '/checkout', { plan: 'team' }, 410);
console.log('PASS expiry, downgrade, restoration, retry-safe unlink and pending checkout exclusion');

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
await api(owner, 'POST', path + '/billing/checkout', { amountCents: 1000 }, 410);
const credits = await api(owner, 'GET', path + '/billing');
assert.equal(credits.enabled, false);
assert.deepEqual(credits.packs, []);
assert.equal(credits.balanceCents, 1000);
assert.equal(credits.history[0].ref, pack.id);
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
await api(owner, 'POST', bill + '/checkout', {}, 410);
state(lockedId);
await send(event('invoice.paid', paid.data.object));
assert.equal((await status()).active, true);
assert.equal((await api(owner, 'GET', '/pages/' + firstPage.id)).page.markdown, proof.markdown);
state(lockedId, { status: 'canceled' });
await send(event('customer.subscription.deleted', { object: 'subscription', customer: 'cus_' + lockedId }));
await send(event('invoice.paid', paid.data.object)); // stale delivery
assert.equal((await status()).status, 'canceled');
assert.equal((await status()).checkoutEnabled, false);
assert.equal((await status()).canLink, false);
await api(owner, 'POST', coverage, { spaceId: lockedId }, 409);
assert.match((await api(owner, 'POST', bill + '/portal', {})).url, /^https:\/\/billing\.stripe\.com\//);
await api(owner, 'GET', path + '/members', undefined, 402);
await api(member, 'GET', path + '/members', undefined, 402);
await api(member, 'GET', second + '/members');
await api(owner, 'GET', path + '/pages', undefined, 402);
assert.deepEqual(await q('SELECT id, title, markdown FROM pages WHERE space_id=$1 AND deleted_at IS NULL', [lockedId]),
  [{ id: firstPage.id, ...proof }]);
// The same customer has unrelated paid and locked workspaces on the main host.
// Only the provisioned workspace should be visible on the company host.
const operator = { id: env.SET_ENTERPRISE_OPERATOR_IDS, email: 'operator@example.invalid', name: 'Test operator' };
await q('INSERT INTO users(id,email,name,password_hash) VALUES ($1,$2,$3,$4)',
  [operator.id, operator.email, operator.name, randomUUID()]);
const operatorSession = { token: signToken(operator) };
const requestId = randomUUID();
await api(operatorSession, 'POST', '/enterprise/accounts', {
  requestId, name: 'North Studio', slug: 'north', ownerEmail: owner.email,
}, 403);
const company = await workspace(owner.user.id, 'North Studio');
const enterprise = await one(`INSERT INTO enterprise_accounts(name,slug,invoice_ref,provisioned_by,request_id,fingerprint)
  VALUES ($1,'north','fixture',$2,$3,'fixture') RETURNING id`, [company.name, operator.id, requestId]);
await q('INSERT INTO cloud_subscriptions(space_id,enterprise_id,enterprise_request_id) VALUES ($1,$2,$3)',
  [company.id, enterprise.id, requestId]);
const [account] = (await api(operatorSession, 'GET', '/enterprise/accounts')).accounts;
assert.equal(account.spaceId, company.id);
assert.equal(account.url, 'https://north.set.localhost');
assert.ok((await api(owner, 'GET', '/spaces')).spaces.length > 1);
writeFileSync('/tmp/cloud-browser.json', JSON.stringify({
  companyId: account.spaceId,
  owner, member, lockedId, lockedName: locked.name, activeId: active.id, activeName: active.name,
  targetId: target.id, targetName: target.name, pendingId: extra.id,
}), { mode: 0o600 });
console.log('PASS expiry, renewal, cancellation, stale events, preserved data, isolated workspaces and portal recovery');
await pool.end();
