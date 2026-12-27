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
    './session': session, './offline': offline, './reading': load('../reading.ts', {}),
  });
  return { ...offline, ...learning, calls, sql };
}
const spaces = (role = 'editor') => ({ spaces: [{ id: 'desk', role }] });
const network = () => { throw new TypeError('offline'); };
const queue = (api, s, source = page()) =>
  api.queueEdit(s, 'desk', 'source', 'Checklist', 'My draft', api.editBase(source));

test('Cloud inactivity pauses saves without consuming a retry key or publishing an unfinished note', async () => {
  let active = false;
  const paused = [];
  const s = { ...account(), workspaceInactive: id => paused.push(id) };
  const api = fixture(path => {
    if (path === '/spaces') return { spaces: [{ id: 'desk', role: 'owner', cloud: { active } }] };
    assert.equal(path, '/spaces/desk/capture');
    assert.equal(active, true);
    return {};
  });
  const id = await api.enqueue(s, 'desk', 'First proof', 'Send this one');
  const note = { title: 'Second proof', body: 'Private', files: [] };
  await api.rememberWriting(s, 'desk', '', note);
  assert.equal(await api.flush(s, 'desk'), 1);
  assert.deepEqual(paused, ['desk']);
  assert.deepEqual(api.calls.map(c => c.path), ['/spaces']);
  assert.equal((await api.drafts(s, 'desk'))[0].blocked, 0);
  active = true;
  assert.equal(await api.flush(s, 'desk'), 0);
  assert.equal(await api.flush(s, 'desk'), 0);
  assert.deepEqual(api.calls.filter(c => c.body).map(c => c.body.requestId), [id]);
  assert.deepEqual((await api.restoreWriting(s, spaces('owner').spaces)).notes.get('desk'), note);
});

test('unfinished work belongs to one account and workspace and cannot sync by itself', async () => {
  const api = fixture(network), s = account();
  const note = { title: 'Cover', body: 'Black ink', files: [{ id: 'one', name: 'First proof' }],
    attachment: { name: 'Press.pdf', requestId: randomUUID(), type: 'application/pdf' } };
  const workspaces = [...spaces().spaces, { id: 'vault', role: 'owner' }];
  const edit = { text: '', base: api.editBase(page()) };
  await Promise.all([
    api.rememberWriting(s, 'desk', '', { ...note, body: 'Old' }),
    api.rememberWriting(s, 'desk', '', note),
    api.rememberWriting(s, 'vault', '', { ...note, title: 'Private' }),
    api.rememberWriting(s, 'desk', 'source', edit),
  ]);
  const restored = await api.restoreWriting(account(), workspaces);
  assert.deepEqual(restored.notes.get('desk'), note);
  assert.equal(restored.notes.get('vault').title, 'Private');
  assert.deepEqual(restored.edits.get('desk/source'), edit);
  assert.equal(await api.flush(s, 'desk'), 0);
  assert.deepEqual(api.calls, []);
  for (const other of [{ ...s, userId: 'other' }, { ...s, origin: 'https://other.example.test' }]) {
    assert.deepEqual(await api.restoreWriting(other, workspaces), api.emptyWriting());
  }
  assert.deepEqual(await api.restoreWriting(s, spaces('viewer').spaces), api.emptyWriting());
});

test('each Save retires only its own snapshot, even when the last keystroke is still being written', async () => {
  const api = fixture(network), s = account(), base = api.editBase(page());
  const before = { text: 'Text', base };
  await api.rememberWriting(s, 'desk', 'source', before);
  const pending = api.rememberWriting(s, 'desk', '', { title: 'Note', body: '', files: [] });
  await api.enqueue(s, 'desk', 'Note', '');
  await pending;
  const local = await api.restoreWriting(account(), spaces().spaces);
  assert.equal(local.notes.size, 0);
  assert.deepEqual(local.edits.get('desk/source'), before);
  await queue(api, s);
  assert.deepEqual(await api.restoreWriting(account(), spaces().spaces), api.emptyWriting());
  const newer = { ...before, text: 'Another edit' };
  await api.rememberWriting(s, 'desk', 'source', newer);
  await assert.rejects(queue(api, s), /UNIQUE/);
  assert.deepEqual((await api.restoreWriting(account(), spaces().spaces)).edits.get('desk/source'), newer);
  await api.closeOfflineSession(s);
  await api.rememberWriting(s, 'desk', 'source', before);
  assert.deepEqual(await api.restoreWriting(account(), spaces().spaces), api.emptyWriting());
  assert.equal((await api.drafts(account(), 'desk')).length, 2);
});

