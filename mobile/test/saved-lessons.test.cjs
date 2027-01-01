const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { calendar, load, offlineClient } = require('./harness.cjs');
const { notebook } = require('./private-notebook.cjs');
const { homeReader } = require('./reader-screen.cjs');

const space = { id: randomUUID(), name: 'Bindery', role: 'editor' };
const course = { id: randomUUID(), title: 'Proofing', done: 1, total: 3,
  nextPageId: randomUUID(), nextPageTitle: 'Cover', nextIndex: 1 };
const lesson = { pathId: course.id, title: course.title, index: 1, total: 3, assigned: true, done: false };
const page = { space_id: space.id, id: course.nextPageId, title: course.nextPageTitle, markdown: 'Check the fold.',
  history_id: randomUUID(), revision: 'b'.repeat(32), lessons: [lesson] };
const mine = '/spaces/' + space.id + '/mytasks', source = '/pages/' + page.id;
const box = { pageId: page.id, pageTitle: page.title, revision: page.revision, index: 0, text: 'Align edges' };
const checklist = { ...page, markdown: 'First pass\n- [ ] Align edges\nThen fold.' };
const home = { pathsEnabled: true, paths: [course], tasks: [box] };

function fixture(t) {
  const session = { origin: 'https://desk.example.test', userId: randomUUID() };
  const calls = [], replies = new Map();
  const client = { request: async (_, path) => {
    calls.push(path);
    if (!replies.has(path)) throw new TypeError('Offline');
    return replies.get(path);
  } };
  const { offline, sql } = offlineClient(client);
  t.after(() => sql.close());
  const imports = { './offline': offline, './session': client, '../web/src/lib/learningCalendar': calendar };
  imports['./work'] = load('../work.ts', imports, assert.fail);
  imports['./lessonWork'] = load('../lessonWork.ts', imports, assert.fail);
  const { savedLessons, savedLessonWork } = load('../savedLessons.ts', imports, assert.fail);
  const changes = () => sql.prepare('SELECT total_changes() AS n').get().n;
  return {
    session, offline, sql, changes, calls,
    disconnect() { replies.clear(); },
    async save(path, data, account = session) {
      replies.set(path, data);
      await offline.cached(account, path);
      assert.deepEqual(calls.splice(0), [path]);
    },
    async read(account = session, workspace = space) {
      const before = changes();
      const rows = await savedLessons(account, workspace);
      assert.deepEqual(calls, []);
      assert.equal(changes(), before);
      return rows;
    },
    async work(row, item, account = session, workspace = space) {
      const before = changes();
      const result = await savedLessonWork(account, workspace, row, item);
      assert.deepEqual(calls, []);
      assert.equal(changes(), before);
      return result;
    },
  };
}

// Recreate the tab and session over the same device store. Only the ordinary
// Home reads run on mount, with transport failures and no network.
async function reopen(t, store, workspace) {
  const { calls, offline } = store;
  const request = async (_, path) => { calls.push(path); throw Error('Unexpected request'); };
  const view = homeReader({ workspace, offline, calls, pages: true, request }, () => {});
  t.after(() => view.unmount());
  await view.settle();
  await view.settle();
  assert.deepEqual(calls.splice(0), ['/spaces/' + space.id + '/pages', mine, '/spaces/' + space.id + '/procedure-tasks']);
  return view;
}

test('saved Work opens the selected occurrence at the exact checkbox and returns to the same task', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.parse('2026-12-04T12:00:00Z') });
  const store = fixture(t);
  const { session, offline, save, changes, calls } = store;
  const other = { ...course, id: randomUUID(), title: 'Finishing', nextIndex: 2 };
  const lines = ['# Proofs', '~~~', '- [ ] Align edges', '~~~', '- [x] Align edges', '- [ ]',
    '- [ ] Align edges', 'Fold here', '  * [ ] Align edges', 'https://example.test'];
  const shared = { ...page, markdown: lines.join('\r\n'), lessons: [{ ...lesson, index: 0 }, lesson,
    { ...lesson, pathId: other.id, index: 2, title: other.title }],
    editionUrl: 'https://example.test/edition', content: { type: 'doc', content: [
      { type: 'paragraph', content: [{ type: 'text', text: 'https://example.test' }] },
    ] } };
  await save(source, { page: shared });
  t.mock.timers.tick(86400000 - 10000);
  await save(mine, { ...home, paths: [course, other], tasks: [
    { ...box, index: 3 }, { ...box, index: 4, review: { draftId: randomUUID() } },
  ] });
  await save('/spaces/' + space.id + '/pages', { pages: [] });
  await save('/spaces/' + space.id + '/procedure-tasks', { tasks: [] });
  store.disconnect();
  const draft = { localId: randomUUID(), origin: session.origin, user: session.userId, space: space.id,
    title: 'My proof', markdown: 'Unconfirmed text', attempt: randomUUID() };
  await offline.keepPrivateDraft(session, space.id, draft.localId, draft);
  const writing = offline.emptyWriting();
  writing.edits.set(space.id + '/' + page.id, { text: 'Local changes' });
  const view = await reopen(t, store, { session, space, writing });
  const before = changes();
  view.find('Search page titles').onChangeText('proof');
  view.render();
  const task = 'View open page task, Align edges, Cover · Checkbox 5';
  view.press(task);
  await view.settle();
  await view.settle();
  const open = 'Show checkbox 5 in Finishing · Lesson 3 of 3';
  assert.ok(view.find('Show checkbox 5 in Proofing · Lesson 2 of 3'));
  assert.ok(view.find(open));
  assert.match(view.text(), /unsent page edit/);
  assert.doesNotMatch(view.text(), /Fold here|My proof|Unconfirmed text|Local changes/);
  view.press(open);
  await view.settle();
  assert.deepEqual(view.actions(), ['Back to task', 'Go to checkbox 5', 'Outline', 'Find in page']);
  assert.match(view.text(), /Current edition unknown/);
  assert.equal(view.highlighted(), lines[8]);
  view.layout(lines.map((text, i) => ({ text, y: i * 25 })));
  assert.deepEqual(view.jumps.at(-1), { y: 273 + 8 * 25, animated: false });
  assert.deepEqual(view.focus, ['Shared checkbox 5']);
  view.press('Find in page');
  view.search('fold');
  assert.equal(view.highlighted(), 'Fold');
  view.press('Close find in page');
  view.press('Go to checkbox 5');
  assert.equal(view.highlighted(), lines[8]);
  view.hardwareBack();
  await view.settle();
  assert.ok(view.find(open));
  assert.doesNotMatch(view.text(), /Fold here|Open when checked/);
  view.press(open);
  await view.settle();
  t.mock.timers.tick(10000);
  view.render();
  assert.match(view.text(), /saved copy expired/);
  assert.doesNotMatch(view.text(), /Fold here/);
  assert.equal(view.find('Find in page'), undefined);
  view.press('Back to task');
  await view.settle();
  assert.equal(view.find(open), undefined);
  assert.ok(view.find('Check page task'));
  view.press('Back to Home');
  assert.equal(view.find('Search page titles').value, 'proof');
  assert.ok(view.find(task));
  assert.deepEqual(await offline.privateDrafts(session, space.id), [draft]);
  assert.equal(changes(), before);
  assert.deepEqual(calls, []);
});

