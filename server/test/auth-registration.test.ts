import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import bcrypt from 'bcryptjs';
import Fastify from 'fastify';
import { authRoutes, registrationAllowed } from '../src/auth/routes.js';
import { config } from '../src/config.js';
import { pool } from '../src/db.js';

async function fixture(t: TestContext, cloud: boolean) {
  const app = Fastify();
  const { registrationOpen, smtp, forwardEmail } = config;
  const env = {
    SET_PRIVATE_PREVIEW: process.env.SET_PRIVATE_PREVIEW,
    SET_DEPLOYMENT_MODE: process.env.SET_DEPLOYMENT_MODE,
  };
  t.after(async () => {
    Object.assign(config, { registrationOpen, smtp, forwardEmail });
    for (const [key, value] of Object.entries(env)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await app.close();
  });
  process.env.SET_PRIVATE_PREVIEW = '0';
  process.env.SET_DEPLOYMENT_MODE = cloud ? 'cloud' : 'self-hosted';
  config.registrationOpen = true;
  config.smtp = { ...smtp, host: undefined };
  config.forwardEmail = { ...forwardEmail, apiKey: 'synthetic-test' };
  const recipients: string[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: unknown, init: RequestInit) => {
    recipients.push(JSON.parse(String(init.body)).to);
    return new Response(null, { status: 202 });
  });
  const users = new Map<string, string>();
  const queries = t.mock.method(pool, 'query', (async (sql: string, [email]: string[]) => {
    if (sql.includes('FROM users WHERE email')) return { rows: users.has(email)
      ? [{ id: crypto.randomUUID(), email, password_hash: users.get(email), session_version: 0 }] : [] };
    assert.match(sql, /INSERT INTO auth_rate_limits/);
    return { rows: [{ hits: 1 }] };
  }) as any);
  const connections = t.mock.method(pool, 'connect', (async () => ({
    async query(sql: string, values: string[]) {
      if (sql.includes('INSERT INTO users')) {
        const [email, name, hash] = values;
        if (users.has(email)) return { rows: [] };
        users.set(email, hash);
        return { rows: [{ id: crypto.randomUUID(), email, name, session_version: 0 }] };
      }
      if (sql.includes('INSERT INTO spaces')) return { rows: [{ id: crypto.randomUUID() }] };
      assert.match(sql, /BEGIN|COMMIT|ROLLBACK|INSERT INTO (memberships|pages|password_resets)/);
      return { rows: [] };
    },
    release() {},
  })) as any);
  await app.register(authRoutes);
  const register = (payload: object) => app.inject({ method: 'POST', url: '/auth/register', payload });
  return { app, register, recipients, users, queries, connections };
}

test('Hosted signup stays closed despite an open flag, stale links and retries. Existing accounts can sign in.', async (t) => {
  const { app, register, recipients, users, queries, connections } = await fixture(t, true);
  const email = 'learner@training.example';
  const password = 'synthetic-input';
  users.set(email, await bcrypt.hash(password, 4));
  assert.equal(registrationAllowed(), false);
  const other = 'author@workshop.example';
  for (const input of [{}, { email }, { email: other }, { email: other, password }, { email: other, password }]) {
    const res = await register(input);
    assert.equal(res.statusCode, 403);
    assert.match(res.json().error, /closed/i);
  }
  assert.equal(queries.mock.callCount(), 0);
  assert.equal(connections.mock.callCount(), 0);
  assert.deepEqual(recipients, []);
  const login = await app.inject({ method: 'POST', url: '/auth/login', payload: { email, password } });
  assert.equal(login.statusCode, 200);
  assert.equal(login.json().user.email, email);
  assert.ok(login.json().token);
});

test('Community points to an invalid address or name and respects closed registration', async (t) => {
  const { register, recipients, users } = await fixture(t, false);
  assert.equal(registrationAllowed(), true);
  for (const [input, field] of [
    [{ email: 'learner@training-lab' }, /e-?mail/i],
    [{ email: 'learner@training-lab.example', name: 'a'.repeat(121) }, /name/i],
  ] as const) {
    const res = await register({ ...input, password: 'synthetic-input' });
    assert.equal(res.statusCode, 400);
    assert.match(res.json().error, field);
    assert.doesNotMatch(res.json().error, /password/i);
  }
  config.registrationOpen = false;
  assert.equal(registrationAllowed(), false);
  assert.equal((await register({ email: 'valid@example.test', password: 'synthetic-input' })).statusCode, 403);
  assert.equal(users.size, 0);
  assert.deepEqual(recipients, []);
});

test('Community registration still requires a password and signs in directly', async (t) => {
  const { register, recipients } = await fixture(t, false);
  const email = 'learner@training-lab.example';
  for (const input of [{ email }, { email, password: 'short' }]) {
    const res = await register(input);
    assert.equal(res.statusCode, 400);
    assert.match(res.json().error, /password/i);
  }
  const res = await register({ email, password: 'synthetic-input' });
  assert.equal(res.statusCode, 200);
  assert.ok(res.json().token);
  assert.deepEqual(recipients, []);
});
