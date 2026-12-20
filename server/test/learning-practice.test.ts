import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import Fastify from 'fastify';
import { pool } from '../src/db.js';
import { signToken } from '../src/lib/tokens.js';
import { pathRoutes } from '../src/databases/routes.js';
import { practiceRoutes, practiceSummary } from '../src/learning/practice.js';

const spaceId = crypto.randomUUID(), userId = crypto.randomUUID(), pathId = crypto.randomUUID(), pageId = crypto.randomUUID();
const emptyPathId = crypto.randomUUID(), foreignPathId = crypto.randomUUID();
const headers = { authorization: 'Bearer ' + signToken({ id: userId, name: 'Learner', email: 'learner@example.invalid' }) };
const card = { pathId, pathTitle: 'Course', pageId, pageTitle: 'Notes', index: 1, question: 'Why?', answer: 'Because.', version: 'v1' };
const rating = { index: card.index, pageId, version: card.version, rating: 'good' };
const next = new Date('2026-05-01T12:00:00Z');

async function fixture(t: TestContext) {
  const state = { role: 'viewer', enabled: true, rating: null as string | null, repeated: false };
  const app = Fastify();
  t.after(() => app.close());
  await app.register(pathRoutes);
  await app.register(practiceRoutes);
  t.mock.method(pool, 'query', (async (sql: string, params: unknown[]) => {
    if (sql.includes('FROM memberships')) {
      return { rows: params[0] === userId && params[1] === spaceId ? [{ role: state.role }] : [] };
    }
    if (sql.startsWith('SELECT space_id FROM learning_paths')) {
      return { rows: [{ space_id: params[0] === pathId ? spaceId : crypto.randomUUID() }] };
    }
    if (sql.startsWith('SELECT data FROM settings')) return { rows: [{ data: { surfaces: { paths: state.enabled } } }] };
    if (sql.startsWith('SELECT id FROM guidance_pages')) {
      assert.match(sql, /NOT superseded AND release_id IS NULL/);
      return { rows: [{ id: pageId }] };
    }
    if (sql.startsWith('INSERT INTO learning_paths')) return { rows: [{ items: JSON.parse(String(params[3])) }] };
    assert.deepEqual(params.slice(0, 2), [spaceId, userId]);
    assert.match(sql, /m.user_id = pp.user_id AND m.space_id = lp.space_id/);
    assert.match(sql, /"paths":true/);
    assert.match(sql, /lp.space_id = \$1 AND pp.user_id = \$2 AND pp.done AND pp.item_index >= 0/);
    assert.match(sql, /p.space_id = lp.space_id/);
    assert.match(sql, /p.deleted_at IS NULL/);
    if (sql.startsWith('WITH schedule')) {
      const scoped = params.length === 4;
      assert.match(sql, /pp.practice_last_rating AS "lastRating"/);
      assert.doesNotMatch(sql, /practice_last_version|practice_repeated|md5\(|\bUPDATE\b/);
      assert.ok(sql.includes('LIMIT 20 OFFSET $' + params.length));
      if (scoped) assert.ok(sql.includes('AND pp.path_id = $3'));
      const path = scoped && params[2] === pathId ? { id: pathId, title: card.pathTitle } : null;
      const filtered = sql.includes('SELECT * FROM schedule WHERE "lastRating" = \'again\'');
      const row = { pageId, pathId, index: 1, lastRating: 'again', dueAt: '2026-05-01T07:00:00.000543-05:00' };
      return { rows: [{ ...(scoped ? { path } : {}), total: 32, due: 3, again: 4,
        items: params.at(-1) === 20 ? [] : filtered ? [row] : [row, { ...row, index: 2, lastRating: null }] }] };
    }
    if (params.length === 3) {
      assert.match(sql, /AND pp.path_id = \$3\s*\)\s*SELECT count\(\*\) FILTER/);
      assert.match(sql, /WHERE lp.space_id = \$1 AND lp.id = \$3\) AS path/);
      assert.match(sql, /pp.path_id <> \$3 AND COALESCE\(pp.practice_due_at, pp.updated_at\) <= now\(\)\) AS "otherDue"/);
      assert.match(sql, /FROM practice WHERE due_at <= now\(\) ORDER BY due_at, "pathId", "index" LIMIT 20/);
      const path = params[2] === pathId ? { id: pathId, title: card.pathTitle }
        : params[2] === emptyPathId ? { id: emptyPathId, title: 'Empty course' } : null;
      const queue = path?.id === pathId
        ? { due: 1, upcoming: 2, nextDueAt: next, cards: [{ ...card, minutes: null }] }
        : { due: 0, upcoming: 0, nextDueAt: null, cards: [] };
      return { rows: [{ ...queue, path, otherDue: 24 }] };
    }
    assert.doesNotMatch(sql, /"otherDue"|\$3/);
    const summary = { due: 1, upcoming: 3, nextDueAt: next };
    if (!sql.includes(' AS cards')) {
      assert.doesNotMatch(sql, /practice_repeated|practice_last_rating/);
      return { rows: [summary] };
    }
    assert.match(sql, /pp.practice_last_rating AS rating, pp.practice_repeated AS repeated/);
    assert.match(sql, /WHERE due_at <= now\(\) ORDER BY due_at, "pathId", "index" LIMIT 20/);
    return { rows: [{ ...summary, cards: [{ ...card, minutes: 1440, rating: state.rating, repeated: state.repeated }] }] };
  }) as any);
  const rate = (payload: object = rating) => app.inject({ url: `/paths/${pathId}/practice`, method: 'POST', headers, payload });
  return { app, state, rate };
}