test('saved task sources retry locally and never switch lessons or reveal a late result', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const store = fixture(t);
  const { session, offline, save, calls, sql } = store;
  await save(mine, home);
  await save(source, { page: { ...checklist, lessons: [lesson, { ...lesson, index: 2 }] } });
  await save('/spaces/' + space.id + '/pages', { pages: [] });
  await save('/spaces/' + space.id + '/procedure-tasks', { tasks: [] });
  store.disconnect();
  const workspace = { session, space: { ...space, role: 'viewer' }, writing: offline.emptyWriting() };
  const view = await reopen(t, store, workspace);
  const open = 'Show checkbox 1 in Proofing · Lesson 2 of 3';
  view.press('View open page task, Align edges, Cover · Checkbox 1');
  await view.settle();
  await view.settle();
  const original = offline.savedCopies;
  t.mock.method(offline, 'savedCopies', () => { throw Error('Device details'); }, { times: 1 });
  view.press(open);
  await view.settle();
  assert.match(view.text(), /Couldn’t read lessons/);
  assert.doesNotMatch(view.text(), /Device details|First pass/);
  view.press('Try again');
  await view.settle();
  assert.equal(view.highlighted(), '- [ ] Align edges');
  // Same timestamp and page, different next occurrence. Even a single
  // remaining choice must not inherit a previous tap.
  const replace = sql.prepare('UPDATE cache SET value=? WHERE path=?');
  replace.run(JSON.stringify({ ...home, paths: [{ ...course, nextIndex: 2 }] }), mine);
  view.foreground();
  await view.settle();
  assert.match(view.text(), /changed or expired/);
  assert.doesNotMatch(view.text(), /First pass|Then fold/);
  replace.run(JSON.stringify(home), mine);
  view.press('Back to task');
  await view.settle();
  for (const [key, data] of [
    [mine, { ...home, tasks: [box, { ...box, checked: true }] }],
    [mine, { ...home, pathsEnabled: false }],
    [source, { page: { ...checklist, superseded: true } }],
    [source, { page: { ...checklist, space_id: randomUUID() } }],
    [source, { page: { ...checklist, markdown: '- [x] Align edges' } }],
  ]) {
    replace.run(JSON.stringify(data), key);
    view.foreground();
    await view.settle();
    assert.equal(view.find(open), undefined);
    assert.doesNotMatch(view.text(), /First pass|Then fold/);
    replace.run(JSON.stringify(key === mine ? home : { page: checklist }), key);
  }
  replace.run(JSON.stringify({ ...home, tasks: undefined }), mine);
  view.foreground();
  await view.settle();
  assert.match(view.text(), /Lesson status unknown/);
  replace.run(JSON.stringify(home), mine);
  view.foreground();
  await view.settle();
  const pending = Promise.withResolvers();
  t.mock.method(offline, 'savedCopies', s => ({ ...original(s), queuedEdit: () => pending.promise }), { times: 1 });
  view.press(open);
  view.press('Back to task');
  await view.settle();
  pending.resolve('blocked');
  await view.settle();
  assert.doesNotMatch(view.text(), /First pass|Page edit blocked/);
  view.press(open);
  await view.settle();
  assert.match(view.text(), /First pass/);
  await offline.clearCache(session);
  view.render();
  assert.doesNotMatch(view.text(), /First pass|Then fold/);
  assert.deepEqual(calls, []);
});

test('cold Home offers the latest local draft, a blank note and independent offline reading', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const store = fixture(t);
  const { session, offline, save, changes, calls } = store;
  await save('/spaces/' + space.id + '/pages', { pages: [] });
  await save(mine, home);
  await save('/spaces/' + space.id + '/procedure-tasks', { tasks: [] });
  await save(source, { page: checklist });
  store.disconnect();
  const earlier = { localId: randomUUID(), origin: session.origin, user: session.userId, space: space.id,
    title: 'Private proof', markdown: 'Earlier text' };
  const latest = { ...earlier, localId: randomUUID(), markdown: 'Latest text', attempt: randomUUID() };
  for (const draft of [earlier, latest]) await offline.keepPrivateDraft(session, space.id, draft.localId, draft);
  const other = { ...space, id: randomUUID() };
  for (const [account, id] of [[session, other.id], [{ ...session, userId: randomUUID() }, space.id],
    [{ ...session, origin: 'https://other.example.test' }, space.id]]) {
    await offline.keepPrivateDraft(account, id, latest.localId, {
      ...latest, origin: account.origin, user: account.userId, space: id, markdown: 'Another workspace',
    });
  }
  await offline.enqueue(session, space.id, 'Waiting', 'Queued text');
  const queue = await offline.drafts(session, space.id);
  const before = changes();
  const launch = async () => {
    const current = { ...session };
    return reopen(t, store, { session: current, space, writing: await offline.restoreWriting(current, [space, other]) });
  };
  const warm = await launch();
  warm.press('2 private drafts on this device');
  await warm.settle();
  warm.press('Private proof, Unsent draft');
  warm.press('Saved lessons');
  await warm.settle();
  warm.press('Find in page');
  warm.search('fold');
  warm.press('Saved page tasks');
  await warm.settle();
  warm.press('View saved checkbox 1, Align edges');
  await warm.settle();
  warm.press('Back to editor from saved tasks');
  async function leave(view) {
    view.press('Back to private notes');
    view.press('Done');
    await view.settle();
  }
  await leave(warm);
  assert.ok(warm.find('Resume saved checkbox 1'));
  warm.press('New private note');
  assert.equal(warm.find('Note content').value, '');
  await leave(warm);
  assert.ok(warm.find('Resume saved checkbox 1'));
  warm.unmount();

  const cold = await launch();
  assert.ok(cold.find('2 private drafts on this device'));
  assert.ok(cold.find('New private note'));
  assert.ok(cold.find('Read saved lessons'));
  for (const label of ['Resume saved checkbox 1', 'Resume saved lesson', 'Resume private draft', 'Note content', 'Retry save'])
    assert.equal(cold.find(label), undefined);
  assert.doesNotMatch(cold.text(), /Private proof|Earlier text|Latest text|Another workspace|Queued text|First pass/);
  cold.find('Search page titles').onChangeText('paper');
  cold.render();
  cold.press('Open latest draft');
  await cold.settle();
  assert.equal(cold.find('Note content').value, latest.markdown);
  assert.equal(cold.find('Note content').editable, false);
  assert.ok(cold.find('Retry save'));
  assert.equal(cold.find('Find in page'), undefined);
  await leave(cold);
  cold.press('Read saved lessons');
  cold.foreground();
  await cold.settle();
  assert.match(cold.text(), /Offline copy · Saved[\s\S]*First pass/);
  assert.equal(cold.find('Find in page').value, undefined);
  assert.equal(cold.find('Note content'), undefined);
  assert.equal(cold.find('Mark complete'), undefined);
  cold.press('Find in page');
  cold.search('pass');
  cold.press('Saved page tasks');
  await cold.settle();
  cold.press('Back to lesson');
  assert.equal(cold.find('Find in page').value, 'pass');
  cold.press('Back to Home');
  await cold.settle();
  assert.equal(cold.find('Search page titles').value, 'paper');
  assert.ok(cold.find('Resume private draft'));
  assert.equal(cold.find('Resume saved lesson'), undefined);
  assert.deepEqual(await offline.privateDrafts(session, space.id), [latest, earlier]);
  assert.deepEqual(await offline.drafts(session, space.id), queue);
  assert.equal(changes(), before);
  assert.deepEqual(calls, []);

  cold.press('Read saved lessons');
  await cold.settle();
  assert.equal(cold.find('Find in page').value, 'pass');
  assert.equal(cold.find('Note content'), undefined);
  await offline.clearCache(session);
  cold.render();
  assert.doesNotMatch(cold.text(), /First pass/);
  cold.press('Back to Home');
  await cold.settle();
  assert.equal(cold.find('Read saved lessons'), undefined);
  assert.ok(cold.find('Resume private draft'));
  assert.deepEqual(calls, []);
});

