// Two saved sessions on one synthetic installation. No sign-in, pairing,
// background worker, browser, listener or external fetch runs in this fixture.
// From the checkout root with Node 22 and the locked mobile dependencies:
// TZ=UTC node --experimental-test-isolation=none --test mobile/test/selfhost-journey.test.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const nacl = require('tweetnacl');
const { calendar, load, offlineClient } = require('./harness.cjs');
const { readerScreen, homeReader } = require('./reader-screen.cjs');
const { notebook } = require('./private-notebook.cjs');
const { workspaceLink } = load('../../web/src/lib/workspaceLink.ts', {});
const { pairingStatus } = load('../../web/src/components/ConnectDevices.tsx', {
  react: {}, 'react/jsx-runtime': {}, 'qrcode.react': {}, 'lucide-react': {}, '../lib/api': {}, '../lib/useApiResource': {},
});
const { parsePageTasks } = load('../../server/src/team/tasks.ts', {
  '../db.js': {}, '../learning/assignments.js': {}, '../learning/procedureScope.js': {}, '../learning/practice.js': {},
});

const uuid = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const origin = 'https://studio.example.test';
const space = { id: uuid(1), name: 'Print room', role: 'editor' };
const other = { id: uuid(2), name: 'Workshop', role: 'viewer' };
const userId = uuid(3);
const base = '/spaces/' + space.id, mine = base + '/mytasks', procedures = base + '/procedure-tasks';
const web = '/app/space/' + space.id;
const markdown = '- [x] Load paper\n- [ ] Inspect the proof';
const page = { id: uuid(4), space_id: space.id, title: 'First sheet', markdown, history_id: uuid(5),
  revision: createHash('md5').update(markdown).digest('hex') };
const pagePath = '/pages/' + page.id;
const pages = base + '/pages';
const libraryPage = { id: page.id, title: page.title, updated_at: '2026-12-03T09:00:00Z', is_template: false };
const course = { id: uuid(6), title: 'Proofing', done: 1, total: 2, due_date: null,
  nextIndex: 1, nextPageId: page.id, nextPageTitle: page.title };
const lesson = { pathId: course.id, index: 1, total: 2, title: course.title, assigned: true, done: false };
const issue = { id: uuid(7), version: 2, title: 'Order ink', priority: 'normal', state: 'active', due: null };
const task = parsePageTasks(markdown).find(row => !row.checked);
const list = { pathsEnabled: true, paths: [course], completedToday: 1,
  tasks: [{ pageId: page.id, pageTitle: page.title, index: task.index, text: task.text, checked: false, revision: page.revision }] };
const notes = base + '/notes';
const source = { id: uuid(8), baseId: uuid(9), archived: false, title: 'Notebook', markdown: 'See [[Paper]]',
  content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'See [[Paper]]' }] }] } };
const paper = { id: uuid(10), baseId: uuid(11), archived: false, title: 'Paper', markdown: 'Use the cream stock.', content: null };
const checkbox = 'View open page task, Inspect the proof, First sheet · Checkbox 2';
const assigned = 'View assigned issue, Order ink, In progress · normal priority';
const checkSaved = 'Check lesson and Work, First sheet';

// Exercise Layout's actual cold restore and workspace choice. Simulate only
// the native stores, tab shell and background services.
async function restore(t, saved, phone, fetch, calls) {
  t.mock.method(globalThis, 'fetch', () => {
    calls.push('unexpected network request');
    throw Error('Only fixture responses are allowed');
  });
  const servers = { configuredHost: '', cloudHost: '', phoneHost: '' };
  const { request } = load('../session.tsx', {
    './connect': phone, './servers': servers, './paired': {}, './demo': {},
    react: { createContext() {} }, 'react-native': { StyleSheet: { create: styles => styles } },
  }, fetch);
  const storage = offlineClient({ request });
  const { offline, sql } = storage;
  const store = new Map([['set.session.v1', JSON.stringify(saved)],
    ['set.workspace.v1', JSON.stringify([origin, userId, space.id])]]);
  const listeners = new Set();
  let workspace, error, home;
  const shell = readerScreen({ offline, request, calls }, (imports, unexpected) => {
    const native = imports['react-native'];
    native.AppState = { addEventListener(_, fn) {
      listeners.add(fn);
      return { remove: () => listeners.delete(fn) };
    } };
    native.Linking.addEventListener = () => ({ remove() {} });
    const { default: Layout } = load('../app/_layout.tsx', {
      ...imports, '../ui': imports['./ui'], '../session': { ...imports['./session'],
        Workspace: { Provider: ({ value }) => { workspace = value; } } },
      '../offline': offline, '../servers': servers, '../demo': { go: false },
      '../incoming': { recoverAttachments() {}, hasIncoming: () => false, endSharing() {} },
      '../device': { Sync: 'Sync' }, '../Workspaces': {}, '../push': {}, '../pairCode': {},
      '../ConnectPhone': { ConnectPhone: props => { error = props.error; } },
      '../connectionHelp': load('../connectionHelp.ts', {}), '../lookout.png': 'image',
      'expo-router': {}, 'expo-status-bar': {}, 'expo-modules-core': {},
      'expo-router/native-tabs': { NativeTabs: { Trigger: {} } },
      'expo-secure-store': { getItemAsync: async key => store.get(key), deleteItemAsync: async key => store.delete(key),
        setItemAsync: async (key, value) => store.set(key, value) },
    }, unexpected);
    return [Layout, {}];
  });
  t.after(() => { home?.unmount(); shell.unmount(); sql.close(); });
  await shell.settle();
  assert.deepEqual(workspace?.space, space);
  assert.equal(workspace.session.userId, userId);
  const library = notebook(workspace, request, false, storage);
  const urls = [];
  let step, refresh;
  home = homeReader({ workspace, offline, request, calls, pages: true, openURL: async url => urls.push(url) },
    ({ data, renderItem, onRefresh }) => {
      refresh = onRefresh;
      data.forEach((item, index) => {
        const row = renderItem({ item, index });
        if (item.step) step = row;
      });
    });
  await home.settle();
  return { home, library, workspace, sql, offline, urls, store, refresh: () => refresh(),
    async checkDevice() {
      for (const listener of listeners) listener('active');
      await shell.settle();
      return error;
    },
    async lesson() {
      assert.equal(step.disabled, false);
      step.onPress();
      home.foreground();
      home.render();
      await home.settle();
    },
    handoff(relative) {
      assert.equal(workspaceLink(relative), relative);
      assert.deepEqual(urls.splice(0), [origin + relative]);
    },
  };
}

