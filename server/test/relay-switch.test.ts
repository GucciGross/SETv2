import assert from 'node:assert/strict';
import { test } from 'node:test';
import Fastify from 'fastify';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

// Set the deployment before loading the connector. The operator is a separate
// listener with no SET account, workspace database or access to the internet.
test('owners can pair directly to their own operator and recover locally during an outage', async (t) => {
  const host = 'relay.example.test',
    origin = 'https://' + host;
  const root = mkdtempSync(join(tmpdir(), 'set-switch-'));
  const env = { SET_DEPLOYMENT_MODE: 'selfhost', SET_RELAY_DOMAIN: host, SET_RELAY_CLOUD_URL: origin };
  for (const [key, value] of Object.entries(env)) {
    const prior = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (prior === undefined) delete process.env[key];
      else process.env[key] = prior;
    });
  }
  const { standaloneRelay, RelayStore } = await import('../src/relay/standalone.js');
  const { localRelay } = await import('../src/relay/local.js');
  const { pool } = await import('../src/db.js');
  const { signToken } = await import('../src/lib/tokens.js');
  const store = new RelayStore(root, host);
  const operator = standaloneRelay(store),
    app = Fastify();
  t.after(async () => {
    await app.close();
    await operator.close();
    rmSync(root, { recursive: true, force: true });
  });
  const space = randomUUID(),
    url = '/spaces/' + space + '/relay';
  const headers = {
    authorization: 'Bearer ' + signToken({ id: randomUUID(), name: 'Owner', email: 'local@example.test' }),
  };
  let link: Record<string, unknown> | undefined,
    role = 'viewer',
    releaseAttempt = false;
  const destinations = new Set<string>();
  t.mock.method(globalThis, 'fetch', async (input: unknown, init: RequestInit) => {
    const target = new URL(String(input));
    destinations.add(target.origin);
    if (target.pathname === '/api/relay/claim') {
      const response = await operator.inject({
        method: 'POST',
        url: target.pathname,
        headers: { host, 'content-type': 'application/json' },
        payload: String(init.body),
      });
      return new Response(response.body, { status: response.statusCode });
    }
    if (target.pathname === '/api/relay/release') releaseAttempt = true;
    throw Error('Simulated relay outage');
  });
  t.mock.method(pool, 'query', (async (sql: string, args: string[]) => {
    if (sql.startsWith('SELECT role FROM memberships')) return { rows: [{ role }] };
    if (sql.startsWith('INSERT INTO relay_settings')) {
      const [space_id, seed, route, domain, cloud] = args;
      link = { space_id, seed, route, domain, cloud, features: {} };
      return { rows: [link] };
    }
    if (sql.startsWith('DELETE FROM relay_settings')) {
      const row = link;
      link = undefined;
      return { rows: row ? [row] : [] };
    }
    if (sql.includes('FROM relay_settings')) return { rows: link ? [link] : [] };
    assert.match(sql, /relay_devices|relay_events/);
    return { rows: [] };
  }) as any);
  localRelay(app, async () => null);
  let code = store.issue();
  const pair = () => app.inject({ method: 'POST', url: url + '/pair', headers, payload: { code } });
  const disconnect = () => app.inject({ method: 'DELETE', url, headers });
  assert.equal((await pair()).statusCode, 403);
  role = 'owner';
  const current = store.issue();
  assert.equal((await pair()).statusCode, 400, 'requesting a replacement invalidated the previous unused code');
  assert.equal(store.routes().length, 0);
  code = current;
  assert.equal((await pair()).statusCode, 200);
  const status = (await app.inject({ method: 'GET', url, headers })).json();
  assert.equal(status.standalone, true);
  assert.equal(status.cloud, origin);
  assert.equal(status.link.url, 'https://' + store.routes()[0] + '.' + host);
  assert.equal(status.browser, false);
  role = 'viewer';
  assert.equal((await disconnect()).statusCode, 403);
  role = 'owner';
  assert.equal((await disconnect()).statusCode, 200);
  assert.equal(releaseAttempt, true);
  assert.equal((await app.inject({ method: 'GET', url, headers })).json().link, null);
  assert.equal((await pair()).statusCode, 400, 'disconnect must never make the consumed code usable again');
  assert.equal(store.routes().length, 1, 'the unreachable operator needs separate cleanup on return');
  store.revoke(store.routes()[0]);
  assert.equal(store.routes().length, 0);
  assert.equal((await app.inject({ method: 'GET', url, headers })).json().link, null);
  assert.deepEqual([...destinations].sort(), [origin, status.link.url].sort());
});