test('recall is optional, editor-authored, trimmed and bounded on path create and edit', async t => {
  const { app, state } = await fixture(t);
  const url = `/spaces/${spaceId}/paths`;
  const create = (recall?: object) => app.inject({
    url, method: 'POST', headers, payload: { title: 'Course', items: [{ pageId }, { pageId, recall }] },
  });
  assert.equal((await create()).statusCode, 403);
  state.role = 'editor';
  const result = await create({ question: ' Why? ', answer: ' Because.\n' });
  assert.deepEqual(result.json().path.items, [{ pageId }, { pageId, recall: { question: 'Why?', answer: 'Because.' } }]);
  for (const recall of [{ question: ' ', answer: 'x' }, { question: 'x' }, { question: 'x'.repeat(401), answer: 'y' },
    { question: 'x', answer: 'y'.repeat(1501) }]) {
    assert.equal((await create(recall)).statusCode, 400);
    const edit = await app.inject({ url: `/paths/${pathId}`, method: 'PATCH', headers, payload: { items: [{ pageId, recall }] } });
    assert.equal(edit.statusCode, 400);
  }
});

test('viewers get their own due cards, task counts omit answers, and both routes require enabled paths and membership', async t => {
  const { app, state, rate } = await fixture(t);
  const url = `/spaces/${spaceId}/practice`;
  assert.equal((await app.inject({ url })).statusCode, 401);
  assert.equal((await app.inject({ url: `/paths/${pathId}/practice`, method: 'POST', payload: rating })).statusCode, 401);
  assert.equal((await app.inject({ url: `/spaces/${crypto.randomUUID()}/practice`, headers })).statusCode, 404);
  assert.equal((await app.inject({ url: `/paths/${crypto.randomUUID()}/practice`, method: 'POST', headers, payload: rating })).statusCode, 404);
  const summary = { due: 1, upcoming: 3, nextDueAt: next.toISOString() };
  assert.deepEqual(await practiceSummary(spaceId, userId), summary);
  assert.deepEqual((await app.inject({ url, headers })).json(), { ...summary, cards: [{ ...card, intervals: { again: 10, good: 2880, easy: 4320 } }] });
  state.enabled = false;
  assert.equal((await app.inject({ url, headers })).statusCode, 403);
  assert.equal((await rate()).statusCode, 403);
});

test('course practice scopes counts and cards before the limit, even with more than 20 due elsewhere', async t => {
  const { app } = await fixture(t);
  const read = (id: string) => app.inject({ url: `/spaces/${spaceId}/practice?path=${id}`, headers });
  const queue = await read(pathId);
  assert.equal(queue.statusCode, 200);
  assert.deepEqual(queue.json(), {
    path: { id: pathId, title: card.pathTitle }, due: 1, upcoming: 2, nextDueAt: next.toISOString(), otherDue: 24,
    cards: [{ ...card, intervals: { again: 10, good: 1440, easy: 4320 } }],
  });
  const empty = await read(emptyPathId);
  assert.equal(empty.statusCode, 200);
  assert.deepEqual(empty.json(), {
    path: { id: emptyPathId, title: 'Empty course' }, due: 0, upcoming: 0, nextDueAt: null, otherDue: 24, cards: [],
  });
});

test('only the due card suggests a practice mode, without returning private rating history', async t => {
  const { app, state } = await fixture(t);
  const url = `/spaces/${spaceId}/practice`;
  for (const [rating, repeated, mode] of [
    [null, false, undefined], ['again', false, 'retry'], ['again', true, 'guided'],
    ['good', false, undefined], ['good', true, 'apply'], ['easy', true, 'apply'],
  ] as const) {
    Object.assign(state, { rating, repeated });
    const response = await app.inject({ url, headers });
    assert.equal(response.headers['cache-control'], 'private, no-store');
    const [prompt] = response.json().cards;
    assert.equal(prompt.mode, mode);
    assert.ok(!('rating' in prompt || 'repeated' in prompt));
    assert.deepEqual(await practiceSummary(spaceId, userId), { due: 1, upcoming: 3, nextDueAt: next.toISOString() });
  }
});