test('self-host · saved HTTPS workspace → private note, lesson, edition receipt and assigned issue → review and return',
  { timeout: 5000 }, async t => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-04T12:00:00Z') });
    const calls = [];
    const reads = (...expected) => assert.deepEqual(calls.splice(0), expected);
    // The same page has a receipt in an earlier edition and an unfinished live step.
    const edition = { pathId: course.id, editionId: uuid(13), title: course.title, number: 1,
      assignedAt: '2026-12-01T09:00:00Z', done: 1, total: 1 };
    const editionPath = '/v1' + base + '/courses/' + course.id + '/editions/' + edition.editionId;
    const completedAt = '2026-12-02T09:00:00Z';
    let version = issue.version, editionAllowed = true;
    async function fetch(url, options) {
      const path = url.slice((origin + '/api').length);
      const search = path === notes + '/search';
      const valid = url === origin + '/api' + path && options.redirect === 'error' &&
        options.headers.Authorization === 'Bearer fixture' && (search
          ? options.method === 'POST' && options.body === JSON.stringify({ search: '', offset: 0, trashed: '0' })
          : options.method === 'GET' && !options.body);
      calls.push(valid ? path : 'unexpected request');
      if (path === '/spaces') return Response.json({ spaces: [other, space] });
      if (path === pages) return Response.json({ pages: [libraryPage] });
      if (path === mine) return Response.json({ ...list, editionAssignments: [edition], issues: [{ ...issue, version }] });
      if (path === editionPath) return editionAllowed ? Response.json({ edition: {
        id: edition.editionId, number: edition.number, publishedAt: '2026-11-30T09:00:00Z',
        assignment: { assignedAt: edition.assignedAt }, receipts: [{ index: 0, completedAt }],
        snapshot: { title: edition.title, lessons: [{ pageId: page.id, title: page.title, markdown: 'Old instructions' }] },
      } }) : new Response(null, { status: 403 });
      if (path === procedures) return Response.json({ tasks: [] });
      if (path === pagePath) return Response.json({ page: { ...page, lessons: [lesson] } });
      if (path === pagePath + '/backlinks?references=1') return Response.json({
        trail: { workingCopy: false, superseded: false, editionUrl: null, lessons: [lesson] },
      });
      if (search) return Response.json({ nextOffset: null, notes: [source, paper].map(({ id, title }) =>
        ({ id, title, folder: '', preview: '', delegated: false })) });
      for (const note of [source, paper]) if (path === notes + '/' + note.id) return Response.json({ note });
      if (path === pagePath + '?lesson=1') return Response.json({ page: { ...page, lessons: [{ ...lesson, textStep: true }] } });
      throw Error('Unexpected endpoint');
    }
    const run = await restore(t, { origin, userId, token: 'fixture' }, {}, fetch, calls);
    const { library, home, sql, urls } = run;
    reads('/spaces', pages, mine, procedures);
    const changes = () => sql.prepare('SELECT total_changes() AS n').get().n;
    const initial = changes();
    library.press('Private notes');
    await library.settle();
    library.press('Notebook');
    await library.settle();
    library.press('Linked notes');
    await library.settle();
    reads(notes + '/search', notes + '/' + source.id);
    library.press('Follow link, Paper');
    await library.settle();
    assert.match(library.text(), /Saved note · Read only[\s\S]*Use the cream stock/);
    library.press('Back to note');
    assert.match(library.text(), /See \[\[Paper\]\]/);
    library.press('Back to notes');
    await library.settle();
    library.press('Done');
    reads(notes + '/' + paper.id, notes + '/search');
    assert.equal(changes(), initial);

    home.find('Search page titles').onChangeText('sheet');
    home.render();
    assert.match(home.text(), /1 match/);
    const before = home.text();
    home.press(page.title + ', updated ' + new Date(libraryPage.updated_at).toLocaleString());
    await home.settle();
    home.press('Find in page');
    home.search('proof');
    reads(pagePath);
    const opened = changes();
    home.press('Procedures and lessons');
    await home.settle();
    assert.deepEqual(urls, []);
    await home.press('Open lesson 2 in browser');
    run.handoff(web + '/page/' + page.id + '?path=' + course.id + '&step=1');
    home.foreground();
    await home.settle();
    assert.equal(home.highlighted(), 'proof');
    home.press('Done');
    reads(pagePath + '/backlinks?references=1');
    assert.equal(changes(), opened);
    assert.equal(home.text(), before);

    home.press('View record, Completed edition, Proofing, Edition 1 · 1 lesson acknowledged\nAssigned ' +
      calendar.localTime(edition.assignedAt));
    await home.settle();
    reads(editionPath);
    assert.ok(home.text().includes('Lesson 1 · First sheet\nEdition receipt · ' + calendar.localTime(completedAt)));
    assert.deepEqual(home.actions(), ['Back to assignments', 'Review edition 1 in browser']);
    assert.deepEqual(urls, []);
    editionAllowed = false;
    await home.press('Review edition 1 in browser');
    home.render();
    reads(editionPath);
    assert.doesNotMatch(home.text(), /Edition receipt|Old instructions/);
    assert.deepEqual(home.actions(), ['Back to assignments', 'Try again']);
    assert.deepEqual(urls, []);
    home.press('Back to assignments');
    assert.equal(home.text(), before);
    assert.equal(changes(), opened);

    await run.lesson();
    reads(pagePath + '?lesson=1');
    const cached = changes();
    assert.ok(home.find('Mark complete'));
    home.press('Check related work, First sheet');
    await home.settle();
    reads(mine, pagePath, pagePath + '/backlinks?references=1');
    assert.deepEqual(home.actions(), ['Close', 'View shared checkbox 2, Inspect the proof', 'Hide review']);
    home.press('Hide review');
    assert.ok(home.find('Mark complete'));
    assert.deepEqual(urls, []);
    await home.press('Open assignment in browser');
    run.handoff(web + '/page/' + page.id + '?path=' + course.id + '&step=1');
    home.foreground();
    await home.settle();
    home.press('Close');
    await home.settle();
    reads();
    assert.equal(home.text(), before);
    assert.equal(changes(), cached);

    home.press(assigned);
    await home.settle();
    reads(mine);
    assert.deepEqual(urls, []);
    version++;
    await home.press('Open issue in browser');
    home.render();
    assert.deepEqual(home.actions(), ['Back to Home']);
    assert.deepEqual(urls, []);
    home.press('Back to Home');
    reads(mine);
    run.refresh();
    home.render();
    await home.settle();
    reads(pages, mine, procedures);
    const refreshed = changes();
    home.press(assigned);
    await home.settle();
    await home.press('Open issue in browser');
    run.handoff(web + '/work/' + issue.id);
    home.foreground();
    await home.settle();
    home.press('Back to Home');
    reads(mine, mine);
    assert.equal(home.text(), before);
    assert.equal(home.find('Search page titles').value, 'sheet');
    assert.equal(changes(), refreshed);
    assert.deepEqual(await run.offline.drafts(run.workspace.session, space.id), []);
  });

function fixtureReads(replies, calls, connected = () => true) {
  return async (url, options) => {
    const path = url.slice((origin + '/api').length);
    const valid = url === origin + '/api' + path && options.redirect === 'error' &&
      options.headers.Authorization === 'Bearer fixture' && options.method === 'GET' && !options.body && replies.has(path);
    calls.push(valid ? path : 'unexpected request');
    if (!connected() || replies.get(path) === 'offline') throw new TypeError('Offline');
    const reply = await replies.get(path);
    return typeof reply === 'number' ? new Response(null, { status: reply }) : Response.json(reply);
  };
}

test('self-host · Home finds an unfinished page in the saved list and returns to the same search', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.parse('2026-12-04T12:00:00Z') });
  const calls = [];
  const newer = Array.from({ length: 7 }, (_, i) => ({ ...libraryPage, id: uuid(20 + i),
    title: 'Sheet ' + i, updated_at: new Date(Date.now() - i * 60000).toISOString() }));
  const catalog = { pages: [libraryPage, ...newer, { ...newer[0], id: uuid(30), title: 'Sheet template', is_template: true }] };
  const shared = { ...page, activeReleaseId: null };
  const replies = new Map([
    ['/spaces', { spaces: [space] }], [pages, catalog], [mine, list], [procedures, { tasks: [] }], [pagePath, { page: shared }],
  ]);
  const run = await restore(t, { origin, userId, token: 'fixture' }, {}, fixtureReads(replies, calls), calls);
  const { home, workspace, offline, sql, urls } = run;
  assert.deepEqual(calls.splice(0), ['/spaces', pages, mine, procedures]);
  const edit = { text: 'Unpublished fix', base: offline.editBase(shared) };
  workspace.writing.edits.set(space.id + '/' + page.id, edit);
  workspace.writing.edits.set(other.id + '/' + newer[0].id, edit);
  const target = page.title + ', updated ' + new Date(libraryPage.updated_at).toLocaleString() + ', Unsent edit on this device';
  home.render();
  assert.ok(home.find(target));
  home.press(target);
  await home.settle();
  assert.deepEqual(calls.splice(0), [pagePath]);
  assert.ok(home.find('Resume edit'));
  home.press('Done');

  replies.set(pages, 'offline');
  replies.set(pagePath, 'offline');
  run.refresh();
  home.render();
  await home.settle();
  assert.deepEqual(calls.splice(0), [pages, mine, procedures]);
  const changes = () => sql.prepare('SELECT total_changes() AS n').get().n;
  const before = changes();
  assert.match(home.text(), /Offline · Page list saved .*Some pages may need a connection/);
  assert.match(home.text(), /First sheet\nUnsent edit on this device[\s\S]*Sheet 0/);
  assert.doesNotMatch(home.text(), /Sheet 1|Sheet template|Unpublished fix/);
  assert.equal(home.text().match(/Unsent edit on this device/g).length, 1);
  assert.equal(home.find('Open Library'), undefined);
  home.press('Show more pages');
  assert.ok(home.find('Open Library'));
  home.find('Search page titles').onChangeText('sheet');
  home.render();
  assert.match(home.text(), /6 of 8 matches/);
  assert.equal(home.find('Open Library'), undefined);
  home.press('Show more matches');
  assert.match(home.text(), /Sheet 6/);
  const results = home.text();
  home.press(target);
  await home.settle();
  assert.ok(home.find('Resume edit'));
  assert.equal(home.find('Open page in browser'), undefined);
  home.press('Done');
  assert.equal(home.find('Search page titles').value, 'sheet');
  assert.equal(home.text(), results);
  assert.deepEqual(calls.splice(0), [pagePath]);
  assert.equal(changes(), before);
  assert.deepEqual(urls, []);

  replies.set(pages, 503);
  home.press('Refresh pages');
  await home.settle();
  assert.match(home.text(), /Could not load pages/);
  assert.doesNotMatch(home.text(), /No pages yet|No matching titles|Unsent edit on this device/);
  replies.set(pages, catalog);
  workspace.space = { ...space, role: 'viewer' };
  home.press('Try again');
  await home.settle();
  assert.equal(home.find('Search page titles').value, 'sheet');
  assert.match(home.text(), /8 matches/);
  assert.doesNotMatch(home.text(), /Unsent edit on this device|Unpublished fix|Sheet template/);
  assert.deepEqual(calls.splice(0), [pages, pages]);

  // Without edit priority the same page is eighth. Browse to it on Home
  // without switching to Library, which can have a different search.
  const row = page.title + ', updated ' + new Date(libraryPage.updated_at).toLocaleString();
  const refreshed = changes();
  home.press('Clear search');
  assert.match(home.text(), /6 of 8/);
  assert.equal(home.find(row), undefined);
  assert.ok(home.find('Open Library'));
  home.press('Show more pages');
  assert.equal(home.find('Show more pages'), undefined);
  const expanded = home.text();
  home.press(row);
  await home.settle();
  assert.match(home.text(), /Offline · Saved/);
  assert.equal(home.find('Resume edit'), undefined);
  assert.equal(home.find('Edit Markdown'), undefined);
  home.hardwareBack();
  assert.equal(home.text(), expanded);
  assert.equal(home.find('Search page titles').value, '');
  assert.ok(home.find(row));
  home.press('Show fewer pages');
  assert.match(home.text(), /2 of 8/);
  assert.equal(home.find(row), undefined);
  assert.deepEqual(calls, [pagePath]);
  assert.equal(changes(), refreshed);
  assert.deepEqual(urls, []);
});

