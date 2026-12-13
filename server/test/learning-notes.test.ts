import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import Fastify from 'fastify';
import { pool } from '../src/db.js';
import { studyNoteRoutes } from '../src/learning/notes.js';
import { signToken } from '../src/lib/tokens.js';

const spaceId = crypto.randomUUID(), viewer = crypto.randomUUID(), owner = crypto.randomUUID();
const pathId = crypto.randomUUID(), pageId = crypto.randomUUID();
const list = `/spaces/${spaceId}/study-notes`;
const item = list + `?path=${pathId}&index=0&page=${pageId}`;
const headers = (id: string) => ({
  authorization: 'Bearer ' + signToken({ id, name: 'Reader', email: 'reader@example.invalid' }),
});
const draft = { pathId, pageId, index: 0, version: null, text: '  My observation 📝\nNext step. ' };

async function fixture(t: TestContext) {
  const app = Fastify();
  t.after(() => app.close());
  await app.register(studyNoteRoutes);
  const state = { enabled: true, active: true, queries: 0, writes: 0 };
  type Note = { text: string | null; version: string; updatedAt: Date };
  const stored = new Map<string, Note>();
  t.mock.method(pool, 'query', (async (sql: string, args: any[]) => {
    if (sql.startsWith('SELECT role FROM memberships')) {
      const role = args[0] === viewer ? 'viewer' : args[0] === owner ? 'owner' : null;
      return { rows: args[1] === spaceId && role ? [{ role }] : [] };
    }
    if (sql.startsWith('SELECT data FROM settings')) {
      assert.deepEqual(args, [spaceId]);
      return { rows: [{ data: { surfaces: { paths: state.enabled } } }] };
    }
    state.queries++;
    const [space, user, path, index, page, text, version] = args;
    assert.equal(space, spaceId);
    assert.match(sql, /JOIN memberships m ON m.space_id = lp.space_id AND m.user_id = \$2/);
    assert.match(sql, /s.space_id = lp.space_id AND s.data @> '{"surfaces":{"paths":true}}'/);
    assert.match(sql, /p.deleted_at IS NULL AND NOT p.is_template/);
    assert.doesNotMatch(sql, /activities|notifications|path_progress|page_versions/);
    if (sql.includes('FROM study_notes n')) {
      assert.match(sql, /n.space_id = \$1 AND n.user_id = \$2 AND n.text IS NOT NULL/);
      assert.match(sql, /p.id::text = \(lp.items -> n.item_index ->> 'pageId'\)/);
      assert.match(sql, /ORDER BY n.updated_at DESC, n.path_id, n.item_index LIMIT 100/);
      return { rows: [0, 1].flatMap(i => {
        const note = stored.get(user + ':' + i);
        return state.active && note?.text ? [{ pathId, pageId, index: i, pathTitle: 'Course', pageTitle: 'Cards', ...note }] : [];
      }).sort((a, b) => +b.updatedAt - +a.updatedAt) };
    }
    assert.match(sql, /p.space_id = lp.space_id AND p.id::text = \(lp.items -> \$4::int ->> 'pageId'\)/);
    assert.match(sql, /lp.space_id = \$1 AND lp.id = \$3 AND p.id = \$5/);
    assert.match(sql, /space_id, user_id, path_id, item_index, page_id/);
    if (!state.active || path !== pathId || page !== pageId || ![0, 1].includes(index)) return { rows: [] };
    const key = user + ':' + index;
    const prior = stored.get(key);
    if (sql.includes('LEFT JOIN study_notes')) return { rows: [prior ?? { text: null, version: null }] };
    assert.match(sql, /FOR SHARE/);
    if (sql.includes('INSERT INTO study_notes')) {
      assert.match(sql, /FROM lesson WHERE \$6::text IS NOT NULL\s+ON CONFLICT DO NOTHING/);
      if (prior || text === null) return { rows: [] };
    } else {
      assert.match(sql, /UPDATE study_notes SET text = \$6, version = gen_random_uuid\(\)/);
      assert.match(sql, /IN \(SELECT \* FROM lesson\) AND version = \$7 AND text IS DISTINCT FROM \$6/);
      if (!prior || prior.version !== version || text === prior.text) return { rows: [] };
    }
    const note = { text, version: crypto.randomUUID(), updatedAt: new Date(++state.writes * 1000) };
    stored.set(key, note);
    return { rows: [note] };
  }) as any);
  const get = (url = item, user = viewer) => app.inject({ url, headers: headers(user) });
  const put = (payload: object = draft, user = viewer, url = list) => app.inject({ method: 'PUT', url, headers: headers(user), payload });
  return { app, state, get, put };
}

