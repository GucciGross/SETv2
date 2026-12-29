import test from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import { pool } from '../src/db.js';
import { signToken } from '../src/lib/tokens.js';
import { freeSpaceBand, workspaceHealthRoutes } from '../src/ops/workspaceHealth.js';

test('only a coarse lower bound leaves the data volume probe', () => {
  const gib = 1073741824n;
  assert.deepEqual([0n, gib-1n, gib, 4n*gib, 5n*gib, 23n*gib, 2000n*gib].map(freeSpaceBand),
    [0, 0, 1, 1, 5, 20, 100]);
});

test('health requires a direct owner session and isolates probes without disclosing configuration', async t => {
  const user = crypto.randomUUID(), space = crypto.randomUUID();
  const url = '/spaces/' + space + '/system-health';
  const app = Fastify();
  t.after(() => app.close());
  const token = signToken({ id: user, name: 'Owner', email: 'owner@example.invalid' });
  const headers = { authorization: 'Bearer ' + token };
  let role = 'viewer', partial = true, probes = 0, relay = 0;
  t.mock.method(pool, 'query', (async (sql: string, params: unknown[]) => {
    if (sql.includes('FROM memberships')) {
      assert.deepEqual(params, [user, space]);
      return { rows: role ? [{ role }] : [] };
    }
    probes++;
    assert.equal(params[0], space);
    if (sql.includes('FROM sources')) {
      if (partial) throw new Error('Private server location');
      return { rows: [{ ready: 5, processing: 0, errors: 2, path: 'private' }] };
    }
    if (sql.includes('FROM mcp_calls')) return { rows: [{ total: 4, failed: 1, name: 'private' }] };
    if (sql.includes('FROM providers')) return { rows: [] };
    if (sql.includes('FROM relay_settings')) return { rows: [{ route: 'private' }] };
    if (sql.includes('FROM attachment_stores')) return { rows: partial ? [{ destination: 'private' }] : [] };
    throw Error('Unexpected query');
  }) as any);
  workspaceHealthRoutes(app, async id => { relay++; assert.equal(id, space); return !partial; });
  for (role of ['viewer', 'editor', '']) {
    assert.equal((await app.inject({ url, headers })).statusCode, role ? 403 : 404);
  }
  assert.equal(probes, 0);
  role = 'owner';
  assert.equal((await app.inject({ url })).statusCode, 401);
  assert.equal((await app.inject({ url: url + '?token=' + token })).statusCode, 401);
  const first = await app.inject({ url, headers });
  assert.equal(first.statusCode, 200);
  assert.equal(first.headers['cache-control'], 'no-store');
  assert.equal(first.json().sources, null);
  assert.equal(first.json().relay, 'offline');
  assert.equal(first.json().provider, false);
  assert.equal(first.json().attachments, null);
  assert.deepEqual(first.json().mcp.calls, { total: 4, failed: 1 });
  partial = false;
  const second = await app.inject({ url, headers });
  assert.equal(second.json().relay, 'online');
  assert.equal(second.json().attachments, 'local');
  assert.deepEqual(second.json().sources, { ready: 5, processing: 0, errors: 2 });
  assert.equal(relay, 2);
  for (const response of [first, second]) {
    assert.doesNotMatch(response.body, /private|example\.invalid|bearer|api_key|base_url/i);
    assert.ok([null, 0, 1, 5, 20, 100].includes(response.json().freeGiB));
    assert.ok(!response.body.includes(space) && !response.body.includes(user));
  }
});
