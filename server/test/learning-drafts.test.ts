import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import Fastify from 'fastify';
import { pool } from '../src/db.js';
import { draftRoutes } from '../src/learning/drafts.js';
import { signToken } from '../src/lib/tokens.js';

const space = crypto.randomUUID(), user = crypto.randomUUID(), other = crypto.randomUUID();
const requestId = crypto.randomUUID();
const list = `/spaces/${space}/training/drafts`, item = `${list}/${requestId}`;
const headers = (id: string) => ({
  authorization: 'Bearer ' + signToken({ id, name: 'Editor', email: 'editor@example.invalid' }),
});
const content = {
  title: '', description: '  In progress  ', revision: true, warnings: ['Check links.'],
  lessons: [{ title: '', markdown: '', note: 'Review 𝟙', recall: { question: 'Why?', answer: '' } }],
};
const changed = { ...content, title: 'New title' };
const updatedAt = new Date('2026-01-02T03:04:05Z');

async function fixture(t: TestContext) {
  const app = Fastify();
  t.after(() => app.close());
  await app.register(draftRoutes);
  const state = { role: 'editor', enabled: true, published: false, writes: 0, reads: 0 };
  let row: { requestId: string; version: number; updatedAt: Date; content: typeof content | null } | undefined;
  const empty = { rows: [] };
  t.mock.method(pool, 'connect', (async () => assert.fail('Unexpected transaction')) as any);
  t.mock.method(pool, 'query', (async (sql: string, params: string[]) => {
    if (sql.includes('FROM memberships')) {
      if (params[1] !== space) return empty;
      return { rows: params[0] === user ? [{ role: state.role }] : params[0] === other ? [{ role: 'owner' }] : [] };
    }
    if (sql.includes('FROM settings')) return { rows: [{ data: { surfaces: { paths: state.enabled } } }] };
    assert.match(sql, /training_drafts/);
    assert.doesNotMatch(sql, /pages|learning_paths|activities|notifications/);
    assert.equal(params[0], space);
    state.reads++;
    if (sql.includes('AS "lessonCount"')) {
      assert.match(sql, /space_id = \$1 AND created_by = \$2 AND content IS NOT NULL/);
      assert.match(sql, /ORDER BY updated_at DESC/);
      assert.doesNotMatch(sql, /SELECT \*|, content,|markdown|answer|description/);
      if (!row?.content || params[1] !== user) return empty;
      return { rows: [{ requestId, title: row.content.title, lessonCount: row.content.lessons.length, version: row.version, updatedAt }] };
    }
    assert.equal(params[2], requestId);
    assert.match(sql, /space_id = \$1 AND created_by = \$2 AND request_id = \$3/);
    if (params[1] !== user) return empty;
    if (sql.startsWith('INSERT')) {
      assert.match(sql, /NOT EXISTS \(SELECT 1 FROM training_imports/);
      assert.match(sql, /ON CONFLICT DO NOTHING/);
      if (state.published || row) return empty;
      row = { requestId, content: JSON.parse(params[3]), version: 1, updatedAt };
      state.writes++;
    } else if (sql.startsWith('UPDATE')) {
      const discard = sql.includes('SET content = NULL');
      assert.match(sql, /version = version \+ 1, updated_at = now\(\)/);
      assert.match(sql, discard ? /version = \$4 AND content IS NOT NULL/ : /version = \$5 AND content IS NOT NULL AND content <> \$4::jsonb/);
      if (!row?.content || Number(params.at(-1)) !== row.version) return empty;
      if (!discard && JSON.stringify(row.content) === params[3]) return empty;
      row = { ...row, version: row.version + 1, content: discard ? null : JSON.parse(params[3]) };
      state.writes++;
    } else if (sql.includes('FROM training_imports')) {
      if (!row || state.published) return empty;
      if (params.length === 4) {
        assert.match(sql, /version = \$4::int \+ 1[\s\S]*content IS NULL/);
        return !row.content && row.version === Number(params[3]) + 1 ? { rows: [{}] } : empty;
      }
      assert.match(sql, /content = \$4::jsonb[\s\S]*version IN \(\$5::int, \$5::int \+ 1\)/);
      if (JSON.stringify(row.content) !== params[3] || ![params[4], Number(params[4]) + 1].includes(row.version)) return empty;
    } else {
      assert.match(sql, /content IS NOT NULL/);
      if (!row?.content) return empty;
    }
    return { rows: [row] };
  }) as any);
  const save = (payload: object, id = user) => app.inject({ url: item, method: 'PUT', headers: headers(id), payload });
  const discard = (version: number, id = user) => app.inject({ url: item + '?version=' + version, method: 'DELETE', headers: headers(id) });
  const read = (url = item, id = user) => app.inject({ url, headers: headers(id) });
  return { app, state, save, discard, read };
}

test('all draft routes enforce workspace, editor and surface gates before touching saved content', async t => {
  const { app, state, save, read, discard } = await fixture(t);
  assert.equal((await app.inject({ url: list })).statusCode, 401);
  assert.equal((await read(item.replace(space, crypto.randomUUID()))).statusCode, 404);
  assert.equal((await read(item, crypto.randomUUID())).statusCode, 404);
  for (const enabled of [true, false]) {
    state.enabled = enabled;
    state.role = enabled ? 'viewer' : 'editor';
    for (const result of [await read(list), await read(), await save(content), await discard(1)]) {
      assert.equal(result.statusCode, 403);
    }
  }
  assert.equal(state.reads, 0);
});

test('an unfinished draft preserves the exact text, stays private even from other owners and lists only metadata', async t => {
  const { state, save, read, discard } = await fixture(t);
  const metadata = { requestId, version: 1, updatedAt: updatedAt.toISOString() };
  const saved = await save(content);
  assert.deepEqual(saved.json(), { draft: { ...content, ...metadata } });
  const restored = await read();
  assert.deepEqual(restored.json(), saved.json());
  assert.match(String(restored.headers['cache-control']), /no-store/);
  assert.deepEqual((await read(list)).json(), { drafts: [{ ...metadata, title: '', lessonCount: 1 }] });
  assert.deepEqual((await read(list, other)).json(), { drafts: [] });
  assert.equal((await read(item, other)).statusCode, 404);
  assert.equal((await save({ ...changed, version: 1 }, other)).statusCode, 409);
  assert.equal((await discard(1, other)).statusCode, 409);
  assert.equal(state.writes, 1);
});

test('a lost reply replays exactly once, stale tabs cannot overwrite or discard newer edits', async t => {
  const { state, save, discard, read } = await fixture(t);
  const first = (await save(content)).json();
  assert.deepEqual((await save(content)).json(), first);
  assert.deepEqual((await save({ ...content, version: 1 })).json(), first);
  assert.equal((await save(changed)).statusCode, 409);
  const edit = { ...changed, version: 1 };
  const second = (await save(edit)).json();
  assert.equal(second.draft.version, 2);
  assert.deepEqual((await save(edit)).json(), second);
  assert.equal((await save({ ...content, version: 1 })).statusCode, 409);
  assert.equal((await discard(1)).statusCode, 409);
  assert.deepEqual((await read()).json(), second);
  assert.equal(state.writes, 2);
  assert.deepEqual((await discard(2)).json(), { ok: true });
  assert.deepEqual((await discard(2)).json(), { ok: true });
  assert.equal((await read()).statusCode, 404);
  assert.deepEqual((await read(list)).json(), { drafts: [] });
  assert.equal((await save(content)).statusCode, 409);
  assert.equal((await save({ ...content, version: 3 })).statusCode, 409);
  assert.equal(state.writes, 3);
});

test('an earlier import blocks a late first save even without a draft row', async t => {
  const { state, save } = await fixture(t);
  state.published = true;
  assert.equal((await save(content)).statusCode, 409);
  assert.equal(state.writes, 0);
});

test('invalid versions, unknown fields, invalid JSONB text and oversized drafts never reach storage', async t => {
  const { app, state, save, read } = await fixture(t);
  const [lesson] = content.lessons;
  for (const change of [
    { version: 0 }, { version: '1' }, { created_by: other }, { requestId }, { revision: 'yes' },
    { title: 'x'.repeat(161) }, { description: 'x'.repeat(2001) }, { title: '\u0000' }, { title: '\ud800' },
    { warnings: ['x'.repeat(1001)] }, { lessons: [] }, { lessons: Array(41).fill(lesson) },
    { lessons: [{ ...lesson, pageId: crypto.randomUUID() }] },
    { lessons: [{ ...lesson, recall: { question: 'Why?', answer: 'x'.repeat(1501) } }] },
    { lessons: Array(2).fill({ ...lesson, markdown: 'x'.repeat(100_001) }) },
  ]) assert.equal((await save({ ...content, ...change })).statusCode, 400);
  assert.equal((await read(item.replace(requestId, 'invalid'))).statusCode, 400);
  for (const query of ['', '?version=0', '?version=1.5']) {
    assert.equal((await app.inject({ url: item + query, method: 'DELETE', headers: headers(user) })).statusCode, 400);
  }
  assert.equal(state.reads, 0);
});
