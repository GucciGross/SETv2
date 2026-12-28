// Run only in the disposable PostgreSQL CI job. In-process HTTP requests
// use synthetic mail and never contact DNS, Stripe or an email service.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';

assert.equal(process.env.SET_DISPOSABLE_TEST, '1');
const db = new URL(process.env.DATABASE_URL);
assert.ok(['localhost', '127.0.0.1'].includes(db.hostname) && ['/set', '/postgres'].includes(db.pathname));
const operator = { id: randomUUID(), email: randomUUID() + '@example.invalid', name: 'Operator' };
const host = 'set.example.test';
Object.assign(process.env, {
  SET_DEPLOYMENT_MODE: 'cloud', SET_EXPOSURE: 'public', APP_URL: 'https://' + host, REGISTRATION_OPEN: '0',
  SET_ENTERPRISE_DOMAIN: 'example.test', SET_ENTERPRISE_OPERATOR_IDS: operator.id, SMTP_HOST: '',
  FORWARDEMAIL_API_KEY: 'fixture', JWT_SECRET: randomUUID(), STRIPE_SECRET_KEY: '', SET_PRIVATE_PREVIEW: '0',
});
const mail = [];
globalThis.fetch = async (url, options) => {
  assert.equal(url, 'https://api.forwardemail.net/v1/emails');
  const { text, to } = JSON.parse(options.body);
  assert.ok(to.endsWith('@example.invalid'));
  mail.push({ to, url: new URL(text.match(/https:\S+/)[0]) });
  return new Response(null, { status: 202 });
};

const { one, q, pool } = await import('./src/db.ts');
const { signToken } = await import('./src/lib/tokens.ts');
const { installSessionGuard } = await import('./src/auth/session.ts');
const { installCompanyHost } = await import('./src/billing/enterpriseHost.ts');
const { enterpriseRoutes } = await import('./src/billing/enterprise.ts');
const { authRoutes } = await import('./src/auth/routes.ts');
const { spaceRoutes } = await import('./src/spaces/routes.ts');
const { mcpActor } = await import('./src/mcp/actor.ts');
const app = Fastify();
installCompanyHost(app);
installSessionGuard(app);
await app.register(async api => {
  await authRoutes(api);
  await spaceRoutes(api);
  await api.register(enterpriseRoutes, { prefix: '/enterprise' });
}, { prefix: '/api' });

async function api(token, url, payload, status = 200, address = host) {
  const res = await app.inject({ method: payload ? 'POST' : 'GET', url: '/api' + url, payload,
    headers: { host: address, ...(token && { authorization: 'Bearer ' + token }) } });
  assert.equal(res.statusCode, status, url.split('?')[0] + ' expected ' + status + ', got ' + res.statusCode +
    (res.statusCode > 399 ? ' ' + res.json().message : ''));
  return res.json();
}
async function activate(email, address) {
  const setup = mail.find(m => m.to === email);
  assert.equal(setup.url.host, address);
  const password = randomUUID();
  const input = { token: setup.url.searchParams.get('token'), password };
  await api(null, '/auth/reset', input, 200, address);
  await api(null, '/auth/reset', input, 400, address);
  return (await api(null, '/auth/login', { email, password }, 200, address)).token;
}

