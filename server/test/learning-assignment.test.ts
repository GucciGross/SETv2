import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import Fastify from 'fastify';
import { pathRoutes } from '../src/databases/routes.js';
import { pool } from '../src/db.js';
import { signToken } from '../src/lib/tokens.js';

const spaceId = crypto.randomUUID(), pathId = crypto.randomUUID();
const editor = crypto.randomUUID(), learner = crypto.randomUUID();
const headers = { authorization: 'Bearer ' + signToken({ id: editor, name: 'Editor', email: 'editor@example.invalid' }) };
const url = `/paths/${pathId}/assign`;

async function fixture(t: TestContext) {
  const app = Fastify();
  t.after(() => app.close());
  await app.register(pathRoutes);
  const state = { role: 'editor', enabled: true, outcome: 'saved', activities: 0, attempts: [] as unknown[][] };
  t.mock.method(pool, 'query', (async (sql: string, args: unknown[]) => {
    if (sql.includes('LEFT JOIN workspace_access')) return { rows: [{ role: state.role, overrides: {} }] };
    if (sql.startsWith('WITH targets(kind,id)')) return { rows: [] };
    if (sql.startsWith('SELECT space_id FROM learning_paths')) {
      assert.deepEqual(args, [pathId]);
      return { rows: [{ space_id: spaceId }] };
    }
    if (sql.startsWith('SELECT role FROM memberships')) {
      assert.deepEqual(args, [editor, spaceId]);
      return { rows: state.role ? [{ role: state.role }] : [] };
    }
    if (sql.startsWith('SELECT data FROM settings')) {
      assert.deepEqual(args, [spaceId]);
      return { rows: [{ data: { surfaces: { paths: state.enabled } } }] };
    }
    if (sql.startsWith('SELECT user_id FROM memberships')) {
      assert.equal(args[0], spaceId);
      return { rows: [editor, learner].filter(id => (args[1] as string[]).includes(id)).map(user_id => ({ user_id })) };
    }
    if (sql.startsWith('INSERT INTO activities')) {
      state.activities++;
      return { rows: [] };
    }
    assert.match(sql, /WHERE id = \$1 AND space_id = \$9 FOR UPDATE/);
    assert.match(sql, /assignees @> \$2::jsonb AND assignees <@ \$2::jsonb/);
    assert.match(sql, /NOT \$3::boolean OR due_date IS NOT DISTINCT FROM \$4::date/);
    assert.match(sql, /WHERE lp.id = p.id AND NOT p.unchanged/);
    assert.match(sql, /\$7::jsonb IS NULL OR \(p.assignees @> \$7::jsonb AND p.assignees <@ \$7::jsonb/);
    assert.match(sql, /p.due_date IS NOT DISTINCT FROM \$8::date/);
    assert.match(sql, /FROM changed c, jsonb_array_elements_text\(c.assignees\)/);
    assert.match(sql, /uid <> \$5::text AND NOT \(c.prior \? uid\)/);
    state.attempts.push(args);
    return { rows: state.outcome === 'missing' ? [] : [{
      unchanged: state.outcome === 'unchanged', saved: state.outcome === 'saved',
      title: 'Training', due: args[3], recipients: [],
    }] };
  }) as any);
  const save = (payload: object) => app.inject({ url, method: 'PATCH', headers, payload });
  return { app, state, save };
}

test('a stale assignment conflicts unless already applied, with no extra activity on retries', async t => {
  const { state, save } = await fixture(t);
  const expected = { assignees: [learner.toUpperCase()], dueDate: null };
  const payload = { assignees: [editor.toUpperCase(), learner], dueDate: '2028-02-29', expected };
  assert.deepEqual((await save(payload)).json(), { ok: true });
  assert.deepEqual(state.attempts[0], [
    pathId, JSON.stringify([editor, learner]), true, payload.dueDate, editor, 'Editor', JSON.stringify([learner]), null, spaceId,
  ]);
  state.outcome = 'unchanged';
  assert.deepEqual((await save({ ...payload, assignees: [learner, editor] })).json(), { ok: true });
  state.outcome = 'conflict';
  assert.equal((await save({ ...payload, assignees: [] })).statusCode, 409);
  assert.equal((await save({ ...payload, dueDate: null })).statusCode, 409);
  state.outcome = 'missing';
  assert.equal((await save(payload)).statusCode, 404);
  assert.equal(state.activities, 1);
});

test('legacy requests preserve omitted dates and explicit null clears a date', async t => {
  const { state, save } = await fixture(t);
  assert.equal((await save({ assignees: [editor] })).statusCode, 200);
  assert.deepEqual(state.attempts[0].slice(2, 8), [false, null, editor, 'Editor', null, null]);
  const expected = { assignees: [], dueDate: '2028-02-29' };
  assert.equal((await save({ assignees: [editor], dueDate: null, expected })).statusCode, 200);
  assert.deepEqual(state.attempts[1].slice(2, 8), [true, null, editor, 'Editor', '[]', expected.dueDate]);
});

test('invalid dates, incomplete snapshots, unknown members and unauthorized edits never reach the lock', async t => {
  const { app, state, save } = await fixture(t);
  const payload = { assignees: [editor] };
  for (const dueDate of ['0000-01-01', '2027-02-29', '2028-04-31', '2028-01-01T12:00Z']) {
    assert.equal((await save({ ...payload, dueDate })).statusCode, 400);
    assert.equal((await save({ ...payload, expected: { ...payload, dueDate } })).statusCode, 400);
  }
  assert.equal((await save({ ...payload, expected: payload })).statusCode, 400);
  assert.equal((await save({ assignees: [crypto.randomUUID()] })).statusCode, 400);
  assert.equal((await save({ assignees: [editor, editor] })).statusCode, 400);
  assert.equal((await app.inject({ url, method: 'PATCH', payload })).statusCode, 401);
  state.role = '';
  assert.equal((await save(payload)).statusCode, 404);
  state.role = 'viewer';
  assert.equal((await save(payload)).statusCode, 403);
  state.role = 'owner';
  state.enabled = false;
  assert.equal((await save(payload)).statusCode, 403);
  assert.equal(state.attempts.length, 0);
  assert.equal(state.activities, 0);
});