test('discard and sign-out win over an in-flight snapshot without erasing another account', async () => {
  const api = fixture(network), s = account(), other = { ...account(), userId: 'other' };
  const note = { title: 'Note', body: '', files: [] };
  await api.rememberWriting(other, 'desk', '', note);
  await Promise.all([api.rememberWriting(s, 'desk', '', note), api.rememberWriting(s, 'desk', '')]);
  assert.equal((await api.restoreWriting(s, spaces().spaces)).notes.size, 0);
  await Promise.all([api.rememberWriting(s, 'desk', '', note), api.closeOfflineSession(s)]);
  assert.deepEqual(await api.restoreWriting(account(), spaces().spaces), api.emptyWriting());
  assert.deepEqual((await api.restoreWriting(other, spaces().spaces)).notes.get('desk'), note);
});

test('resume an unfinished edit only against the same revision, history and release', () => {
  const api = fixture(network), base = api.editBase(page()), edit = { text: 'New copy', base };
  assert.equal(api.canResume(edit, { ...base }), true);
  assert.equal(api.canResume(edit), false);
  for (const key of ['baseId', 'revision', 'expectedReleaseId']) {
    assert.equal(api.canResume(edit, { ...base, [key]: 'different' }), false);
  }
});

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
  const [required, upcoming, missed] = rows.filter(r => r.kind === 'work' && r.item.id === current.releaseId);
  assert.equal(required.procedure, current);
  assert.equal(required.schedule, undefined);
  assert.equal(api.assignmentAction(required), 'Read and acknowledge');
  assert.equal(api.assignmentAction(required, { readOnly: true }), 'Read lesson');
  for (const row of [upcoming, missed]) {
    assert.equal(row.procedure, undefined);
    assert.equal(row.step, undefined);
    assert.equal(row.schedule, current);
    assert.equal(api.assignmentAction(row), 'View schedule');
  }
  assert.equal(api.assignmentAction(rows.find(r => r.item?.id === 'rule')), 'View assignment');
  assert.equal(items[0].late, true);
  assert.equal(items[1].url, '/app/space/desk/tasks?release=first');
  assert.match(rows.at(-1).detail, /Acknowledged.*\nFirst decisions · 2 of 3 correct/);
  assert.equal(rows.at(-1).kind, 'record');
  assert.equal(api.browserTarget(account(), 'desk', items[1]), account().origin + items[1].url);
  assert.equal(api.browserTarget({ connection: { relay: 'https://relay.example.test/private' } }, 'desk', items[1]), undefined);
  assert.equal(api.browserTarget(account(), 'different', items[0]), undefined);
});

test('live lesson previews keep the assignment destination and only read the expected page', async () => {
  const s = account();
  let offline = false;
  const api = fixture(path => {
    assert.equal(path, '/pages/source?lesson=1');
    if (offline) network();
    return { page: { ...page(), title: 'Checking margins' } };
  });
  const list = { paths: [{ id: 'print', title: 'Print', done: 1, total: 3, nextPageId: 'source', nextIndex: 1 }] };
  const work = api.assignments('desk', list, []).rows.find(r => r.kind === 'work');
  assert.equal(api.assignmentAction(work), 'Open lesson 2');
  assert.equal(api.assignmentAction(work, { readOnly: true }), 'Preview lesson 2');
  assert.equal(api.assignmentAction(work, { demo: true }), 'Continue to lesson 2');
  const preview = await api.loadPreview(s, 'desk', work.step);
  assert.equal(preview.completion, undefined);
  assert.equal(preview.text, 'Before');
  assert.equal(preview.offlineAt, undefined);
  assert.equal(api.browserTarget(s, 'desk', work.item), s.origin + '/app/space/desk/page/source?path=print&step=1');
  offline = true;
  assert.ok((await api.loadPreview(s, 'desk', work.step)).offlineAt > 0);
  await assert.rejects(api.loadPreview(s, 'other', work.step), /unavailable/);
  assert.ok(api.calls.every(c => c.method === 'GET'));
});