test('self-host · Home resumes a private draft and keeps its retry through an offline lesson', { timeout: 5000 }, async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const session = { origin, userId };
  const calls = [];
  const copies = new Map([[pages, { pages: [libraryPage] }], [mine, { ...list, issues: [issue] }],
    [procedures, { tasks: [] }], [pagePath, { page: { ...page, lessons: [lesson] } }]]);
  let disconnected = false;
  async function request(_, path, body) {
    if (!disconnected) return copies.get(path);
    calls.push(body ? { path, body } : path);
    throw new TypeError('Offline');
  }
  const { offline, sql } = offlineClient({ request });
  for (const path of copies.keys()) await offline.cached(session, path);
  disconnected = true;
  const writing = offline.emptyWriting();
  const composer = { title: 'Next sheet', body: 'Unsent page', files: [] };
  offline.setComposerDraft(writing, space.id, composer);
  await offline.enqueue(session, space.id, 'Queued page', 'Do not send');
  const queue = await offline.drafts(session, space.id);
  for (const [account, id] of [[session, other.id], [{ ...session, userId: uuid(50) }, space.id]]) {
    await offline.keepPrivateDraft(account, id, uuid(51), {
      origin, user: account.userId, space: id, localId: uuid(51), title: 'Other draft', markdown: 'Other text',
    });
  }
  const workspace = { session, space, writing };
  const home = homeReader({ workspace, request, offline, calls, pages: true }, () => {});
  t.after(() => { home.unmount(); sql.close(); });
  await home.settle();
  assert.deepEqual(calls.splice(0), [pages, mine, procedures]);
  assert.ok(home.find('Private notes'));
  home.press('New private note');
  home.find('Note title').onChangeText('Ink recipe');
  home.render();
  home.find('Note content').onChangeText('Two parts blue');
  home.render();
  home.press('Back to private notes');
  await home.settle();
  home.press('Done');
  await home.settle();
  const [draft] = await offline.privateDrafts(session, space.id);
  assert.equal(draft.markdown, 'Two parts blue');
  const changes = () => sql.prepare('SELECT total_changes() AS n').get().n;
  const before = changes();
  const drafts = '1 private draft on this device';
  assert.ok(home.find(drafts));
  assert.doesNotMatch(home.text(), /Ink recipe|Two parts blue|Other draft/);
  home.find('Search page titles').onChangeText('sheet');
  home.render();
  home.press(page.title + ', updated ' + new Date(libraryPage.updated_at).toLocaleString());
  await home.settle();
  assert.match(home.text(), /Offline · Saved/);
  assert.ok(home.find('Procedures and lessons'));
  home.press('Done');
  assert.deepEqual(calls.splice(0), [pagePath]);

  t.mock.method(offline, 'privateDrafts', async () => { throw Error('Storage failure'); }, { times: 1 });
  home.press(drafts);
  home.foreground();
  await home.settle();
  assert.match(home.text(), /Couldn’t read drafts on this device/);
  home.press('Reload drafts');
  await home.settle();
  assert.doesNotMatch(home.text(), /Other draft|Other text/);
  home.press('Ink recipe, Unsent draft');
  assert.equal(home.find('Note content').value, draft.markdown);
  assert.equal(home.find('Note title').editable, true);
  t.mock.timers.tick(300);
  await home.settle();
  assert.deepEqual(calls, []);
  assert.equal(changes(), before);

  // Only an explicit save can start a request. An interrupted attempt is still the same draft.
  home.press('Save note');
  await home.settle();
  const [locked] = await offline.privateDrafts(session, space.id);
  assert.equal(locked.localId, draft.localId);
  assert.ok(locked.attempt);
  const command = { path: notes, body: {
    requestId: locked.attempt, title: draft.title, markdown: draft.markdown,
  } };
  assert.deepEqual(calls.splice(0), [command]);
  home.hardwareBack();
  await home.settle();
  home.press('Done');
  await home.settle();
  home.press(drafts);
  await home.settle();
  home.press('Ink recipe, Save unconfirmed');
  assert.equal(home.find('Note content').editable, false);
  const lockedChanges = changes();
  home.press('Saved lessons');
  home.foreground();
  await home.settle();
  assert.match(home.text(), /Proofing · Lesson 2 of 2/);
  assert.match(home.text(), /Offline copy · Saved/);
  home.press('Find in page');
  home.search('proof');
  assert.equal(home.highlighted(), 'proof');
  home.press('Saved page tasks');
  await home.settle();
  // The harness also sees the mounted lesson underneath the task sheet.
  const excerpts = () => home.text().match(/Load paper/g)?.length ?? 0;
  const beforeTask = excerpts();
  home.press('View saved checkbox 2, Inspect the proof');
  await home.settle();
  assert.match(home.text(), /Open when saved/);
  assert.equal(excerpts(), beforeTask + 1);
  assert.equal(home.find('Mark complete'), undefined);
  assert.equal(home.find('Open checkbox in browser'), undefined);
  home.press('Back to lesson');
  assert.equal(home.find('Find in page').value, 'proof');
  assert.equal(home.highlighted(), 'proof');
  home.press('Back to editor');
  assert.equal(home.find('Note content').editable, false);
  assert.equal(home.find('Note content').value, draft.markdown);
  assert.equal(home.find('Search page titles').value, 'sheet');
  assert.equal(changes(), lockedChanges);
  assert.deepEqual(calls, []);
  home.press('Retry save');
  await home.settle();
  assert.deepEqual(calls.splice(0), [command]);
  assert.deepEqual(await offline.privateDrafts(session, space.id), [locked]);
  assert.equal(writing.notes.get(space.id), composer);
  assert.deepEqual(await offline.drafts(session, space.id), queue);
  workspace.space = { ...space, role: 'viewer' };
  home.render();
  await home.settle();
  assert.equal(home.find('Retry save'), undefined);
  assert.equal(home.find(drafts), undefined);
  assert.ok(home.find('Private notes'));
  assert.equal(home.find('Search page titles').value, 'sheet');
  assert.ok(home.find(assigned));
  workspace.session = { ...session, connection: { workspace: space.id, device: uuid(55) } };
  home.render();
  await home.settle();
  assert.equal(home.find('Private notes'), undefined);
  assert.deepEqual(calls, [pages, mine, procedures]);
});