test('standalone reading resumes the saved source independently of a draft on another lesson', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const store = fixture(t);
  const { session, offline, save, changes, calls } = store;
  const other = { ...course, id: randomUUID(), nextIndex: 2 };
  await save(mine, { ...home, paths: [course, other] });
  await save(source, { page: { ...checklist, lessons: [lesson, { ...lesson, pathId: other.id, index: 2 }] } });
  await save('/spaces/' + space.id + '/pages', { pages: [] });
  await save('/spaces/' + space.id + '/procedure-tasks', { tasks: [] });
  store.disconnect();
  const draft = { localId: randomUUID(), origin: session.origin, user: session.userId, space: space.id,
    title: 'Private proof', markdown: 'Unconfirmed text', attempt: randomUUID() };
  await offline.keepPrivateDraft(session, space.id, draft.localId, draft);
  const workspace = { session, space, writing: offline.emptyWriting() };
  const view = await reopen(t, store, workspace);
  const before = changes();
  async function open(label) {
    view.press(label);
    await view.settle();
  }
  await open('Open latest draft');
  await open('Saved lessons');
  await open('Read Cover, Proofing · Lesson 2 of 3');
  view.press('Find in page');
  view.search('align');
  view.press('Back to editor');
  await open('Back to private notes');
  await open('Done');
  assert.ok(view.find('Resume saved lesson'));

  await open('Read saved lessons');
  await open('Read Cover, Proofing · Lesson 3 of 3');
  view.press('Find in page');
  view.search('fold');
  await open('Saved page tasks');
  await open('View saved checkbox 1, Align edges');
  await open('Show in saved lesson');
  await open('Back to Home from saved tasks');
  assert.match(view.text(), /Last read · Lesson 3 of 3/);
  assert.doesNotMatch(view.text(), /Private proof|Unconfirmed text|First pass/);
  assert.ok(view.find('Resume saved lesson'));
  await open('Read saved lessons');
  await view.settle();
  assert.match(view.text(), /Proofing · Lesson 3 of 3/);
  assert.ok(view.find('Go to checkbox 1'));
  assert.equal(view.find('Note content'), undefined);
  assert.equal(view.find('Mark complete'), undefined);
  await open('Back to checkbox');
  assert.match(view.text(), /Open when saved/);
  view.press('Back to lesson');
  assert.equal(view.find('Find in page').value, 'fold');
  await open('Back to Home');

  await open('Resume saved lesson');
  await view.settle();
  assert.match(view.text(), /Proofing · Lesson 2 of 3/);
  assert.equal(view.find('Find in page').value, 'align');
  view.press('Back to editor');
  assert.equal(view.find('Note content').value, draft.markdown);
  assert.equal(view.find('Note content').editable, false);
  assert.ok(view.find('Retry save'));
  await open('Back to private notes');
  assert.equal(changes(), before);
  assert.deepEqual(calls, []);

  // The last standalone lesson disappeared. Its sibling is still readable.
  await save(mine, home);
  store.disconnect();
  const afterChange = changes();
  await open('Done');
  assert.match(view.text(), /Previous copy unavailable/);
  assert.doesNotMatch(view.text(), /Last read|First pass/);
  await open('Read saved lessons');
  assert.match(view.text(), /isn’t in your recent offline copies/);
  assert.equal(view.find('Find in page'), undefined);
  await open('Read Cover, Proofing · Lesson 2 of 3');
  assert.equal(view.find('Find in page').value, undefined);
  view.press('Find in page');
  view.search('private search');
  await open('Back to Home');
  assert.match(view.text(), /Last read · Lesson 2 of 3/);
  assert.doesNotMatch(view.text(), /private search/);
  workspace.space = { ...space, role: 'viewer' };
  view.render();
  await view.settle();
  assert.equal(view.find('Resume saved lesson'), undefined);
  assert.doesNotMatch(view.text(), /Last read/);
  await open('Read saved lessons');
  assert.match(view.text(), /First pass/);
  assert.equal(view.find('Find in page').value, undefined);
  assert.deepEqual(await offline.privateDrafts(session, space.id), [draft]);
  assert.equal(changes(), afterChange);
  assert.deepEqual(calls, []);
});

