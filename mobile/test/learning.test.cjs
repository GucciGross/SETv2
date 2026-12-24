const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { randomUUID } = require('node:crypto');
const { load, calendar, agenda } = require('./harness.cjs');
const account = () => ({ origin: 'https://workspace.example.test', userId: 'reader', token: 'synthetic' });
const page = () => ({ id: 'source', space_id: 'desk', history_id: 'one', revision: 'text', activeReleaseId: 'first', markdown: 'Before' });
const task = {
  pathId: 'course', releaseId: 'first', editionId: 'edition', title: 'Workstation', active: true,
  lessonCount: 1, lessonsDone: 0, assignedAt: '2026-12-03T10:00:00Z', checks: [],
  lessons: [{ pageId: 'source', title: 'Handoff', markdown: 'Sign the checklist.' }],
};

// Execute the app's migrations and statements in Node SQLite. The stand-in
// for the native keyring is process local. Device encryption needs native QA.
function fixture(callback) {
  const sql = new DatabaseSync(':memory:');
  const db = {
    execAsync: async query => sql.exec(query),
    runAsync: async (q, ...args) => sql.prepare(q).run(...args),
    getAllAsync: async (q, ...args) => sql.prepare(q).all(...args),
    getFirstAsync: async (q, ...args) => q === 'PRAGMA cipher_version' ? {} : sql.prepare(q).get(...args),
  };
  const calls = [];
  const session = {
    async request(s, path, body, method = body ? 'POST' : 'GET') {
      calls.push({ path, body, method, s });
      return callback(path, body, method, s);
    },
  };
  const offline = load('../offline.ts', {
    './session': session, './demo': { go: false }, 'expo-sqlite': { openDatabaseAsync: async () => db },
    'expo-crypto': { randomUUID }, 'expo-secure-store': { getItemAsync: async () => '0'.repeat(64) },
  });
  const learning = load('../learning.ts', {
    '../web/src/lib/homeAgenda': agenda, '../web/src/lib/learningCalendar': calendar,
    './session': session, './offline': offline,
  });
  return { ...offline, ...learning, calls, sql };
}
const spaces = (role = 'editor') => ({ spaces: [{ id: 'desk', role }] });
const network = () => { throw new TypeError('offline'); };
const queue = (api, s, source = page()) =>
  api.queueEdit(s, 'desk', 'source', 'Checklist', 'My draft', api.editBase(source));

test('web ordering and deadlines are identical, retired releases have receipts without actions', () => {
  const api = fixture(network);
  const now = new Date('2026-12-04T10:00:00Z');
  const list = {
    paths: [
      { id: 'live', title: 'Safety', done: 0, total: 2, nextPageId: 'a', nextIndex: 0, due_date: '2026-12-10' },
      { id: 'blocked', title: 'Future', done: 0, total: 1, due_date: '2026-11-01' },
    ],
    editionAssignments: [{ pathId: 'bound', editionId: 'other', title: 'Desk', number: 3, total: 2, done: 1 }],
    training: [{ title: 'Exam', lessonCount: 1, lessonsDone: 1, quiz: 'quiz', rule: 'rule', due: '2026-12-01T12:00:00Z' }],
  };
  const current = { ...task, checks: [
    { stage: 'immediate', state: 'open', closesAt: '2026-12-04T12:00:00Z' },
    { stage: 'practice', state: 'upcoming', opensAt: '2026-12-05T12:00:00Z', closesAt: '2026-12-10T12:00:00Z' },
    { stage: 'delayed', state: 'missed', closesAt: '2026-12-03T12:00:00Z' },
  ] };
  const retired = { ...task, active: false, releaseId: 'old', acknowledgedAt: task.assignedAt,
    checks: [{ stage: 'immediate', state: 'done', correct: 2, total: 3 }] };
  const rows = api.assignments('desk', list, [retired, current], now).rows;
  const items = rows.filter(r => r.kind === 'work').map(r => r.item);
  const web = agenda.homeAgenda('desk', list, [retired, current], now);
  assert.deepEqual(items, [...web.required, ...web.upcoming, ...web.missed]);
  assert.deepEqual(items.map(i => i.id), ['rule', 'first', 'live', 'other', 'blocked', 'first', 'first']);
  assert.equal(items[0].late, true);
  assert.equal(items[1].url, '/app/space/desk/tasks?release=first');
  assert.match(rows.at(-1).detail, /Acknowledged.*\nFirst decisions · 2 of 3 correct/);
  assert.equal(rows.at(-1).kind, 'record');
  assert.equal(api.browserTarget(account(), 'desk', items[1]), account().origin + items[1].url);
  assert.equal(api.browserTarget({ connection: { relay: 'https://relay.example.test/private' } }, 'desk', items[1]), undefined);
  assert.equal(api.browserTarget(account(), 'different', items[0]), undefined);
});