test('self-host · source → assigned lesson → exact Work check and return',
  { timeout: 5000 }, async t => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.parse('2026-12-04T12:00:00Z') });
    t.mock.method(require('node:crypto'), 'randomUUID', () => uuid(42));
    const calls = [];
    const reads = (...expected) => assert.deepEqual(calls.splice(0), expected);
    // Lesson 2 is the second appearance of the page. Checkbox 3 has the
    // same label as checkbox 1. The first issue has the same title too.
    const markdown = '- [ ] Check ink\n- [x] Load paper\nAt the second press\n- [ ] Check ink\nFile the proof.';
    const revision = createHash('md5').update(markdown).digest('hex');
    const tasks = parsePageTasks(markdown).filter(box => !box.checked).map(({ index, text }) => ({
      pageId: page.id, pageTitle: page.title, revision, index, text, checked: false, review: { draftId: uuid(30) },
    }));
    const shared = { ...page, markdown, revision, activeReleaseId: null,
      lessons: [{ ...lesson, index: 0, done: true }, lesson, { ...lesson, pathId: uuid(14), assigned: false }] };
    const otherIssue = { ...issue, id: uuid(15) };
    const current = { ...list, tasks, issues: [otherIssue, issue] };
    const ref = { kind: 'issue', id: issue.id, title: issue.title, version: issue.version, assigned: 'person',
      sourceKind: 'page', sourceId: page.id, assignee: 'Private name', url: 'https://elsewhere.example.test' };
    const refs = pagePath + '/backlinks?references=1';
    const links = { connections: { references: [{ ...ref, id: otherIssue.id, sourceId: uuid(16) }, ref], more: false } };
    const replies = new Map([
      ['/spaces', { spaces: [other, space] }], [pages, { pages: [libraryPage] }], [mine, current],
      [procedures, { tasks: [] }], [pagePath, { page: shared }], [refs, links],
    ]);
    const fetch = fixtureReads(replies, calls);
    const run = await restore(t, { origin, userId, token: 'fixture' }, {}, fetch, calls);
    const { home, workspace, sql, offline, urls } = run;
    reads('/spaces', pages, mine, procedures);
    const { session, writing } = workspace;
    const note = { title: 'Next printing', body: 'Unsent instructions', files: [] };
    offline.setComposerDraft(writing, space.id, note);
    await offline.rememberWriting(session, space.id, '', note);
    await offline.keepPrivateDraft(session, space.id, uuid(34), {
      origin, user: userId, space: space.id, localId: uuid(34), title: 'Private draft', markdown: 'Only on this phone',
    });
    await offline.queueEdit(session, space.id, page.id, 'Queued title', 'Unpublished edit', offline.editBase(shared));
    const queue = await offline.drafts(session, space.id);
    const privateNotes = await offline.privateDrafts(session, space.id);
    home.find('Search page titles').onChangeText('sheet');
    home.render();
    assert.equal(home.text().match(/Next · /g)?.length, 1);
    assert.match(home.text(), /Next · Required learning\n1 of 2 complete\nProofing/);
    home.press(page.title + ', updated ' + new Date(libraryPage.updated_at).toLocaleString());
    await home.settle();
    reads(pagePath);
    home.press('Find in page');
    home.search('ink');
    home.press('Next match');
    assert.equal(home.highlighted(), 'ink');
    const changes = () => sql.prepare('SELECT total_changes() AS n').get().n;
    const before = changes();
    const check = 'Review assigned lesson, First sheet', again = 'Check again', back = 'Back to lesson';
    const box = 'View shared checkbox 3, Check ink', assignedIssue = 'View linked issue, version 2, Order ink';
    const browser = 'Open checkbox in browser', openIssue = 'Open issue in browser';
    const copyTime = calendar.localTime(new Date().toISOString());
    const hidden = () => {
      assert.doesNotMatch(home.text(), /Private name|Private draft|Only on this phone|Unsent instructions|Queued title|Unpublished edit|elsewhere/);
      assert.deepEqual(urls, []);
    };
    const review = async label => {
      assert.ok(home.actions().includes(label));
      const button = home.find(label);
      home.press(label);
      button.onPress();
      assert.match(home.text(), /Checking your assignment and Work/);
      await home.settle();
      reads(mine, pagePath, refs);
      assert.match(home.text(), /Assigned to you · Lesson 2 of 2\nProofing\n1 of 2 lessons complete\nWork on this page/);
      assert.deepEqual(home.actions().filter(a => /^View (linked issue|shared checkbox)/.test(a)),
        [assignedIssue, 'View shared checkbox 1, Check ink', box]);
      assert.equal(home.find('Mark complete'), undefined);
      hidden();
    };
    await review(check);
    home.press(box);
    await home.settle();
    reads(mine, pagePath);
    assert.deepEqual(home.actions(), [back, browser]);
    assert.match(home.text(), /Shared page task · Checkbox 3[\s\S]+Pending edit · saved on this device/);
    assert.match(home.text(), /At the second press\nOpen task\nCheck ink\nFile the proof/);
    hidden();
    await home.press(browser);
    home.foreground();
    t.mock.timers.tick(60000);
    await home.settle();
    reads(mine, pagePath);
    run.handoff(web + '/page/' + page.id + '#task-2-' + revision);
    home.hardwareBack();
    assert.ok(home.actions().includes(box + ', Open when checked · ' + copyTime));
    assert.ok(home.actions().includes('View shared checkbox 1, Check ink'));
    home.press(assignedIssue);
    await home.settle();
    reads(mine, pagePath, refs);
    assert.deepEqual(home.actions(), [back, openIssue]);
    await home.press(openIssue);
    home.render();
    reads(mine, pagePath, refs);
    run.handoff(web + '/work/' + issue.id);
    home.press(back);
    const verified = assignedIssue + ', Assigned to you when checked · ' + calendar.localTime(new Date().toISOString());
    assert.ok(home.actions().includes(verified));
    assert.ok(home.actions().includes(box));

    // A matching title cannot substitute for a withdrawn page reference.
    home.press(verified);
    await home.settle();
    replies.set(refs, { connections: { references: [], more: false } });
    await home.press(openIssue);
    home.render();
    reads(mine, pagePath, refs, mine, pagePath, refs);
    assert.deepEqual(home.actions(), [back]);
    home.press(back);
    assert.equal(home.find(verified), undefined);
    hidden();
    replies.set(refs, links);
    replies.set(mine, 'offline');
    home.press(again);
    await home.settle();
    reads(mine);
    assert.match(home.text(), /Couldn’t reach SET/);
    assert.equal(home.find(box), undefined);
    for (const unavailable of [403, { ...current, pathsEnabled: false }, { ...current, paths: [course, course] },
      { ...current, paths: [{ ...course, nextIndex: 0 }] }, { ...current, paths: [], started: [course] }]) {
      replies.set(mine, unavailable);
      home.press(again);
      await home.settle();
      reads(mine);
      assert.equal(home.find(box), undefined);
    }
    replies.set(mine, current);
    for (const mismatch of [{ history_id: uuid(17) }, { revision: 'b'.repeat(32) }, { workingCopy: true },
      { superseded: true }, { space_id: other.id }, { lessons: [lesson, { ...lesson, done: true }] }]) {
      replies.set(pagePath, { page: { ...shared, ...mismatch } });
      home.press(again);
      await home.settle();
      reads(mine, pagePath);
      assert.equal(home.find(box), undefined);
    }
    replies.set(pagePath, { page: shared });
    await review(again);
    home.press(box);
    await home.settle();
    replies.set(mine, { ...current, tasks: [tasks[0]] });
    await home.press(browser);
    home.render();
    reads(mine, pagePath, mine);
    assert.deepEqual(home.actions(), [back]);
    home.press(back);
    replies.set(mine, current);
    await review(again);
    home.press(box);
    await home.settle();
    const pending = Promise.withResolvers();
    replies.set(mine, pending.promise);
    const late = home.press(browser);
    home.press(back);
    pending.resolve(current);
    await late;
    await home.settle();
    reads(mine, pagePath, mine);
    hidden();
    home.press('Hide review');
    // A cancelled lookup cannot repopulate a hidden review or start a page read.
    const cancelled = Promise.withResolvers();
    replies.set(mine, cancelled.promise);
    const stale = home.press(check);
    home.press('Cancel check');
    cancelled.resolve(current);
    await stale;
    await home.settle();
    reads(mine);
    assert.equal(home.find(box), undefined);
    replies.set(mine, { ...current, tasks: [], issues: [] });
    home.press(check);
    await home.settle();
    reads(mine, pagePath);
    assert.match(home.text(), /No assigned issues or open checkboxes found for this page/);
    assert.equal(home.find(box), undefined);
    home.press('Hide review');
    assert.equal(home.highlighted(), 'ink');
    assert.equal(home.find('Find in page').value, 'ink');
    assert.equal(home.find(verified), undefined);
    const oldAction = home.find(check);
    home.press('Done');
    await oldAction.onPress();
    reads();

    // A saved page can identify the selection, never verify it. Keep the
    // second Find match even when access ends after a successful issue check.
    replies.set(pagePath, 'offline');
    replies.set(mine, 'offline');
    home.press(page.title + ', updated ' + new Date(libraryPage.updated_at).toLocaleString());
    await home.settle();
    reads(pagePath);
    home.press('Find in page');
    home.search('ink');
    home.press('Next match');
    const sameMatch = () => {
      assert.equal(home.highlighted(), 'ink');
      assert.match(home.text(), /\n2 of 2\n/);
      assert.equal(home.find('Find in page').value, 'ink');
    };
    sameMatch();
    assert.match(home.text(), /Offline · Saved/);
    assert.equal(home.find('Open page in browser'), undefined);
    home.press(checkSaved);
    await home.settle();
    reads(mine);
    assert.match(home.text(), /Couldn’t reach SET/);
    assert.equal(home.find(assignedIssue), undefined);
    replies.set(mine, current);
    replies.set(pagePath, { page: { ...shared, history_id: uuid(19) } });
    home.press(again);
    await home.settle();
    reads(mine, pagePath);
    assert.equal(home.find(box), undefined);
    replies.set(pagePath, { page: shared });
    await review(again);
    home.press(assignedIssue);
    await home.settle();
    reads(mine, pagePath, refs);
    assert.match(home.text(), /Proofing · Lesson 2 of 2\nAssigned to you when checked/);
    home.press(back);
    home.press(verified);
    await home.settle();
    reads(mine, pagePath, refs);
    replies.set(mine, 401);
    await home.press(openIssue);
    home.render();
    reads(mine);
    assert.deepEqual(home.actions(), [back]);
    home.press(back);
    assert.match(home.text(), /Your session ended/);
    assert.doesNotMatch(home.text(), /Assigned to you when checked/);
    assert.equal(home.find(assignedIssue), undefined);
    sameMatch();
    home.press('Done');
    assert.equal(home.find('Search page titles').value, 'sheet');
    assert.equal(home.text().match(/Next · /g)?.length, 1);
    assert.match(home.text(), /Next · Required learning/);
    assert.equal(changes(), before);
    assert.deepEqual(await offline.drafts(session, space.id), queue);
    assert.deepEqual(await offline.privateDrafts(session, space.id), privateNotes);
    assert.deepEqual((await offline.restoreWriting(session, [space])).notes.get(space.id), note);
    hidden();
    reads();
  });