test('notes require membership, enabled paths and an active page at the exact position', async t => {
  const { app, state, get, put } = await fixture(t);
  assert.equal((await app.inject({ url: item })).statusCode, 401);
  assert.equal((await app.inject({ url: list, method: 'PUT', payload: draft })).statusCode, 401);
  assert.equal((await get(list, crypto.randomUUID())).statusCode, 404);
  assert.equal((await put(draft, viewer, list.replace(spaceId, crypto.randomUUID()))).statusCode, 404);
  state.enabled = false;
  for (const reply of [await get(list), await get(), await put()]) assert.equal(reply.statusCode, 403);
  assert.equal(state.queries, 0);
  state.enabled = true;
  for (const change of [{ pathId: crypto.randomUUID() }, { pageId: crypto.randomUUID() }, { index: 2 }]) {
    assert.equal((await put({ ...draft, ...change })).statusCode, 404);
  }
  assert.equal((await get(item.replace(pageId, crypto.randomUUID()))).statusCode, 404);
  assert.equal(state.writes, 0);
  const saved = (await put()).json().note;
  state.active = false;
  assert.deepEqual((await get(list)).json(), { notes: [] });
  assert.equal((await get()).statusCode, 404);
  assert.equal((await put({ ...draft, text: 'Edited', version: saved.version })).statusCode, 404);
  assert.equal(state.writes, 1);
});

test('viewers keep separate notes on repeated pages and even workspace owners see only their own', async t => {
  const { get, put } = await fixture(t);
  assert.deepEqual((await get()).json(), { note: null });
  const first = await put();
  assert.equal(first.headers['cache-control'], 'private, no-store');
  const note = first.json().note;
  assert.equal(note.text, draft.text);
  assert.equal(note.updatedAt, new Date(1000).toISOString());
  const next = (await put({ ...draft, index: 1, text: 'Another step' })).json().note;
  const recent = await get(list);
  assert.equal(recent.headers['cache-control'], 'private, no-store');
  const context = { pathId, pageId, pathTitle: 'Course', pageTitle: 'Cards' };
  assert.deepEqual(recent.json().notes, [{ ...context, index: 1, ...next }, { ...context, index: 0, ...note }]);
  assert.deepEqual((await get(list, owner)).json(), { notes: [] });
  assert.deepEqual((await get(item, owner)).json(), { note: null });
  assert.equal((await put({ ...draft, text: 'Changed', version: note.version }, owner)).statusCode, 409);
  assert.equal((await put({ ...draft, text: 'My own' }, owner)).statusCode, 200);
  assert.deepEqual((await get()).json(), { note });
});

test('retries preserve versions and late writes cannot overwrite, resurrect or delete a recreated note', async t => {
  const { state, get, put } = await fixture(t);
  const first = (await put()).json();
  assert.deepEqual((await put()).json(), first);
  const edit = { ...draft, version: first.note.version, text: 'Second' };
  const second = (await put(edit)).json();
  assert.notEqual(second.note.version, first.note.version);
  assert.deepEqual((await put(edit)).json(), second);
  assert.deepEqual((await put({ ...edit, version: second.note.version })).json(), second);
  for (const stale of [draft, { ...edit, text: 'Third' }, { ...edit, text: '' }]) {
    assert.equal((await put(stale)).statusCode, 409);
  }
  const clear = { ...draft, version: second.note.version, text: '' };
  const deleted = (await put(clear)).json();
  assert.equal(deleted.note, null);
  assert.ok(deleted.emptyVersion);
  assert.deepEqual((await put(clear)).json(), deleted);
  assert.deepEqual((await get()).json(), deleted);
  assert.deepEqual((await get(list)).json(), { notes: [] });
  assert.equal((await put()).statusCode, 409);
  const recreated = (await put({ ...draft, version: deleted.emptyVersion })).json();
  assert.equal(new Set([first.note.version, second.note.version, deleted.emptyVersion, recreated.note.version]).size, 4);
  assert.equal((await put(clear)).statusCode, 409);
  assert.deepEqual((await get()).json(), recreated);
  assert.equal(state.writes, 4);
});

test('invalid queries, unsupported fields and unsafe text are rejected before note access', async t => {
  const { state, get, put } = await fixture(t);
  for (const url of [list + '?path=' + pathId, item + '&index=0', item.replace('index=0', 'index=-1'), item + '&userId=' + owner]) {
    assert.equal((await get(url)).statusCode, 400);
  }
  for (const change of [
    { userId: owner }, { index: -1 }, { index: 0.5 }, { pathId: 'bad' }, { pageId: 'bad' },
    { version: undefined }, { version: 1 }, { text: 'x'.repeat(4001) }, { text: '\0' }, { text: '\ud800' },
  ]) assert.equal((await put({ ...draft, ...change })).statusCode, 400);
  assert.equal((await put(draft, viewer, item)).statusCode, 400);
  assert.equal(state.queries, 0);
  assert.equal((await put({ ...draft, text: 'x'.repeat(4000) })).statusCode, 200);
});