test('Home drops removed drafts, expired lessons and late reads when access changes', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.parse('2026-12-04T12:00:00Z') });
  const store = fixture(t);
  const { offline, session, save, calls, sql } = store;
  await save(mine, home);
  t.mock.timers.tick(86400000 - 1000);
  await save(source, { page });
  await save('/spaces/' + space.id + '/pages', { pages: [] });
  await save('/spaces/' + space.id + '/procedure-tasks', { tasks: [] });
  store.disconnect();
  const draft = { localId: randomUUID(), origin: session.origin, user: session.userId, space: space.id,
    title: 'Local', markdown: 'My draft' };
  await offline.keepPrivateDraft(session, space.id, draft.localId, draft);
  const workspace = { session: { ...session }, space, writing: offline.emptyWriting() };
  const view = await reopen(t, store, workspace);
  assert.ok(view.find('Read saved lessons'));
  // Neither a replacement with the same title nor a mismatched payload can
  // stand in for the draft offered on Home.
  await offline.keepPrivateDraft(session, space.id, draft.localId);
  const replacement = { ...draft, localId: randomUUID() };
  await offline.keepPrivateDraft(session, space.id, replacement.localId, replacement);
  sql.prepare('INSERT INTO private_writing VALUES(?,?,?,?)').run(session.origin + '|' + session.userId,
    space.id, draft.localId, JSON.stringify({ ...draft, space: randomUUID(), title: 'Foreign title' }));
  view.press('Open latest draft');
  await view.settle();
  await view.settle();
  assert.match(view.text(), /draft is no longer on this device/);
  assert.doesNotMatch(view.text(), /Foreign title/);
  assert.equal(view.find('Note content'), undefined);
  assert.ok(view.find('Local, Unsent draft'));
  await offline.keepPrivateDraft(session, space.id, draft.localId);
  view.press('Done');
  await view.settle();
  const pending = Promise.withResolvers();
  t.mock.method(offline, 'privateDraft', () => pending.promise, { times: 1 });
  view.press('Open latest draft');
  workspace.space = { ...space, role: 'viewer' };
  view.render();
  pending.resolve(replacement);
  await view.settle();
  for (const label of ['Note content', 'Open latest draft', 'New private note', '1 private draft on this device'])
    assert.equal(view.find(label), undefined);
  view.press('Read saved lessons');
  await view.settle();
  assert.match(view.text(), /Check the fold/);
  t.mock.timers.tick(1000);
  view.render();
  assert.doesNotMatch(view.text(), /Check the fold/);
  view.press('Back to Home');
  await view.settle();
  assert.equal(view.find('Read saved lessons'), undefined);
  assert.deepEqual(calls, []);

  workspace.space = space;
  view.render();
  await view.settle();
  view.press('Open latest draft');
  await view.settle();
  assert.equal(view.find('Note content').value, replacement.markdown);
  workspace.space = { ...space, id: randomUUID() };
  view.render();
  assert.equal(view.find('Note content'), undefined);
  await view.settle();
  assert.equal(view.find('Open latest draft'), undefined);
  assert.equal(view.find('Read saved lessons'), undefined);
  assert.ok(view.find('New private note'));
  const base = '/spaces/' + workspace.space.id;
  assert.deepEqual(calls, [base + '/pages', base + '/mytasks']);
});

test('notes can consult the same saved page at distinct assigned positions without a request or write', async t => {
  const { save, read } = fixture(t);
  const other = { ...course, id: randomUUID(), title: 'Finishing', nextIndex: 2 };
  await save(mine, { pathsEnabled: true, paths: [course, other] });
  assert.deepEqual(await read(), []);
  await save(source + '?lesson=1', { page: { ...page, lessons: [
    { ...lesson, index: 0 }, lesson, { ...lesson, pathId: other.id, title: other.title, index: 2 },
  ] } });
  const rows = await read();
  assert.equal(rows.length, 2);
  for (const path of [course, other]) {
    const row = rows.find(r => r.step.pathId === path.id);
    assert.equal(row.step.index, path.nextIndex);
    assert.equal(row.step.title, path.title);
    assert.equal(row.title, page.title);
    assert.equal(row.text, page.markdown);
    assert.ok(Number.isFinite(row.savedAt));
  }
});

test('saved lessons require matching, unambiguous Home and page records', async t => {
  const { save, read } = fixture(t);
  const list = { pathsEnabled: true, paths: [course] };
  await save(source, { page });
  for (const change of [
    { pathsEnabled: false }, { spaceId: randomUUID() }, { paths: [course, course] },
    { paths: [{ ...course, nextIndex: 0 }] }, { paths: [{ ...course, nextPageTitle: 'Renamed' }] },
  ]) {
    await save(mine, { ...list, ...change });
    assert.deepEqual(await read(), [], JSON.stringify(change));
  }
  await save(mine, list);
  assert.equal((await read()).length, 1);
  for (const change of [
    { space_id: randomUUID() }, { id: randomUUID() }, { history_id: null }, { revision: '' },
    { workingCopy: true }, { superseded: true }, { lessons: [lesson, lesson] },
    { lessons: [{ ...lesson, assigned: false }] }, { lessons: [{ ...lesson, done: true }] },
  ]) {
    await save(source, { page: { ...page, ...change } });
    assert.deepEqual(await read(), [], JSON.stringify(change));
  }
});

test('the personal workspace and both saved copies must still be available', async t => {
  const { session, offline, save, read, sql } = fixture(t);
  const list = { pathsEnabled: true, paths: [course] };
  await save(mine, list);
  await save(source, { page });
  assert.equal((await read()).length, 1);
  for (const change of [{ origin: 'https://other.example.test' }, { userId: randomUUID() },
    { connection: { workspace: space.id } }]) {
    assert.deepEqual(await read({ ...session, ...change }), []);
  }
  assert.deepEqual(await read(session, { ...space, id: randomUUID() }), []);
  assert.deepEqual(await read(session, { ...space, cloud: { active: false } }), []);
  const age = sql.prepare('UPDATE cache SET stamp=? WHERE path=?');
  age.run(Date.now() - 86400000, mine);
  assert.deepEqual(await read(), []);
  await save(mine, list);
  age.run(Date.now() - 86400000, source);
  assert.deepEqual(await read(), []);
  await offline.closeOfflineSession(session);
  const reopened = { ...session };
  await save(mine, list, reopened);
  await save(source, { page }, reopened);
  assert.equal((await read(reopened)).length, 1);
  assert.deepEqual(await read(), []);
});

test('identical saved lesson positions stay distinct across accounts and workspaces', async t => {
  const { session, save, read } = fixture(t);
  async function key(account, workspace) {
    await save('/spaces/' + workspace.id + '/mytasks', home, account);
    await save(source, { page: { ...page, space_id: workspace.id } }, account);
    const [row] = await read(account, workspace);
    return row.key;
  }
  const original = await key(session, space);
  assert.notEqual(await key({ ...session, userId: randomUUID() }, space), original);
  assert.notEqual(await key({ ...session, origin: 'https://other.example.test' }, space), original);
  assert.notEqual(await key(session, { ...space, id: randomUUID() }), original);
});

test('saved Work intersects Home and shared Markdown by ordinal, with no private destination or unrelated item', async t => {
  const { save, read, work } = fixture(t);
  const markdown = ['~~~', '- [ ] Align edges', '~~~', '- [x] Align edges', '- [ ]', '- [ ] Align edges',
    'Second pass', '* [ ] Align edges', 'Turn the sheet'].join('\r\n');
  const second = { ...box, index: 4, checked: false, review: { draftId: randomUUID() }, url: 'https://example.test' };
  const first = { ...box, index: 3 };
  const unrelated = { ...second, pageId: randomUUID(), text: 'Other page' };
  await save(source, { page: { ...page, markdown } });
  await save(mine, { ...home, tasks: [second, unrelated, first], issues: [{ title: 'Private issue', pageId: page.id }] });
  const [row] = await read();
  const result = await work(row);
  assert.equal(result.incomplete, false);
  assert.deepEqual(result.items, [{ index: 3, text: box.text }, { index: 4, text: box.text }]);
  const item = result.items[1];
  const detail = await work(row, item);
  assert.match(detail.excerpt.before, /Second pass$/);
  assert.equal(detail.excerpt.after, 'Turn the sheet');
  assert.doesNotMatch(JSON.stringify([result, detail]), /draftId|url|example.test|Private issue|Other page/);

  for (const tasks of [
    [first, second, second], [first, second, { ...second, checked: true }], [first, box],
    ...[{ checked: true }, { text: 'Changed label' }, { revision: 'a'.repeat(32) }, { pageTitle: 'Renamed' },
      { spaceId: randomUUID() }, { index: 1 }, { index: 2 }].map(change => [first, { ...second, ...change }]),
  ]) {
    await save(mine, { ...home, tasks });
    const partial = await work(row);
    assert.equal(partial.incomplete, true);
    assert.deepEqual(partial.items, [result.items[0]]);
    assert.deepEqual(await work(row, item), { status: 'stale' });
  }
});