test('disabled learning stays hidden, offline snapshots carry times and never include scored forms', async () => {
  let state = 'disabled';
  const s = account();
  const api = fixture(path => {
    if (state === 'offline') network();
    if (path.endsWith('mytasks')) return { pathsEnabled: state !== 'disabled', paths: [] };
    if (path.endsWith('procedure-tasks')) return { tasks: [task] };
    return { task: { ...task, form: { items: ['private question'] }, feedback: { answer: 'private answer' } } };
  });
  assert.equal((await api.loadHome(s, 'desk')).rows.length, 0);
  assert.equal(api.calls.length, 1);
  state = 'online';
  await api.loadHome(s, 'desk');
  const reading = await api.loadLesson(s, 'desk', task);
  assert.ok(reading.plain);
  assert.doesNotMatch(JSON.stringify(api.sql.prepare('SELECT value FROM cache').all()), /private/);
  state = 'offline';
  assert.ok((await api.loadHome(s, 'desk')).offlineAt > 0);
  const copy = await api.loadLesson(s, 'desk', task);
  assert.ok(copy.offlineAt > 0);
  await assert.rejects(api.acknowledge(s, 'desk', task, copy));
  await assert.rejects(api.loadLesson({ ...s, userId: 'other' }, 'desk', task));
  api.sql.exec('UPDATE cache SET stamp=0');
  await assert.rejects(api.loadHome(s, 'desk'));
  assert.ok(api.calls.every(c => c.method === 'GET'));
});

test('only an explicit current personal reading can acknowledge its own lesson', async () => {
  const s = account();
  let active = task;
  const api = fixture((path, body, method) => {
    if (method === 'PUT') return { task: { ...active, lessonsDone: 1 } };
    return { task: active };
  });
  const shown = await api.loadLesson(s, 'desk', task);
  assert.ok(api.calls.every(c => c.method === 'GET'));
  await assert.rejects(api.acknowledge({ ...s, connection: {} }, 'desk', task, shown));
  for (const changes of [{ active: false }, { releaseId: 'new' }, { editionId: 'new' }, { lessonsDone: 1 },
      { lessons: [{ ...task.lessons[0], title: 'Changed' }] }]) {
    active = { ...task, ...changes };
    await assert.rejects(api.acknowledge(s, 'desk', task, shown));
  }
  active = { ...task, lessons: [{ ...task.lessons[0], content: { type: 'doc' } }] };
  const rich = await api.loadLesson(s, 'desk', task);
  assert.equal(rich.plain, false);
  await assert.rejects(api.acknowledge(s, 'desk', task, rich));
  active = task;
  await api.acknowledge(s, 'desk', task, shown);
  assert.deepEqual(api.calls.filter(c => c.method === 'PUT'), [
    { s, path: '/spaces/desk/procedure-tasks/first', body: { stage: 'ack', index: 0 }, method: 'PUT' },
  ]);
});