test('only the signed-in reader can complete the exact online step they opened', async () => {
  const s = account();
  const list = { paths: [{ id: 'print', title: 'Print', done: 1, total: 4, nextPageId: 'source', nextIndex: 2, nextPageTitle: 'Press setup' }] };
  const lesson = { pathId: 'print', index: 2, assigned: true, done: false, textStep: true };
  const current = { ...page(), activeReleaseId: null, title: 'Press setup', lessons: [lesson] };
  let offline = false, uncertain = true;
  const api = fixture((path, body, method) => {
    if (offline) network();
    if (method === 'GET') return { page: current };
    assert.equal(path, '/paths/print/progress');
    assert.deepEqual(body, { pageId: 'source', itemIndex: 2, expectedHistoryId: 'one', done: true });
    if (uncertain) return {};
    return { ok: true };
  });
  const work = api.assignments('desk', list, []).rows.find(row => row.kind === 'work');
  assert.equal(api.assignmentAction(work, { pending: work.item.url }), null);
  assert.equal(api.assignmentAction(work, { pending: 'another' }), 'Open lesson 3 · Press setup');
  assert.equal(api.assignmentAction(work, { readOnly: true }), 'Preview lesson 3 · Press setup');
  const shown = await api.loadPreview(s, 'desk', work.step);
  assert.equal(shown.completion.index, 2);
  for (const other of [{ connection: {} }, { userId: 'other' }, { origin: 'https://other.example.test' }])
    await assert.rejects(api.completeStep({ ...s, ...other }, 'desk', shown));
  await assert.rejects(api.completeStep(s, 'other', shown));
  offline = true;
  const cached = await api.loadPreview(s, 'desk', work.step);
  assert.equal(cached.completion, undefined);
  await assert.rejects(api.completeStep(s, 'desk', cached));
  assert.equal((await api.cached(s, '/pages/source')).page.markdown, shown.text);
  offline = false;
  current.markdown = 'New copy from Library';
  await api.cached(s, '/pages/source');
  offline = true;
  assert.equal((await api.loadPreview(s, 'desk', work.step)).text, current.markdown);
  assert.equal(api.sql.prepare('SELECT count(*) AS n FROM cache').get().n, 1);
  offline = false;
  assert.ok(api.calls.every(c => c.method === 'GET'));
  await assert.rejects(api.completeStep(s, 'desk', shown), /unconfirmed/);
  uncertain = false;
  await api.completeStep(s, 'desk', shown);
  assert.equal(api.calls.filter(c => c.method === 'POST').length, 2);
  assert.equal(await api.flush(s, 'desk'), 0);
});