test('a task cannot outlive the exact lesson, assignment, workspace or either saved copy', async t => {
  const { save, read, work, sql, session, offline } = fixture(t);
  const repeated = { ...checklist, lessons: [lesson, { ...lesson, index: 2 }] };
  await save(mine, home);
  await save(source, { page: repeated });
  const [row] = await read();
  const [item] = (await work(row)).items;
  for (const change of [{ userId: randomUUID() }, { origin: 'https://elsewhere.example.test' },
    { connection: { workspace: space.id } }]) {
    assert.deepEqual(await work(row, item, { ...session, ...change }), { status: 'unknown' });
  }
  for (const change of [{ id: randomUUID() }, { cloud: { active: false } }])
    assert.deepEqual(await work(row, item, session, { ...space, ...change }), { status: 'unknown' });
  for (const change of [{ pathsEnabled: false }, { paths: [course, course] },
    { paths: [{ ...course, done: 0 }] }, { paths: [{ ...course, nextIndex: 2 }] }]) {
    await save(mine, { ...home, ...change });
    assert.deepEqual(await work(row, item), { status: 'stale' });
  }
  await save(mine, home);
  for (const change of [{ space_id: randomUUID() }, { history_id: randomUUID() }, { revision: 'a'.repeat(32) },
    { workingCopy: true }, { superseded: true }, { markdown: checklist.markdown + ' changed' },
    { lessons: [{ ...lesson, done: true }] }]) {
    await save(source, { page: { ...repeated, ...change } });
    assert.deepEqual(await work(row, item), { status: 'stale' });
  }
  await save(source, { page: repeated });
  const expire = sql.prepare('UPDATE cache SET stamp=? WHERE path=?');
  expire.run(Date.now() - 86400000, mine);
  assert.deepEqual(await work(row, item), { status: 'stale' });
  await save(mine, home);
  expire.run(Date.now() - 86400000, source);
  assert.deepEqual(await work(row, item), { status: 'stale' });

  // A placeholder is never a title match.
  async function rename(title) {
    await save(source, { page: { ...checklist, title } });
    await save(mine, { ...home, paths: [{ ...course, nextPageTitle: title }], tasks: [{ ...box, pageTitle: title }] });
  }
  await rename('');
  const [untitled] = await read();
  assert.equal((await work(untitled, item)).status, 'saved');
  await rename('Untitled');
  assert.deepEqual(await work(untitled, item), { status: 'stale' });
  await offline.closeOfflineSession(session);
  assert.deepEqual(await work(row, item), { status: 'unknown' });
});

test('writing → exact offline lesson → same draft → same Find match, without opening links or saving', async t => {
  const store = fixture(t);
  const { session, save, sql, offline } = store;
  const other = { ...course, id: randomUUID(), title: 'Finishing', nextIndex: 2 };
  const steps = [lesson, { ...lesson, pathId: other.id, title: other.title, index: 2 }];
  await save(mine, { ...home, paths: [course, other] });
  const shared = { ...page, markdown: '# Fold\nCheck the fold.\n- [ ] Align edges\nhttps://example.test',
    content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'https://example.test' }] }] },
    lessons: steps };
  await save(source, { page: shared });
  const requests = [];
  const workspace = { session, space, writing: offline.emptyWriting() };
  workspace.writing.edits.set(space.id + '/' + page.id, { text: 'Local edit' });
  const view = notebook(workspace, (...args) => requests.push(args), true, store);
  view.press('New private note');
  const type = (label, text) => { view.find(label).onChangeText(text); view.render(); };
  type('Note title', 'Private title');
  type('Note content', 'First thought [[Cover]]');
  const body = view.find('Note content').ref;
  view.appState('background');
  const drafts = await offline.privateDrafts(session, space.id);
  const before = sql.prepare('SELECT total_changes() AS n').get().n;
  view.press('Saved lessons');
  assert.match(view.text(), /Checking lessons/);
  await view.settle();
  assert.match(view.text(), /Bindery/);
  assert.ok(view.find('Read Cover, Proofing · Lesson 2 of 3'));
  assert.doesNotMatch(view.text(), /Private title|First thought|Check the fold/);
  view.press('Read Cover, Finishing · Lesson 3 of 3');
  await view.settle();
  assert.match(view.text(), /Finishing · Lesson 3 of 3\nOffline copy · Saved/);
  assert.match(view.text(), /Check the fold/);
  assert.deepEqual(view.nodes().filter(n => n.onPress).map(n => n.label),
    ['Back to editor', 'Other lessons', 'Saved page tasks', 'Outline', 'Find in page']);
  view.press('Find in page');
  type('Find in page', 'fold');
  view.press('Next match');
  assert.match(view.text(), /2 of 2/);
  const scroll = view.nodes().find(n => n.onScroll).ref;
  view.press('Saved page tasks');
  await view.settle();
  assert.match(view.text(), /Finishing · Lesson 3 of 3/);
  assert.match(view.text(), /Work saved .*\nLesson saved .*\nCurrent status unknown/);
  assert.match(view.text(), /unsent page edit/);
  assert.doesNotMatch(view.text(), /Local edit|First thought|Private title/);
  view.press('View saved checkbox 1, Align edges');
  await view.settle();
  assert.match(view.text(), /Check the fold.\nOpen when saved\nAlign edges\nhttps:\/\/example.test/);
  assert.deepEqual(view.nodes().filter(n => n.onPress).map(n => n.label),
    ['Back to lesson', 'Back to list', 'Back to editor', 'Show in saved lesson']);
  view.press('Show in saved lesson');
  await view.settle();
  assert.match(view.text(), /Finishing · Lesson 3 of 3/);
  assert.match(view.text(), /Current edition unknown/);
  assert.deepEqual(view.nodes().filter(n => n.style?.backgroundColor === 'highlight').map(n => n.children),
    ['- [ ] Align edges']);
  view.press('Find in page');
  type('Find in page', 'edges');
  assert.match(view.text(), /1 of 1/);
  view.press('Close find in page');
  view.press('Go to checkbox 1');
  view.press('Back to checkbox');
  await view.settle();
  assert.match(view.text(), /Open when saved\nAlign edges/);
  view.hardwareBack();
  await view.settle();
  assert.ok(view.find('View saved checkbox 1, Align edges'));
  view.hardwareBack();
  assert.equal(view.nodes().find(n => n.onScroll).ref, scroll);
  assert.equal(view.find('Find in page').value, 'fold');
  assert.match(view.text(), /2 of 2/);
  view.hardwareBack();
  assert.equal(view.find('Note content').ref, body);
  assert.equal(view.find('Note content').value, 'First thought [[Cover]]');
  assert.equal(view.find('Note title').value, 'Private title');
  assert.equal(sql.prepare('SELECT total_changes() AS n').get().n, before);
  assert.deepEqual(await offline.privateDrafts(session, space.id), drafts);
  assert.deepEqual(store.calls, []);

  type('Note content', 'Second thought');
  view.press('Saved lessons');
  await view.settle();
  assert.match(view.text(), /Finishing · Lesson 3 of 3/);
  assert.equal(view.find('Find in page').value, 'fold');
  assert.match(view.text(), /2 of 2/);
  view.press('Back to editor');
  assert.equal(view.find('Note content').value, 'Second thought');

  // A different revision of the same page cannot inherit the old match.
  await save(source, { page: { ...shared, revision: 'a'.repeat(32), markdown: 'Changed copy' } });
  view.press('Saved lessons');
  await view.settle();
  assert.ok(view.find('Read Cover, Finishing · Lesson 3 of 3'));
  view.press('Read Cover, Proofing · Lesson 2 of 3');
  await view.settle();
  assert.match(view.text(), /Changed copy/);
  assert.doesNotMatch(view.text(), /2 of 2/);
  view.press('Other lessons');
  view.press('Back to editor');
  assert.equal(view.find('Note content').ref, body);
  workspace.space = { ...space, role: 'viewer' };
  view.render();
  assert.equal(view.find('Saved lessons'), undefined);
  assert.deepEqual(requests, []);
});