test('self-host · offline Work → check the selected item in place without refreshing Home or sending a draft',
  { timeout: 5000 }, async t => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.parse('2026-12-04T12:00:00Z') });
    t.mock.method(require('node:crypto'), 'randomUUID', () => uuid(42));
    const calls = [];
    const reads = (...expected) => assert.deepEqual(calls.splice(0), expected);
    // Two open boxes with the same label. Only the second is at the binding desk.
    const selected = 'View open page task, Review the proof, First sheet · Checkbox 2';
    const markdown = '- [ ] Review the proof\nAt the binding desk\n- [ ] Review the proof\nFile the copy.';
    function workFor(text) {
      const revision = createHash('md5').update(text).digest('hex');
      const boxes = parsePageTasks(text);
      const tasks = boxes.filter(row => !row.checked).map(({ index, text, checked }) => ({
        pageId: page.id, pageTitle: page.title, revision, index, text, checked,
        ...(index === 1 && { review: { draftId: uuid(20) } }),
      }));
      return { ...list, tasks, issues: [issue], completedToday: boxes.length - tasks.length };
    }
    const current = workFor(markdown);
    const revision = current.tasks[1].revision;
    const detail = pagePath + '?lesson=1';
    const shared = { ...page, markdown, revision, lessons: [{ ...lesson, textStep: true }] };
    const replies = new Map([
      ['/spaces', { spaces: [other, space] }], [pages, { pages: [libraryPage] }],
      [mine, current], [procedures, { tasks: [] }], [pagePath, { page: shared }], [detail, { page: shared }],
      [pagePath + '/backlinks?references=1', { connections: { references: [], more: false } }],
    ]);
    let connected = true;
    const fetch = fixtureReads(replies, calls, () => connected);
    // Stub the delegated reads at the transport boundary. The separate
    // saved-phone case below exercises the encrypted wire protocol.
    const phone = { async encrypted(session, path, method, body) {
      calls.push(session.connection.workspace === space.id && method === 'GET' && !body
        ? 'paired' + path : 'unexpected delegated request');
      if (!connected) throw new TypeError('Offline');
      return replies.get(path);
    } };
    const run = await restore(t, { origin, userId, token: 'fixture' }, phone, fetch, calls);
    const { home, workspace, offline, sql, urls } = run;
    reads('/spaces', pages, mine, procedures);
    const privateNote = { origin, user: userId, space: space.id, localId: uuid(14),
      title: 'Paper', markdown: 'Private stock list' };
    await offline.keepPrivateDraft(workspace.session, space.id, privateNote.localId, privateNote);
    const draft = { title: 'Next printing', body: 'Unsubmitted instructions', files: [] };
    offline.setComposerDraft(workspace.writing, space.id, draft);
    await offline.rememberWriting(workspace.session, space.id, '', draft);
    const edit = { text: 'Unsent revision', base: { revision, baseId: page.history_id, expectedReleaseId: null } };
    workspace.writing.edits.set(space.id + '/' + page.id, edit);
    await offline.rememberWriting(workspace.session, space.id, page.id, edit);
    home.find('Search page titles').onChangeText('sheet');
    home.render();
    const next = 'Next, Print room, ';
    const nextLesson = next + 'Required learning, Proofing, Open lesson 2 · First sheet';
    const nextTask = next + 'Shared page task, Review the proof, First sheet · Checkbox 2, ';
    const nextIssue = next + 'Assigned issue, Order ink, In progress · normal priority, ';
    const returned = () => {
      assert.equal(home.find('Search page titles').value, 'sheet');
      assert.match(home.text(), /Continue writing\nNext printing\nPage draft on this device only/);
      assert.doesNotMatch(home.text(), /Unsent revision|Unsubmitted instructions|At the binding desk/);
      assert.deepEqual(urls, []);
      reads();
    };
    assert.equal(home.text().match(/Next · /g)?.length, 1);
    assert.match(home.text(), /Next · Required learning[\s\S]*Continue writing[\s\S]*Work/);
    home.press(nextLesson);
    // Include the draft created after launch in both Home snapshots.
    home.foreground();
    await home.settle();
    reads(detail);
    assert.match(home.text(), /Shared page · Unsent edit on this device/);
    assert.ok(home.find('Mark complete'));
    replies.set(mine, 403);
    home.press('Check related work, First sheet');
    await home.settle();
    reads(mine);
    home.press('Hide review');
    assert.match(home.text(), /Couldn’t verify access/);
    assert.deepEqual(home.actions(), ['Close']);
    replies.set(mine, current);
    home.press('Close');
    returned();

    connected = false;
    run.refresh();
    home.render();
    await home.settle();
    reads(pages, mine, procedures);
    assert.ok(home.find('Open latest draft'));
    const before = home.text();
    assert.match(before, /Next · Required learning\nProofing\nSaved copy · .*\nPreview lesson 2/);
    assert.match(before, /Work\nSaved list · /);
    assert.equal(home.find(nextLesson), undefined);
    const changes = () => sql.prepare('SELECT total_changes() AS n').get().n;
    const initial = changes();
    const copyTime = calendar.localTime(new Date().toISOString());
    const preview = next + 'Required learning, Proofing, Saved copy · ' + copyTime + ', Preview lesson 2 · First sheet';
    const browser = 'Check lesson and open in browser';
    home.press(preview);
    await home.settle();
    reads(detail);
    assert.deepEqual(home.actions(), ['Close', checkSaved, browser]);
    home.press(checkSaved);
    await home.settle();
    reads(mine);
    assert.deepEqual(home.actions(), ['Close', 'Check again', 'Hide review']);
    connected = true;
    replies.set(mine, { ...current, paths: [{ ...course, done: 0 }] });
    home.press('Check again');
    await home.settle();
    reads(mine);
    assert.match(home.text(), /Couldn’t confirm the lesson/);
    replies.set(mine, current);
    home.press('Check again');
    await home.settle();
    reads(mine, pagePath, pagePath + '/backlinks?references=1');
    const second = 'View shared checkbox 2, Review the proof';
    assert.deepEqual(home.actions(), ['Close', 'View shared checkbox 1, Review the proof', second, 'Hide review']);
    home.press(second);
    await home.settle();
    reads(mine, pagePath);
    assert.deepEqual(home.actions(), ['Back to lesson', 'Open checkbox in browser']);
    assert.match(home.text(), /Shared page · Unsent edit on this device/);
    home.press('Back to lesson');
    assert.ok(home.find(second + ', Open when checked · ' + copyTime));
    assert.match(home.text(), /Preview only · Page saved/);
    assert.equal(home.find('Mark complete'), undefined);
    home.press('Hide review');
    assert.deepEqual(home.actions(), ['Close', checkSaved, browser]);
    assert.equal(changes(), initial);
    connected = false;
    await home.press(browser);
    home.render();
    reads(mine);
    assert.match(home.text(), /Couldn’t check this lesson/);
    connected = true;
    await home.press(browser);
    home.foreground();
    await home.settle();
    reads(mine, pagePath);
    run.handoff(web + '/page/' + page.id + '?path=' + course.id + '&step=1');
    assert.deepEqual(home.actions(), ['Close', checkSaved, browser]);
    // The same page can occur at two positions. Never follow a different one.
    replies.set(mine, { ...current, paths: [{ ...course, nextIndex: 0 }] });
    await home.press(browser);
    home.render();
    reads(mine);
    assert.match(home.text(), /Couldn’t confirm this is still your next lesson/);
    assert.deepEqual(home.actions(), ['Close']);
    home.press('Close');
    returned();
    const refreshLesson = next + 'Required learning, Proofing, Lesson 2 · First sheet, Next lesson unconfirmed, Refresh Home';
    assert.ok(home.find(refreshLesson));
    replies.set(mine, current);
    connected = false;
    home.press(refreshLesson);
    await home.settle();
    reads(pages, mine, procedures);
    assert.equal(home.text(), before);

    // The path matches but the saved revision no longer does.
    home.press(preview);
    await home.settle();
    reads(detail);
    connected = true;
    replies.set(pagePath, { page: { ...shared, history_id: uuid(40) } });
    await home.press(browser);
    home.render();
    reads(mine, pagePath);
    assert.deepEqual(home.actions(), ['Close']);
    home.press('Close');
    returned();
    replies.set(pagePath, { page: shared });
    connected = false;
    const back = 'Back to Home', openTask = 'Open checkbox in browser', openIssue = 'Open issue in browser';
    async function saved(label, check) {
      home.press(label);
      await home.settle();
      await home.settle();
      assert.match(home.text(), /Offline · Saved/);
      assert.deepEqual(home.actions(), label === selected ? [back, 'Show in saved lesson', check] : [back, check]);
      reads();
    }

    await saved(selected, 'Check page task');
    home.press('Show checkbox 2 in Proofing · Lesson 2 of 2');
    await home.settle();
    assert.equal(home.highlighted(), '- [ ] Review the proof');
    assert.doesNotMatch(home.text(), /Private stock list|Unsent revision|Unsubmitted instructions/);
    home.press('Back to task');
    await home.settle();
    assert.equal(changes(), initial);
    reads();
    home.press('Check page task');
    await home.settle();
    reads(mine);
    assert.match(home.text(), /Couldn’t reach SET. Reconnect/);
    assert.deepEqual(home.actions(), [back, 'Try again']);
    connected = true;
    home.foreground();
    t.mock.timers.tick(31000);
    await home.settle();
    reads();
    const retry = home.find('Try again');
    home.press('Try again');
    await retry.onPress();
    await home.settle();
    reads(mine, pagePath);
    assert.match(home.text(), /At the binding desk\nOpen task\nReview the proof\nFile the copy/);
    assert.match(home.text(), /confirmed this checkbox is open on the shared page/);
    assert.match(home.text(), /Shared page · Unsent edit on this device/);
    // A cached selection conveys no authority to open a private review.
    assert.deepEqual(home.actions(), [back, openTask]);
    assert.deepEqual(urls, []);
    await home.press(openTask);
    home.foreground();
    await home.settle();
    reads(mine, pagePath);
    run.handoff(web + '/page/' + page.id + '#task-1-' + revision);
    home.press(back);
    returned();
    const checkedAt = calendar.localTime(new Date().toISOString());
    const checked = nextTask + 'Open when checked · ' + checkedAt + ', Check page task';
    assert.ok(home.find(checked));
    assert.match(home.text(), /First sheet · Checkbox 1\nReview the proof\nFirst sheet · Checkbox 2\nOpen when checked/);
    assert.equal(home.text().match(/Next · /g)?.length, 1);
    // The last check can only reopen this exact row. It grants no browser access.
    const again = home.find(checked);
    workspace.session.userId = uuid(41);
    home.render();
    assert.equal(home.find(checked), undefined);
    again.onPress();
    home.render();
    assert.doesNotMatch(home.text(), /Open when checked|Check page task|Review the proof/);
    reads();
    workspace.session.userId = userId;
    home.render();
    home.press(checked);
    again.onPress();
    await home.settle();
    reads(mine, pagePath);
    assert.deepEqual(home.actions(), [back, openTask]);
    assert.deepEqual(urls, []);

    // The other box still matches by title and text. Never fall back to it.
    replies.set(mine, workFor(markdown.replace('desk\n- [ ]', 'desk\n- [x]')));
    await home.press(openTask);
    home.render();
    reads(mine);
    assert.match(home.text(), /item changed/);
    assert.doesNotMatch(home.text(), /At the binding desk/);
    assert.deepEqual(home.actions(), [back]);
    home.press(back);
    returned();
    const changed = 'Changed or no longer available, Refresh Home';
    assert.ok(home.find(nextTask + changed));
    assert.doesNotMatch(home.text(), /Open when checked/);
    await saved(assigned, 'Check issue');
    home.hardwareBack();
    assert.ok(home.find(nextTask + changed));

    replies.set(mine, current);
    await saved(assigned, 'Check issue');
    home.press('Check issue');
    await home.settle();
    reads(mine);
    assert.deepEqual(home.actions(), [back, openIssue]);
    home.press(back);
    returned();
    home.press(nextIssue + 'Assigned to you when checked · ' + checkedAt + ', Check issue');
    await home.settle();
    reads(mine);
    replies.set(mine, { ...current, issues: [{ ...issue, version: issue.version + 1 }] });
    await home.press(openIssue);
    home.render();
    reads(mine);
    assert.match(home.text(), /item changed/);
    assert.deepEqual(home.actions(), [back]);
    home.press(back);
    assert.ok(home.find(nextIssue + changed));

    replies.set(mine, current);
    replies.set(pagePath, 403);
    await saved(selected, 'Check page task');
    home.press('Check page task');
    await home.settle();
    reads(mine, pagePath);
    assert.match(home.text(), /Access denied/);
    assert.doesNotMatch(home.text(), /At the binding desk/);
    assert.deepEqual(home.actions(), [back, 'Try again']);
    home.press(back);
    returned();
    const denied = nextTask + 'Access denied, Check page task';
    assert.ok(home.find(denied));
    const slow = Promise.withResolvers();
    replies.set(mine, slow.promise);
    home.press(denied);
    assert.deepEqual(home.actions(), [back]);
    home.hardwareBack();
    slow.resolve(current);
    await home.settle();
    reads(mine);
    assert.ok(home.find(denied));
    assert.equal(changes(), initial);

    replies.set(mine, 401);
    await saved(assigned, 'Check issue');
    await home.press('Check issue');
    home.render();
    reads(mine);
    assert.match(home.text(), /session ended\. Copy unsent drafts/);
    assert.deepEqual(home.actions(), [back]);
    home.press(back);
    returned();
    assert.match(home.text(), /session ended\. Copy unsent drafts/);
    assert.doesNotMatch(home.text(), /Next · |Open when checked|Assigned to you when checked/);
    assert.deepEqual(await offline.privateDrafts(workspace.session, space.id), [privateNote]);
    assert.deepEqual(workspace.writing.notes.get(space.id), draft);
    assert.deepEqual(workspace.writing.edits.get(space.id + '/' + page.id), edit);
    assert.deepEqual((await offline.restoreWriting(workspace.session, [space])).notes.get(space.id), draft);
    assert.deepEqual(await offline.drafts(workspace.session, space.id), []);
    assert.equal(changes(), initial);

    // A fresh Work list with an older schedule is still useful. Keep the
    // private review link withheld and leave submitted edits in the queue.
    const noLearning = { ...current, paths: [{ ...course, done: 2, nextIndex: null, nextPageId: null }] };
    replies.set(mine, noLearning);
    replies.set(procedures, 'offline');
    replies.set(pagePath, { page: shared });
    await offline.queueEdit(workspace.session, space.id, page.id, 'Queued title', 'Queued text', edit.base);
    workspace.writing.edits.delete(space.id + '/' + page.id);
    const queue = await offline.drafts(workspace.session, space.id);
    run.refresh();
    home.render();
    await home.settle();
    reads(pages, mine, procedures);
    assert.ok(home.find(nextIssue + 'Check issue'));
    assert.doesNotMatch(home.text(), /Saved list|Access ended|Queued title|Queued text/);
    assert.match(home.text(), /1 edit waiting to sync[\s\S]*Learning\nOffline · copy saved/);
    const fresh = changes();
    home.press(selected);
    await home.settle();
    reads(pagePath);
    assert.match(home.text(), /Shared page · Edit waiting to sync/);
    assert.deepEqual(home.actions(), [back, openTask]);
    home.press(back);
    returned();
    assert.equal(changes(), fresh);

    // Without personal work the shared checkbox keeps its own scope.
    replies.set(mine, { ...noLearning, issues: [], tasks: [current.tasks[1]], pathsEnabled: false });
    run.refresh();
    home.render();
    await home.settle();
    reads(pages, mine);
    assert.ok(home.find(nextTask + 'Check page task'));
    assert.equal(home.find(nextLesson), undefined);
    replies.set(mine, { ...noLearning, issues: [], tasks: [] });
    replies.set(procedures, { tasks: [] });
    run.refresh();
    home.render();
    await home.settle();
    reads(pages, mine, procedures);
    assert.doesNotMatch(home.text(), /Next · |Queued title|Queued text/);
    assert.match(home.text(), /2 lessons completed/);
    assert.deepEqual(await offline.drafts(workspace.session, space.id), queue);
    returned();

    // Same workspace on a paired viewer's phone. Even if the feed includes
    // an issue and a private review, only the shared page task can lead.
    home.unmount();
    workspace.space = { ...space, role: 'viewer' };
    workspace.writing = offline.emptyWriting();
    workspace.session = { origin: 'connect://fixture', userId, token: 'fixture',
      connection: { workspace: space.id, device: uuid(43), local: 'http://studio.local', remote: '',
        relay: 'https://relay.example.test/v1/r/' + 'a'.repeat(64) } };
    replies.set(mine, { ...noLearning, tasks: [current.tasks[1]] });
    home.render();
    await home.settle();
    reads('paired' + pages, 'paired' + mine, 'paired' + procedures);
    assert.doesNotMatch(home.text(), /Order ink|Next printing|waiting to sync/);
    home.press(nextTask + 'Check page task');
    await home.settle();
    reads('paired' + pagePath);
    assert.deepEqual(home.actions(), [back]);
    assert.match(home.text(), /No direct HTTPS link/);
    home.press(back);
    replies.set(mine, current);
    run.refresh();
    home.render();
    await home.settle();
    reads('paired' + pages, 'paired' + mine, 'paired' + procedures);
    home.press(next + 'Required learning, Proofing, Preview lesson 2 · First sheet');
    await home.settle();
    reads('paired' + pagePath);
    assert.deepEqual(home.actions(), ['Close', 'Check related work, First sheet']);
    home.press('Close');
    connected = false;
    home.press(next + 'Required learning, Proofing, Preview lesson 2 · First sheet');
    await home.settle();
    reads('paired' + pagePath);
    assert.deepEqual(home.actions(), ['Close', checkSaved]);
    connected = true;
    home.foreground();
    await home.settle();
    reads();
    home.press(checkSaved);
    await home.settle();
    reads('paired' + mine, 'paired' + pagePath);
    assert.doesNotMatch(home.text(), /Order ink|Next printing|waiting to sync/);
    assert.deepEqual(home.actions(), ['Close', 'View shared checkbox 1, Review the proof',
      'View shared checkbox 2, Review the proof', 'Hide review']);
    home.press('View shared checkbox 2, Review the proof');
    await home.settle();
    reads('paired' + mine, 'paired' + pagePath);
    assert.deepEqual(home.actions(), ['Back to lesson']);
    assert.match(home.text(), /No direct HTTPS link/);
    home.press('Back to lesson');
    assert.ok(home.find('View shared checkbox 2, Review the proof, Open when checked · ' + checkedAt));
    assert.equal(home.find('Mark complete'), undefined);
    reads();
    assert.deepEqual(urls, []);
  });