try {
  await q('INSERT INTO users(id,email,name,password_hash) VALUES ($1,$2,$3,$4)',
    [operator.id, operator.email, operator.name, randomUUID()]);
  const op = signToken(operator);
  const root = '/enterprise/accounts';
  const slug = 'north-' + randomUUID().slice(0, 8);
  const address = slug + '.example.test';
  const create = { requestId: randomUUID(), slug, name: 'North Studio', ownerEmail: randomUUID() + '@example.invalid' };
  await api(null, root, undefined, 401);
  await api(null, root + '?token=' + op, undefined, 403);
  await mcpActor.run({ userId: operator.id, spaceId: randomUUID() }, () => api(op, root, undefined, 403));
  for (const slug of ['www', 'api', 'a.b', 'set', 'admin', 'xn--x', '-x-', 'me.example.test']) {
    await api(op, root, { ...create, slug }, 400);
  }
  const results = await Promise.all([api(op, root, create), api(op, root, create)]);
  assert.deepEqual(results.map(r => r.replayed).sort(), [false, true]);
  const { account } = results[0];
  assert.equal(results[1].account.spaceId, account.spaceId);
  assert.equal(account.url, 'https://' + address);
  assert.equal(mail.length, 0);
  await api(op, root, { ...create, name: 'Changed' }, 409);
  await api(op, root, { ...create, requestId: randomUUID() }, 409);
  assert.equal((await api(op, '/spaces')).spaces.length, 0);
  await api(op, root + '/' + account.id + '/setup', {});
  const owner = await activate(create.ownerEmail, address);
  await api(owner, root, undefined, 403);
  await api(op, root, undefined, 403, address);
  await api(owner, '/spaces', undefined, 404, 'unclaimed.example.test');
  await api(null, '/auth/register', { email: create.ownerEmail }, 403, address);
  const primary = '/spaces/' + account.spaceId;
  const { spaces: [first] } = await api(owner, '/spaces', undefined, 200, address);
  assert.equal(first.cloud.companyUrl, account.url);
  assert.equal(first.cloud.plan, 'enterprise');
  assert.equal(first.cloud.active, true);
  assert.equal(first.cloud.checkoutEnabled, false);
  assert.equal(first.cloud.canManage, false);
  assert.ok(!JSON.stringify(first).includes('invoiceRef'));
  const add = { name: 'Workshops', requestId: randomUUID(), enterpriseSpaceId: first.id };
  const { space } = await api(owner, '/spaces', add, 200, address);
  assert.equal(space.cloud.active, true);
  assert.equal((await api(owner, '/spaces', add)).space.id, space.id);
  await api(owner, '/spaces', { ...add, name: 'Changed' }, 409);
  const email = randomUUID() + '@example.invalid';
  await api(owner, primary + '/invite', { email, role: 'viewer' }, 200, address);
  const viewer = await activate(email, address);
  await api(viewer, '/spaces', { ...add, requestId: randomUUID() }, 403, address);
  assert.equal((await api(viewer, '/spaces')).spaces.length, 1);
  const other = { ...create, name: 'Second', requestId: randomUUID(), slug: slug + '-other' };
  const { account: second } = await api(op, root, other);
  const secondHost = new URL(second.url).host;
  await api(owner, primary + '/members', undefined, 404, secondHost);
  await api(owner, '/spaces', { ...add, requestId: randomUUID() }, 403, secondHost);
  await Promise.all([address, secondHost, host].map(async (origin, i) => {
    const { spaces } = await api(owner, '/spaces', undefined, 200, origin);
    assert.equal(spaces.length, [2, 1, 3][i]);
  }));
  assert.equal(mail.length, 2);
  const conversion = { ...create, spaceId: first.id, slug: slug + '-transfer', requestId: randomUUID() };
  await api(op, root, conversion, 409);
  assert.equal((await one('SELECT count(*) AS n FROM enterprise_accounts WHERE slug=$1', [conversion.slug])).n, '0');
  const { space: existing } = await api(owner, '/spaces', { name: 'Existing' });
  assert.equal(existing.cloud.active, false);
  await api(op, root, { ...conversion, ownerEmail: email, spaceId: existing.id }, 404);
  await api(op, root, { ...conversion, spaceId: existing.id });
  assert.equal((await api(owner, '/spaces', undefined, 200, conversion.slug + '.example.test')).spaces[0].id, existing.id);
  console.log('PASS operator-only provisioning, replay, one-time setup, separate company hosts, invitation, roles and conversion');
} finally {
  await app.close();
  await pool.end();
}