test('Home resumes the exact draft, saved lesson and checkbox without a request or write', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { session, offline, save, calls, changes } = fixture(t);
  const workspace = { session, space, writing: offline.emptyWriting() };
  const other = { ...course, id: randomUUID(), nextIndex: 2 };
  const tasks = Array.from({ length: 5 }, (_, index) => ({ ...box, index }));
  const markdown = tasks.map(({ text }, i) => 'Pass ' + (i + 1) + '\n- [ ] ' + text).join('\n');
  const shared = { ...page, markdown, lessons: [lesson, { ...lesson, pathId: other.id, index: 2 }] };
  await save(source, { page: shared });
  await save(mine, { ...home, paths: [course, other], tasks });
  const base = '/spaces/' + space.id;
  await save(base + '/pages', { pages: [] });
  await save(base + '/procedure-tasks', { tasks: [] });
  const draft = { localId: randomUUID(), origin: session.origin, user: session.userId, space: space.id,
    title: 'Private proof', markdown: 'My changes', attempt: randomUUID() };
  await offline.keepPrivateDraft(session, space.id, draft.localId, draft);
  const newer = { ...draft, localId: randomUUID(), markdown: 'Different draft', attempt: undefined };
  await offline.keepPrivateDraft(session, space.id, newer.localId, newer);
  const request = async (_, path) => { calls.push(path); throw Error('Unexpected request'); };
  const view = homeReader({ workspace, request, offline, calls, pages: true }, () => {});
  t.after(() => view.unmount());
  await view.settle();
  assert.deepEqual(calls.splice(0), [base + '/pages', mine, base + '/procedure-tasks']);
  const before = changes();
  view.find('Search page titles').onChangeText('sheet');
  view.render();
  view.press('2 private drafts on this device');
  await view.settle();
  view.press('Private proof, Save unconfirmed');
  view.press('Saved lessons');
  await view.settle();
  view.press('Read Cover, Proofing · Lesson 3 of 3');
  await view.settle();
  view.press('Find in page');
  view.search('pass');
  view.press('Next match');
  view.press('Saved page tasks');
  await view.settle();
  view.press('Show more saved tasks');
  view.press('View saved checkbox 5, Align edges');
  await view.settle();
  const resume = 'Resume saved checkbox 5';
  const editor = view.find('Note content').ref;
  view.press('Back to editor from saved tasks');
  assert.equal(view.find('Note content').ref, editor);
  view.press(resume);
  await view.settle();
  await view.settle();
  assert.match(view.text(), /Open when saved/);
  async function leaveEditor() {
    view.press('Back to private notes');
    t.mock.timers.tick(300);
    await view.settle();
    view.press('Done');
    await view.settle();
    assert.equal(view.find('Search page titles').value, 'sheet');
    assert.doesNotMatch(view.text(), /Private proof|My changes|Different draft/);
  }
  view.press('Back to editor from saved tasks');
  await leaveEditor();
  assert.equal(view.find(resume).accessibilityLabel ?? view.find(resume).label, resume);
  assert.match(view.text(), /Offline copy · Private draft/);
  t.mock.method(offline, 'privateDraft', async () => { throw Error('Storage details'); }, { times: 1 });
  view.press(resume);
  await view.settle();
  assert.match(view.text(), /Couldn’t read this draft/);
  assert.doesNotMatch(view.text(), /Storage details/);
  view.press('Try again');
  await view.settle();
  assert.match(view.text(), /Checking lessons on this device/);
  await view.settle();
  assert.match(view.text(), /Reading saved tasks/);
  await view.settle();
  assert.match(view.text(), /Proofing · Lesson 3 of 3/);
  assert.match(view.text(), /Offline copy · Work saved.*\nLesson saved.*\nCurrent status unknown/);
  assert.match(view.text(), /Pass 5\nOpen when saved\nAlign edges/);
  view.press('Back to list');
  await view.settle();
  assert.ok(view.find('View saved checkbox 5, Align edges'));
  view.press('Back to lesson');
  assert.equal(view.find('Find in page').value, 'pass');
  assert.match(view.text(), /2 of 5/);
  view.press('Back to editor');
  assert.equal(view.find('Note content').value, draft.markdown);
  assert.equal(view.find('Note content').editable, false);
  assert.ok(view.find('Retry save'));
  assert.equal(view.find(resume), undefined);
  await leaveEditor();
  assert.deepEqual(await offline.privateDraft(session, space, draft.localId), draft);
  assert.equal(changes(), before);
  assert.deepEqual(calls, []);

  // Only a different occurrence of the same page survives. No singleton fallback.
  await save(mine, { ...home, tasks });
  view.press('Resume saved lesson');
  await view.settle();
  await view.settle();
  assert.match(view.text(), /isn’t in your recent offline copies/);
  assert.equal(view.find('Find in page'), undefined);
  assert.doesNotMatch(view.text(), /Open when saved|Pass 5/);
  view.press('Back to editor');
  await leaveEditor();
  assert.ok(view.find('Resume private draft'));
  view.press('Resume private draft');
  await view.settle();
  assert.equal(view.find('Note content').value, draft.markdown);
  assert.equal(view.find('Back to editor'), undefined);
  await leaveEditor();
  workspace.space = { ...space, role: 'viewer' };
  view.render();
  assert.equal(view.find('Resume private draft'), undefined);
  assert.deepEqual(calls, []);
});