test('offline edit remains recoverable when the release changes but Markdown and page identity stay fixed', async () => {
  const s = account();
  let live = false;
  const api = fixture(path => live ? path === '/spaces' ? spaces() : { page: { ...page(), activeReleaseId: 'next' } } : network());
  await queue(api, s);
  assert.equal(await api.flush(s, 'desk'), 1);
  let [draft] = await api.drafts(s, 'desk');
  assert.match(api.draftStatus(draft), /Pending edit/);
  await api.discard(s, 'desk', draft.id);
  live = true;
  assert.equal(await api.flush(s, 'desk'), 1);
  [draft] = await api.drafts(s, 'desk');
  assert.equal(draft.blocked, 1);
  assert.equal(draft.markdown, 'My draft');
  assert.deepEqual(await api.drafts({ ...s, userId: 'other' }, 'desk'), []);
  assert.deepEqual(await api.drafts({ ...s, origin: 'https://other.example.test' }, 'desk'), []);
  await api.discard(s, 'other', draft.id);
  await api.discard({ ...s, userId: 'other' }, 'desk', draft.id);
  assert.equal((await api.drafts(s, 'desk')).length, 1);
  await api.discard(s, 'desk', draft.id);
  assert.deepEqual(await api.drafts(s, 'desk'), []);
  assert.ok(api.calls.every(c => c.method === 'GET'));
});

test('role loss, missing grants and concurrent approvals retain pending changes', async () => {
  for (const denied of ['viewer', 403, 409]) {
    const api = fixture((path, body, method) => {
      if (path === '/spaces') return spaces(denied === 'viewer' ? 'viewer' : 'editor');
      if (method === 'GET') return { page: page() };
      throw Object.assign(Error('grant or release changed'), { status: denied });
    });
    const s = account();
    await queue(api, s);
    await api.enqueue(s, 'desk', 'New note', 'Still here');
    await api.flush(s, 'desk');
    const rows = await api.drafts(s, 'desk');
    assert.equal(rows.length, 2);
    assert.ok(rows.every(r => r.blocked === (denied === 409 ? 1 : 2)));
    const count = api.calls.length;
    await api.flush(s, 'desk');
    assert.equal(api.calls.length, count);
    if (denied === 'viewer') assert.deepEqual(api.calls.map(c => c.path), ['/spaces']);
  }
});

test('after a lost response, retries send the original release, base and idempotency key', async () => {
  const s = account();
  const current = page();
  const writes = [];
  const api = fixture((path, body, method) => {
    if (path === '/spaces') return spaces();
    if (method === 'GET') return { page: current };
    writes.push(body);
    Object.assign(current, { history_id: 'next', revision: 'saved', markdown: body.markdown });
    if (writes.length === 1) network();
    return { page: current };
  });
  await queue(api, s);
  assert.equal(await api.flush(s, 'other'), 0);
  assert.deepEqual(await Promise.all([api.flush(s, 'desk'), api.flush(s, 'desk')]), [1, 0]);
  assert.ok(writes[0].requestId);
  assert.deepEqual(writes[0], { ...api.editBase(page()), markdown: 'My draft', requestId: writes[0].requestId });
  assert.deepEqual(writes[0], writes[1]);
  assert.deepEqual(await api.drafts(s, 'desk'), []);
});

test('switching accounts ends in-flight work before cache or mutation and permits later recovery', async () => {
  const s = account();
  const { promise, resolve } = Promise.withResolvers();
  const api = fixture(path => path === '/spaces' ? spaces() : promise);
  await queue(api, s);
  const load = api.cached(s, '/pages/source');
  const write = api.flush(s, 'desk');
  await new Promise(done => setImmediate(done));
  await api.closeOfflineSession(s);
  resolve({ page: page() });
  await assert.rejects(load, /closed/);
  assert.equal(await write, 1);
  assert.equal(api.sql.prepare('SELECT count(*) n FROM cache').get().n, 0);
  assert.equal((await api.drafts(s, 'desk')).length, 0);
  assert.equal((await api.drafts(account(), 'desk')).length, 1);
  assert.ok(api.calls.every(c => c.method === 'GET'));
});

test('old local drafts without a release binding are never automatically applied', async () => {
  const api = fixture(() => spaces());
  const s = account();
  await queue(api, s);
  api.sql.exec("UPDATE edits SET revision='abc123'");
  assert.equal(await api.flush(s, 'desk'), 1);
  const [row] = await api.drafts(s, 'desk');
  assert.equal(row.blocked, 3);
  assert.equal(row.markdown, 'My draft');
  assert.ok(api.calls.every(c => c.method === 'GET'));
});