test('self-host · SET Connect and saved phone → source, lesson and Work receipt → recovery and revocation',
  { timeout: 5000 }, async t => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.parse('2026-12-04T12:00:00Z') });
    // Deterministic test inputs for the in-memory peer and Expo stub only.
    // Use a different value for each key, nonce and request ID.
    let sequence = 100;
    const nextId = () => uuid(++sequence);
    const bytes = size => createHash('sha256').update(nextId()).digest().subarray(0, size);
    const server = nacl.box.keyPair.fromSecretKey(bytes(32));
    const key = Buffer.from(server.publicKey).toString('hex');
    const relay = 'https://relay.example.test/v1/r/' + 'a'.repeat(64);
    const routes = { local: '', remote: origin, relay };
    const dashboard = { server: { ...routes }, online: true };
    const saved = { origin: 'connect://' + key + '/' + space.id, userId, token: bytes(32).toString('hex'),
      connection: { key, ...routes, device: uuid(12), workspace: space.id } };
    const calls = [];
    let direct = false, phoneOffline = false, revoked = false;
    const replies = new Map([
      ['/spaces', { spaces: [space] }], [pages, { pages: [libraryPage] }], [mine, list],
      [procedures, { tasks: [] }], [pagePath, { page: { ...page, lessons: [lesson] } }],
    ]);
    async function rpc(url, options) {
      const via = url === relay ? 'relay' : url === origin + '/api/connect/rpc' ? 'direct' : 'unexpected';
      const index = calls.push('unexpected operation') - 1;
      const wire = JSON.parse(options.body);
      const peer = Buffer.from(wire.key, 'hex');
      const raw = nacl.box.open(Buffer.from(wire.box, 'base64'), Buffer.from(wire.nonce, 'hex'), peer, server.secretKey);
      const msg = JSON.parse(Buffer.from(raw).toString());
      const valid = options.method === 'POST' && options.credentials === 'omit' && options.redirect === 'error' &&
        !options.headers.Authorization && msg.method === 'GET' && !msg.body && replies.has(msg.path);
      if (valid) calls[index] = via + msg.path;
      if (phoneOffline || (via === 'direct' ? !direct : !dashboard.online)) throw new TypeError('Unavailable');
      const reply = { id: msg.id, status: revoked ? 401 : 200, data: revoked ? {} : replies.get(msg.path) };
      const nonce = bytes(24);
      const box = nacl.box(Buffer.from(JSON.stringify(reply)), nonce, peer, server.secretKey);
      return Response.json({ nonce: nonce.toString('hex'), box: Buffer.from(box).toString('base64') });
    }
    const phone = load('../connect.ts', {
      'react-native': { Platform: { OS: 'ios' } }, './servers': {},
      'expo-crypto': { getRandomBytes: bytes, randomUUID: nextId },
      tweetnacl: { __esModule: true, default: nacl }, 'base64-js': require('base64-js'),
    }, rpc);
    // The dashboard reports the connector. Only a reply establishes the phone's last route.
    assert.equal(pairingStatus(routes, dashboard).relay, 'Connector online');
    assert.equal(phone.linkLabel(saved), 'Saved device');
    const run = await restore(t, saved, phone, () => calls.push('unexpected direct API'), calls);
    const { home, library, workspace, offline, urls, store, sql } = run;
    const changes = () => sql.prepare('SELECT total_changes() AS n').get().n;
    const box = 'View shared checkbox 2, Inspect the proof';
    const checked = () => 'Open when checked · ' + calendar.localTime(new Date().toISOString());
    const deviceKey = 'set.phone.' + saved.connection.device;
    assert.ok(store.has(deviceKey));
    assert.deepEqual(calls.splice(0), ['direct/spaces', 'relay/spaces', 'relay' + pages, 'relay' + mine, 'relay' + procedures]);
    assert.equal(phone.linkLabel(workspace.session), 'SET Connect relay');
    assert.equal(library.find('Private notes'), undefined);
    assert.equal(home.find(assigned), undefined);
    assert.match(home.text(), /Preview lesson 2/);
    await run.lesson();
    assert.equal(home.find('Mark complete'), undefined);
    home.press('Check related work, First sheet');
    await home.settle();
    assert.deepEqual(home.actions(), ['Close', box, 'Hide review']);
    home.press(box);
    await home.settle();
    assert.deepEqual(home.actions(), ['Back to lesson', 'Open checkbox in browser']);
    assert.deepEqual(calls.splice(0), ['relay' + pagePath, 'relay' + mine, 'relay' + pagePath, 'relay' + mine, 'relay' + pagePath]);
    await home.press('Open checkbox in browser');
    home.render();
    assert.deepEqual(calls.splice(0), ['relay' + mine, 'relay' + pagePath]);
    run.handoff(web + '/page/' + page.id + '#task-1-' + page.revision);
    home.press('Back to lesson');
    assert.ok(home.actions().includes(box + ', ' + checked()));
    home.press('Close');
    home.press(checkbox);
    await home.settle();
    assert.match(home.text(), /Open task\nInspect the proof/);
    assert.deepEqual(urls, []);
    assert.deepEqual(calls.splice(0), ['relay' + pagePath]);
    direct = true;
    dashboard.online = false;
    const outage = pairingStatus(routes, dashboard);
    assert.equal(outage.relay, 'Connector offline');
    assert.equal(outage.showScanStep, true);
    assert.equal(pairingStatus({ ...routes, remote: '' }, dashboard).showScanStep, false);
    t.mock.timers.tick(31000);
    assert.equal(phone.linkLabel(workspace.session), 'SET Connect relay');
    await home.press('Open checkbox in browser');
    run.handoff(web + '/page/' + page.id + '#task-1-' + page.revision);
    assert.equal(phone.linkLabel(workspace.session), 'Direct HTTPS');
    home.foreground();
    await run.checkDevice();
    await home.settle();
    home.hardwareBack();
    assert.deepEqual(calls.splice(0), ['direct' + pagePath, 'direct/spaces']);

    const draft = { title: 'Next proof', body: 'Check the margins', files: [] };
    offline.setComposerDraft(workspace.writing, space.id, draft);
    await offline.rememberWriting(workspace.session, space.id, '', draft);
    const personal = { origin, userId, token: 'fixture' };
    const privateNote = { origin, user: userId, space: space.id, localId: uuid(14),
      title: 'Paper', markdown: 'Private stock list' };
    await offline.keepPrivateDraft(personal, space.id, privateNote.localId, privateNote);

    // Keep the same source open as direct access fails. Only the explicit
    // browser action rechecks the selected row through the recovered connector.
    home.find('Search page titles').onChangeText('sheet');
    home.render();
    const original = home.text();
    home.press(page.title + ', updated ' + new Date(libraryPage.updated_at).toLocaleString());
    await home.settle();
    assert.deepEqual(calls.splice(0), ['direct' + pagePath]);
    const opened = changes();
    home.press('Find in page');
    home.search('proof');
    home.press('Review assigned lesson, First sheet');
    await home.settle();
    assert.match(home.text(), /Assigned to you · Lesson 2 of 2\nProofing\n1 of 2 lessons complete/);
    assert.equal(home.find('Mark complete'), undefined);
    assert.deepEqual(calls.splice(0), ['direct' + mine, 'direct' + pagePath]);
    home.press(box);
    await home.settle();
    assert.deepEqual(home.actions(), ['Back to lesson', 'Open checkbox in browser']);
    assert.deepEqual(calls.splice(0), ['direct' + mine, 'direct' + pagePath]);
    direct = false;
    dashboard.online = true;
    t.mock.timers.tick(60000);
    await home.settle();
    assert.equal(pairingStatus(routes, dashboard).relay, 'Connector online');
    assert.equal(phone.linkLabel(workspace.session), 'Direct HTTPS');
    assert.deepEqual(calls, []);
    assert.deepEqual(urls, []);
    await home.press('Open checkbox in browser');
    assert.deepEqual(calls.splice(0), ['direct' + mine, 'relay' + mine, 'relay' + pagePath]);
    assert.equal(phone.linkLabel(workspace.session), 'SET Connect relay');
    run.handoff(web + '/page/' + page.id + '#task-1-' + page.revision);
    const receipt = box + ', ' + checked();
    home.foreground();
    await run.checkDevice();
    assert.deepEqual(calls.splice(0), ['relay/spaces']);
    t.mock.timers.tick(60000);
    await home.settle();
    home.press('Back to lesson');
    assert.ok(home.actions().includes(receipt));
    assert.doesNotMatch(home.text(), /Private stock list|Check the margins|Order ink/);
    home.press('Hide review');
    assert.equal(home.highlighted(), 'proof');
    home.press('Done');
    assert.equal(home.text(), original);
    assert.equal(home.find('Search page titles').value, 'sheet');
    assert.equal(changes(), opened);
    assert.deepEqual(calls, []);

    // The connector can be online while the phone has no network.
    phoneOffline = true;
    run.refresh();
    home.render();
    await home.settle();
    assert.deepEqual(calls.splice(0), ['direct' + pages, 'direct' + mine, 'relay' + pages, 'relay' + mine,
      'direct' + procedures, 'relay' + procedures]);
    assert.equal(pairingStatus(routes, dashboard).relay, 'Connector online');
    assert.equal(phone.linkLabel(workspace.session), 'SET Connect relay');
    assert.match(home.text(), /Next · Required learning[\s\S]*Continue writing\nNext proof/);
    const cached = changes();
    home.press(checkbox);
    await home.settle();
    assert.deepEqual(home.actions(), ['Back to Home', 'Check page task']);
    assert.equal(home.find(assigned), undefined);
    // Reconnect through Relay without refreshing the list or sending the draft.
    phoneOffline = false;
    home.foreground();
    await home.settle();
    assert.deepEqual(calls, []);
    assert.deepEqual(urls, []);
    await home.press('Check page task');
    home.render();
    assert.deepEqual(calls.splice(0), ['direct' + mine, 'relay' + mine, 'relay' + pagePath]);
    assert.equal(phone.linkLabel(workspace.session), 'SET Connect relay');
    assert.deepEqual(urls, []);
    direct = true;
    t.mock.timers.tick(31000);
    await home.press('Open checkbox in browser');
    run.handoff(web + '/page/' + page.id + '#task-1-' + page.revision);
    home.foreground();
    await home.settle();
    assert.equal(pairingStatus(routes, dashboard).relay, 'Connector online');
    assert.equal(phone.linkLabel(workspace.session), 'Direct HTTPS');
    assert.deepEqual(calls.splice(0), ['direct' + mine, 'direct' + pagePath]);
    home.press('Back to Home');
    const next = 'Next, Print room, Shared page task, Inspect the proof, First sheet · Checkbox 2, ' +
      checked() + ', Check page task';
    assert.ok(home.find(next));
    assert.equal(home.text().match(/Next · /g)?.length, 1);
    assert.ok(home.find('View saved page task, Inspect the proof, First sheet · Checkbox 2, ' + checked()));
    assert.match(home.text(), /Continue writing\nNext proof[\s\S]*Saved list · [\s\S]*1 of 2 lessons complete/);
    assert.equal(home.find('Search page titles').value, 'sheet');
    assert.equal(changes(), cached);
    assert.deepEqual(workspace.writing.notes.get(space.id), draft);
    assert.deepEqual((await offline.restoreWriting(workspace.session, [space])).notes.get(space.id), draft);
    assert.deepEqual(await offline.drafts(workspace.session, space.id), []);

    // A receipt cannot authorize a subsequent open, even with Relay online.
    home.press(next);
    await home.settle();
    assert.deepEqual(calls.splice(0), ['direct' + mine, 'direct' + pagePath]);
    assert.deepEqual(home.actions(), ['Back to Home', 'Open checkbox in browser']);
    revoked = true;
    await home.press('Open checkbox in browser');
    home.render();
    assert.deepEqual(calls.splice(0), ['direct' + mine]);
    assert.equal(pairingStatus(routes, dashboard).relay, 'Connector online');
    assert.match(home.text(), /Device access ended/);
    assert.deepEqual(home.actions(), ['Back to Home']);
    home.press('Back to Home');
    assert.doesNotMatch(home.text(), /Next · |Open when checked/);
    assert.match(home.text(), /Device access ended/);
    assert.deepEqual((await offline.restoreWriting(workspace.session, [space])).notes.get(space.id), draft);
    assert.equal(changes(), cached);
    // Read storage with a fresh session object after closure. A closed
    // session always returns empty writing, even if deletion failed.
    assert.match(await run.checkDevice(), /Device access ended/);
    assert.equal(offline.sessionOpen(workspace.session), false);
    assert.equal((await offline.restoreWriting({ ...saved }, [space])).notes.has(space.id), false);
    assert.deepEqual(await offline.privateDrafts(personal, space.id), [privateNote]);
    assert.equal(store.has('set.session.v1'), false);
    assert.equal(store.has(deviceKey), false);
    assert.deepEqual(JSON.parse(store.get('set.devices.v1')), []);
    assert.deepEqual(calls, ['direct/spaces']);
    assert.deepEqual(urls, []);
  });