test('Other lessons keeps Find and scroll separate for two positions on the same page', async t => {
  const store = fixture(t);
  const { session, offline, save, changes, calls } = store;
  const other = { ...course, id: randomUUID(), nextIndex: 2 };
  await save(mine, { ...home, paths: [course, other] });
  await save(source, { page: { ...checklist, markdown: 'Fold here. Fold again.',
    lessons: [lesson, { ...lesson, pathId: other.id, index: 2 }] } });
  const view = notebook({ session, space, writing: offline.emptyWriting() }, assert.fail, true, store);
  const before = changes();
  view.press('New private note');
  const editor = view.find('Note content').ref;
  view.press('Saved lessons');
  await view.settle();
  assert.match(view.text(), /Current versions unknown/);
  view.press('Read Cover, Proofing · Lesson 2 of 3');
  await view.settle();
  view.press('Find in page');
  view.find('Find in page').onChangeText('fold');
  view.render();
  view.press('Next match');
  view.press('Other lessons');
  assert.match(view.text(), /Lesson 2 of 3\nReading now · Saved/);
  assert.ok(view.find('Return to Cover, Proofing · Lesson 2 of 3'));
  assert.doesNotMatch(view.text(), /Fold here/);
  view.hardwareBack();
  await view.settle();
  assert.equal(view.find('Find in page').value, 'fold');
  assert.match(view.text(), /2 of 2/);
  view.press('Other lessons');
  view.press('Read Cover, Proofing · Lesson 3 of 3');
  await view.settle();
  assert.equal(view.find('Find in page').value, undefined);
  const scroll = () => view.nodes().find(node => node.onScroll);
  scroll().onScroll({ nativeEvent: { contentOffset: { y: 345 } } });
  view.press('Other lessons');
  assert.match(view.text(), /Lesson 3 of 3\nReading now · Saved/);
  view.press('Read Cover, Proofing · Lesson 2 of 3');
  await view.settle();
  assert.equal(view.find('Find in page').value, 'fold');
  assert.equal(view.find('Find in page').autoFocus, false);
  assert.match(view.text(), /2 of 2/);
  view.press('Other lessons');
  view.press('Read Cover, Proofing · Lesson 3 of 3');
  await view.settle();
  const jumps = [];
  scroll().ref.current = { scrollTo: options => jumps.push(options) };
  scroll().onContentSizeChange();
  scroll().onContentSizeChange();
  assert.deepEqual(jumps, [{ y: 345, animated: false }]);
  view.press('Back to editor');
  assert.equal(view.find('Note content').ref, editor);
  assert.deepEqual(calls, []);
  assert.equal(changes(), before);
});

test('a replaced lesson never inherits a tap, a retry or a previous Find match', async t => {
  const store = fixture(t);
  const { session, offline, save, changes, calls } = store;
  const other = { ...course, id: randomUUID(), nextIndex: 2 };
  await save(mine, { ...home, paths: [course, other] });
  await save(source, { page: { ...page, lessons: [lesson, { ...lesson, pathId: other.id, index: 2 }] } });
  const view = notebook({ session, space, writing: offline.emptyWriting() }, assert.fail, true, store);
  view.press('New private note');
  view.press('Saved lessons');
  await view.settle();
  const button = 'Read Cover, Proofing · Lesson 2 of 3';
  await save(mine, home);
  await save(source, { page: { ...page, history_id: randomUUID(), markdown: 'New fold' } });
  const before = changes();
  view.press(button);
  await view.settle();
  assert.match(view.text(), /isn’t in your recent offline copies/);
  assert.doesNotMatch(view.text(), /Check the fold|New fold|Reading now/);
  assert.equal(view.find('Find in page'), undefined);
  view.press(button);
  await view.settle();
  assert.match(view.text(), /New fold/);
  assert.equal(changes(), before);
  view.press('Find in page');
  view.find('Find in page').onChangeText('fold');
  view.render();
  view.press('Back to editor');
  await save(source, { page });
  view.press('Saved lessons');
  await view.settle();
  assert.match(view.text(), /isn’t in your recent offline copies/);
  assert.equal(view.find('Find in page'), undefined);
  view.press('Back to editor');
  view.press('Saved lessons');
  await view.settle();
  assert.match(view.text(), /Check the fold/);
  assert.equal(view.find('Find in page').value, undefined);
  t.mock.method(offline, 'savedCopies', () => { throw Error('Device details'); }, { times: 1 });
  view.appState('active');
  await view.settle();
  assert.match(view.text(), /Couldn’t read lessons/);
  assert.doesNotMatch(view.text(), /Device details|Check the fold/);
  await save(source, { page: { ...page, revision: 'c'.repeat(32), markdown: 'Another copy' } });
  view.press('Try again');
  await view.settle();
  assert.match(view.text(), /isn’t in your recent offline copies/);
  assert.doesNotMatch(view.text(), /Another copy|Check the fold/);
  view.hardwareBack();
  assert.deepEqual(calls, []);
});

test('empty and failed lookups stay local, and Back cancels a pending read', async t => {
  const store = fixture(t);
  const workspace = { session: store.session, space };
  const requests = [];
  const view = notebook(workspace, (...args) => requests.push(args), true, store);
  view.press('New private note');
  view.press('Saved lessons');
  await view.settle();
  assert.match(view.text(), /No recent lesson copies/);
  view.hardwareBack();
  await store.save(mine, { pathsEnabled: true, paths: [course] });
  await store.save(source, { page });
  const original = store.offline.savedCopies;
  const pending = Promise.withResolvers();
  t.mock.method(store.offline, 'savedCopies', session => ({
    ...original(session), read: () => pending.promise,
  }), { times: 1 });
  view.press('Saved lessons');
  view.hardwareBack();
  pending.reject(Error('Late device error'));
  await view.settle();
  assert.ok(view.find('Note content'));
  t.mock.method(store.offline, 'savedCopies', () => { throw Error('Sensitive device details'); }, { times: 1 });
  view.press('Saved lessons');
  await view.settle();
  assert.match(view.text(), /Couldn’t read lessons/);
  assert.doesNotMatch(view.text(), /Sensitive|Check the fold/);
  view.press('Try again');
  await view.settle();
  assert.match(view.text(), /Check the fold/);
  workspace.space = { ...space, id: randomUUID() };
  view.render();
  assert.doesNotMatch(view.text(), /Check the fold|Offline copy/);
  assert.deepEqual(requests, []);
});