test('course practice requires one valid path in an enabled workspace the caller can access', async t => {
  const { app, state } = await fixture(t);
  const url = `/spaces/${spaceId}/practice?path=`;
  assert.equal((await app.inject({ url: url + pathId })).statusCode, 401);
  assert.equal((await app.inject({ url: `/spaces/${crypto.randomUUID()}/practice?path=${pathId}`, headers })).statusCode, 404);
  for (const invalid of ['', 'bad', `${pathId}&path=${pathId}`, `${pathId}&path=${foreignPathId}`]) {
    assert.equal((await app.inject({ url: url + invalid, headers })).statusCode, 400);
  }
  for (const unavailable of [foreignPathId, crypto.randomUUID()]) {
    const response = await app.inject({ url: url + unavailable, headers });
    assert.equal(response.statusCode, 404);
    assert.deepEqual(response.json(), { error: 'Path not found' });
  }
  state.enabled = false;
  assert.equal((await app.inject({ url: url + pathId, headers })).statusCode, 403);
});

test('the read-only review plan scopes to the caller, checks membership and filters before paging', async t => {
  const { app, state } = await fixture(t);
  const url = `/spaces/${spaceId}/practice/plan`;
  const read = (query = '') => app.inject({ url: url + query, headers });
  assert.equal((await app.inject({ url })).statusCode, 401);
  assert.equal((await app.inject({ url: url.replace(spaceId, foreignPathId), headers })).statusCode, 404);
  const overview = await read();
  assert.equal(overview.headers['cache-control'], 'private, no-store');
  assert.equal(overview.json().items.length, 2);
  const filtered = await read('?path=' + pathId + '&filter=again');
  assert.deepEqual(filtered.json(), {
    path: { id: pathId, title: card.pathTitle }, total: 32, due: 3, again: 4,
    items: [{ pageId, pathId, index: 1, lastRating: 'again', dueAt: next.toISOString() }],
  });
  assert.deepEqual((await read('?page=2')).json().items, []);
  assert.deepEqual((await read('?page=2&path=' + pathId)).json().items, []);
  assert.equal((await read('?path=' + foreignPathId)).statusCode, 404);
  for (const query of ['?filter=easy', '?userId=' + userId, '?page=0', '?page=-1', '?page=1.2',
    '?page=1&page=1', '?page=1000000', '?path=no', '?path=' + pathId + '&path=' + pathId]) {
    assert.equal((await read(query)).statusCode, 400, query);
  }
  state.enabled = false;
  assert.equal((await read()).statusCode, 403);
});

test('only a due, matching step advances under a lock, and retrying a lost response preserves the schedule', async t => {
  const { rate } = await fixture(t);
  const writes: number[] = [];
  const repeated: unknown[] = [];
  const step = { ready: true, version: 'v1', practice_minutes: 0 };
  const client = {
    async query(sql: string, params: unknown[]) {
      if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)) return;
      if (sql.startsWith('SELECT')) {
        assert.match(sql, /pp.path_id = \$3 AND pp.item_index = \$4 AND p.id = \$5/);
        assert.match(sql, /FOR UPDATE OF pp/);
        return { rows: params.join() === [spaceId, userId, pathId, card.index, pageId].join() ? [step] : [] };
      }
      assert.match(sql, /UPDATE path_progress SET practice_minutes/);
      assert.match(sql, /practice_repeated = \$7/);
      assert.doesNotMatch(sql, /done =|updated_at =/);
      assert.deepEqual(params.slice(0, 3), [userId, pathId, card.index]);
      writes.push(Number(params[3]));
      repeated.push(params[6]);
      Object.assign(step, { ready: false, version: 'v' + (writes.length + 1), practice_minutes: params[3],
        practice_due_at: next, practice_last_version: params[4], practice_last_rating: params[5] });
      return { rows: [{ practice_due_at: next }] };
    },
    release() {},
  };
  t.mock.method(pool, 'connect', (async () => client) as any);
  for (const invalid of [{ index: -1 }, { rating: 'pass' }, { userId: crypto.randomUUID() }]) {
    assert.equal((await rate({ ...rating, ...invalid })).statusCode, 400);
  }
  for (const mismatch of [{ pageId: crypto.randomUUID() }, { index: 0 }, { version: 'stale' }]) {
    assert.equal((await rate({ ...rating, ...mismatch })).statusCode, 409);
  }
  assert.deepEqual((await rate()).json(), { dueAt: next.toISOString() });
  assert.deepEqual((await rate()).json(), { dueAt: next.toISOString() });
  assert.equal((await rate({ ...rating, rating: 'easy' })).statusCode, 409);
  assert.equal((await rate({ ...rating, version: step.version })).statusCode, 409);
  for (const choice of ['good', 'easy', 'again', 'again', 'easy', 'easy', 'easy', 'easy', 'easy']) {
    step.ready = true;
    const payload = { ...rating, version: step.version, rating: choice };
    assert.equal((await rate(payload)).statusCode, 200);
    assert.equal((await rate(payload)).statusCode, 200);
  }
  const day = 1440;
  assert.deepEqual(writes, [day, 2 * day, 6 * day, 10, 10, 3 * day, 9 * day, 27 * day, 81 * day, 90 * day]);
  assert.deepEqual(repeated, [false, true, true, false, true, false, true, true, true, true]);
});