test('a preview never offers completion for another step, unsupported content or a paired device', async () => {
  const s = account();
  const step = { pathId: 'print', index: 1, pageId: 'source' };
  const lesson = { ...step, assigned: true, done: false, textStep: true };
  const current = { ...page(), activeReleaseId: null, lessons: [lesson] };
  let source = current;
  const api = fixture(() => ({ page: source }));
  assert.equal((await api.loadPreview({ ...s, connection: {} }, 'desk', step)).completion, undefined);
  assert.equal(api.calls[0].path, '/pages/source');
  for (const change of [
    { activeReleaseId: 'managed' }, { superseded: true }, { workingCopy: true }, { richLesson: true },
    { history_id: null }, { content: { type: 'doc', content: [{ type: 'image' }] } },
    { markdown: '```js\n// checkpoint\n```' }, { markdown: '[See file](/api/files/example)' },
    ...[{ index: 0 }, { pathId: 'another' }, { assigned: false }, { done: true }, { textStep: false },
      { textStep: undefined }].map(update => ({ lessons: [{ ...lesson, ...update }] })),
  ]) {
    source = { ...current, ...change };
    const shown = await api.loadPreview(s, 'desk', step);
    assert.equal(shown.completion, undefined, JSON.stringify(change));
    await assert.rejects(api.completeStep(s, 'desk', shown));
  }
  assert.ok(api.calls.every(c => c.method === 'GET'));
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

test('a server outage retains offline launch data, an access denial removes it', async () => {
  const s = account();
  let status = 200;
  const api = fixture(path => {
    if (!status) network();
    if (status >= 400) throw Object.assign(Error('Request failed'), { status });
    return path === '/spaces' ? spaces() : { page: page() };
  });
  const open = () => api.cached(s, '/spaces');
  const read = () => api.cached(s, '/pages/source');
  for (const denial of [401, 403, 404]) {
    status = 200;
    await open();
    await read();
    status = 503;
    await assert.rejects(read, { status });
    status = 0;
    assert.ok((await open()).offline);
    assert.ok((await read()).offline);
    status = denial;
    await assert.rejects(read, { status });
    status = 0;
    await assert.rejects(open);
    await assert.rejects(read);
  }
});

test('only a workspace subscription denial identifies a workspace to pause', async () => {
  const paused = [];
  const session = { ...account(), workspaceInactive: id => paused.push(id) };
  let status = 402;
  const { request } = load('../session.tsx', {
    './connect': {}, './paired': {}, './servers': {}, './demo': {},
    react: { createContext: () => null }, 'react-native': { StyleSheet: { create: x => x } },
  }, async () => new Response('', { status }));
  await assert.rejects(request(session, '/spaces/desk/pages'), { status });
  await assert.rejects(request(session, '/pages/other'), { status });
  status = 403;
  await assert.rejects(request(session, '/spaces/other/pages'), { status });
  assert.deepEqual(paused, ['desk']);
});

test('native fetch interruptions reopen saved pages while HTTP denials and invalid responses clear them', async () => {
  const s = account();
  let response;
  const { request } = load('../session.tsx', {
    './connect': {}, './paired': {}, './servers': {}, './demo': {},
    react: { createContext: () => null }, 'react-native': { StyleSheet: { create: x => x } },
  }, async () => {
    if (response instanceof Error) throw response;
    return response;
  });
  const api = fixture((path, body, method, session) => request(session, path, body, method));
  const read = () => api.cached(s, '/pages/source');
  class FetchError extends Error {}
  for (const invalid of [new Response('', { status: 403 }), new Response('invalid JSON')]) {
    response = Response.json({ page: page() });
    assert.equal((await read()).offline, false);
    response = new FetchError('Network connection lost');
    const copy = await read();
    assert.equal(copy.offline, true);
    assert.equal(copy.page.markdown, 'Before');
    response = invalid;
    await assert.rejects(read);
    response = new FetchError('Network connection lost');
    await assert.rejects(read);
  }
});

test('one blocked edit does not turn a successful note into a pending one, even on retry', async () => {
  const s = account(), sent = [];
  const api = fixture((path, body) => {
    if (path === '/spaces') return spaces();
    if (path === '/pages/source') return { page: { ...page(), activeReleaseId: 'replaced' } };
    assert.equal(path, '/spaces/desk/capture');
    sent.push(body.requestId);
    if (sent.length === 1) return network();
    return {};
  });
  const edit = await queue(api, s);
  const note = await api.enqueue(s, 'desk', 'Note', 'Keep one copy.');
  assert.equal((await api.syncDraft(s, 'desk', note)).id, note);
  assert.equal(await api.syncDraft(s, 'desk', note), undefined);
  assert.deepEqual(sent, [note, note]);
  assert.equal((await api.syncDraft(s, 'desk', edit)).blocked, 1);
  assert.equal((await api.drafts(s, 'desk')).length, 1);
});
