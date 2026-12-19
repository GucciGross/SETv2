import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import Fastify from 'fastify';
import { pool } from '../src/db.js';
import { signToken } from '../src/lib/tokens.js';
import { pathProgressRoutes } from '../src/team/routes.js';

async function fixture(t: TestContext) {
  const app = Fastify();
  t.after(() => app.close());
  await app.register(pathProgressRoutes);
  const spaceId = crypto.randomUUID(), userId = crypto.randomUUID(), pathId = crypto.randomUUID();
  const url = `/paths/${pathId}/progress/all`;
  const headers = { authorization: 'Bearer ' + signToken({ id: userId, name: 'Manager', email: 'manager@example.invalid' }) };
  const state = { role: 'editor', enabled: true, grants: {} as Record<string, boolean>, reads: 0, rows: [] as object[] };
  t.mock.method(pool, 'query', (async (sql: string, args: string[]) => {
    if (sql.includes('LEFT JOIN workspace_access')) return { rows: [{ role: state.role, overrides: state.grants }] };
    if (sql.startsWith('WITH targets(kind,id)')) return { rows: [] };
    if (sql.startsWith('SELECT space_id FROM learning_paths')) return { rows: [{ space_id: spaceId }] };
    if (sql.startsWith('SELECT role FROM memberships')) {
      assert.deepEqual(args, [userId, spaceId]);
      return { rows: state.role ? [{ role: state.role }] : [] };
    }
    if (sql.startsWith('SELECT data FROM settings')) return { rows: [{ data: { surfaces: { paths: state.enabled } } }] };
    state.reads++;
    assert.deepEqual(args, [pathId, spaceId]);
    assert.match(sql, /WHERE lp.id = \$1 AND lp.space_id = \$2/);
    assert.match(sql, /m.space_id = lp.space_id AND lp.assignees \? m.user_id::text/);
    assert.match(sql, /pp.path_id = lp.id AND pp.user_id = m.user_id AND pp.done/);
    assert.doesNotMatch(sql, /study_notes|practice_|recall|email/);
    return { rows: state.rows };
  }) as any);
  return { app, url, state, read: () => app.inject({ url, headers }) };
}

test('per-position counts ignore invalid indices and keep individual positions private', async t => {
  const { state, read } = await fixture(t);
  state.rows = [
    { total: 4, user_id: 'one', name: 'Alex', positions: [0, 2, -1, 4] },
    { total: 4, user_id: 'two', name: 'Bailey', positions: [2] },
    { total: 4, user_id: 'three', name: 'Charlie', positions: [] },
  ];
  assert.deepEqual((await read()).json(), {
    total: 4, lessonCompletions: [1, 0, 2, 0],
    members: [
      { userId: 'one', name: 'Alex', done: 2, total: 4 },
      { userId: 'two', name: 'Bailey', done: 1, total: 4 },
      { userId: 'three', name: 'Charlie', done: 0, total: 4 },
    ],
  });
  assert.equal(state.reads, 1);
});

test('an empty roster retains the step count and requires an editor or owner with paths enabled', async t => {
  const { app, url, state, read } = await fixture(t);
  assert.equal((await app.inject({ url })).statusCode, 401);
  state.role = '';
  assert.equal((await read()).statusCode, 404);
  state.role = 'viewer';
  assert.equal((await read()).statusCode, 403);
  state.grants = { assign: true };
  assert.equal((await read()).statusCode, 403);
  state.grants = { progress: true };
  state.rows = [{ total: 1, user_id: null, name: null, positions: [] }];
  assert.equal((await read()).statusCode, 200);
  state.reads = 0;
  state.role = 'owner';
  state.enabled = false;
  assert.equal((await read()).statusCode, 403);
  assert.equal(state.reads, 0);
  state.enabled = true;
  for (const total of [0, 3]) {
    state.rows = [{ total, user_id: null, name: null, positions: [] }];
    assert.deepEqual((await read()).json(), { total, members: [], lessonCompletions: Array(total).fill(0) });
  }
});