test('a saved task shows only its own edit state and drops stale or dismissed results on retry', async t => {
  const store = fixture(t);
  const { session, save, offline, sql, changes } = store;
  await save(mine, home);
  await save(source, { page: checklist });
  const base = { baseId: page.history_id, revision: page.revision, expectedReleaseId: null };
  await offline.queueEdit(session, space.id, randomUUID(), page.title, 'Unrelated edit', base);
  await offline.queueEdit({ ...session, userId: randomUUID() }, space.id, page.id, page.title, 'Other account', base);
  const view = notebook({ session, space, writing: offline.emptyWriting() }, assert.fail, true, store);
  view.press('New private note');
  view.press('Saved lessons');
  await view.settle();
  view.press('Saved page tasks');
  await view.settle();
  assert.doesNotMatch(view.text(), /waiting to sync|blocked|Unrelated edit|Other account/);
  const id = await offline.queueEdit(session, space.id, page.id, page.title, 'Unsent text', base);
  const action = 'View saved checkbox 1, Align edges';
  view.press(action);
  await view.settle();
  assert.match(view.text(), /page edit is waiting to sync/);
  sql.prepare('UPDATE edits SET blocked=1 WHERE id=?').run(id);
  const queue = await offline.drafts(session, space.id);
  const before = changes();
  view.appState('background');
  view.appState('active');
  await view.settle();
  assert.match(view.text(), /Page edit blocked.*Connect/);
  assert.doesNotMatch(view.text(), /Unsent text|Other account|Unrelated edit/);
  assert.equal(changes(), before);
  view.press('Back to list');
  await view.settle();
  await save(mine, { ...home, tasks: [] });
  view.press(action);
  await view.settle();
  assert.match(view.text(), /changed or expired/);
  assert.doesNotMatch(view.text(), /Align edges|Open when saved/);
  await save(mine, home);
  const original = offline.savedCopies;
  t.mock.method(offline, 'savedCopies', () => { throw Error('Sensitive error'); }, { times: 1 });
  view.press('Try again');
  await view.settle();
  assert.match(view.text(), /Couldn’t read tasks/);
  assert.doesNotMatch(view.text(), /Sensitive|Open when saved/);
  view.press('Try again');
  await view.settle();
  assert.match(view.text(), /Open when saved/);
  const pending = Promise.withResolvers();
  t.mock.method(offline, 'savedCopies', s => ({ ...original(s), queuedEdit: () => pending.promise }), { times: 1 });
  view.press('Back to list');
  assert.match(view.text(), /Reading saved tasks/);
  view.press('Back to lesson');
  await offline.clearCache(session);
  view.press('Saved page tasks');
  await view.settle();
  pending.resolve('waiting');
  await view.settle();
  assert.match(view.text(), /changed or expired/);
  assert.equal(view.find(action), undefined);
  assert.deepEqual(store.calls, []);
  assert.deepEqual(await offline.drafts(session, space.id), queue);
  view.press('Back to editor from saved tasks');
});

test('a visible checkbox expires with the older copy and returns to the same lesson', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.parse('2026-12-04T12:00:00Z') });
  const store = fixture(t);
  const { session, save, offline } = store;
  await save(mine, home);
  t.mock.timers.tick(86400000 - 1000);
  await save(source, { page: checklist });
  const view = notebook({ session, space, writing: offline.emptyWriting() }, assert.fail, true, store);
  view.press('New private note');
  for (const label of ['Saved lessons', 'Saved page tasks', 'View saved checkbox 1, Align edges']) {
    view.press(label);
    await new Promise(resolve => setImmediate(resolve));
    view.render();
  }
  assert.match(view.text(), /Open when saved/);
  // Saving the same task list again cannot extend the original reader.
  await save(mine, home);
  view.press('Show in saved lesson');
  await new Promise(resolve => setImmediate(resolve));
  view.render();
  assert.match(view.text(), /First pass/);
  t.mock.timers.tick(1000);
  view.render();
  assert.match(view.text(), /saved copy expired/);
  assert.doesNotMatch(view.text(), /Open when saved|First pass/);
  view.press('Back to checkbox');
  await new Promise(resolve => setImmediate(resolve));
  view.render();
  assert.match(view.text(), /changed or expired/);
  view.press('Back to lesson');
  assert.match(view.text(), /Offline copy · Saved/);
  assert.match(view.text(), /changed or expired/);
  assert.doesNotMatch(view.text(), /First pass/);
  assert.equal(view.find('Find in page'), undefined);
  assert.equal(view.find('Saved page tasks'), undefined);
  assert.deepEqual(store.calls, []);
});

test('only readable copies count toward the six most recent lessons', async t => {
  const { save, read, sql } = fixture(t);
  const paths = Array.from({ length: 13 }, () => ({ ...course, id: randomUUID(), nextPageId: randomUUID() }));
  await save(mine, { pathsEnabled: true, paths });
  const now = Date.now();
  for (const [index, path] of paths.entries()) {
    const key = '/pages/' + path.nextPageId;
    await save(key, { page: { ...page, id: path.nextPageId, superseded: index >= 7,
      lessons: [{ ...lesson, pathId: path.id }] } });
    sql.prepare('UPDATE cache SET stamp=? WHERE path=?').run(now - 100 + index, key);
  }
  assert.deepEqual((await read()).map(row => row.step.pathId), paths.slice(1, 7).reverse().map(path => path.id));
});

test('a viewer can return to a read-only note and revisit a passage until the cache clears', async t => {
  const store = fixture(t);
  await store.save(mine, { pathsEnabled: true, paths: [course] });
  await store.save(source, { page });
  const note = { id: randomUUID(), baseId: randomUUID(), title: 'Private checklist', markdown: 'Look at the cover',
    archived: false, content: null, folder: '', preview: '', delegated: false };
  const requests = [];
  const view = notebook({ space: { ...space, role: 'viewer' }, session: store.session }, async (_, path) => {
    requests.push(path);
    return path.endsWith('/search') ? { notes: [note], nextOffset: null } : { note };
  }, false, store);
  view.press('Private notes');
  await view.settle();
  view.press(note.title);
  await view.settle();
  assert.equal(requests.length, 2);
  view.press('Saved lessons');
  await view.settle();
  const scroll = () => view.nodes().find(node => node.onScroll);
  scroll().onScroll({ nativeEvent: { contentOffset: { y: 320 } } });
  view.press('Saved page tasks');
  await view.settle();
  assert.match(view.text(), /Task status unknown/);
  assert.doesNotMatch(view.text(), /No open checkboxes/);
  await store.save(mine, { ...home, tasks: [] });
  view.press('Try again');
  await view.settle();
  assert.match(view.text(), /No open checkboxes for this page in saved Work/);
  view.press('Back to lesson');
  view.press('Back to note');
  assert.match(view.text(), /Look at the cover/);
  assert.equal(view.find('Note content'), undefined);
  view.press('Saved lessons');
  await view.settle();
  const jumps = [];
  scroll().ref.current = { scrollTo: args => jumps.push(args) };
  scroll().onContentSizeChange();
  scroll().onContentSizeChange();
  assert.deepEqual(jumps, [{ y: 320, animated: false }]);
  view.hardwareBack();
  await store.offline.clearCache(store.session);
  view.press('Saved lessons');
  await view.settle();
  assert.match(view.text(), /No recent lesson copies/);
  assert.doesNotMatch(view.text(), /Check the fold|Private checklist/);
  view.hardwareBack();
  assert.match(view.text(), /Look at the cover/);
  assert.equal(requests.length, 2);
});
