const test = require('node:test');
const assert = require('node:assert/strict');
const { load, offlineClient, calendar } = require('./harness.cjs');
const { readerScreen, homeReader } = require('./reader-screen.cjs');
const reading = load('../reading.ts', {});
const { pageList, matchesTitle, pageResults, readingBlocks, browserPage, fileMark, withFiles,
  webAddress, sharedTitle, appendShare, pageReading, findInPage } = reading;

test('incoming titles keep the first line or visible destination and leave query data in the body', () => {
  assert.equal(sharedTitle('  Friday press check\r\nSpare proofs go in the binder.'), 'Friday press check');
  assert.equal(sharedTitle('https://press.example.test/proofs/07/?copy=last#fold'), 'press.example.test/proofs/07');
  assert.equal(sharedTitle('https://press.example.test/'), 'press.example.test');
  assert.equal(sharedTitle('x'.repeat(79) + '📚 left'), 'x'.repeat(79) + '📚');
});

test('successive shares preserve the draft and give each address its own paragraph', () => {
  const first = 'https://press.example.test/leaf/4?size=2#paper';
  const second = 'https://press.example.test/leaf/5';
  const note = { title: 'Paper proofs', body: 'Front cover\nBack cover' };
  const both = appendShare(appendShare(note, first), second);
  assert.equal(both.title, note.title);
  assert.deepEqual(both.body.split('\n\n'), [note.body, first, second]);
  assert.deepEqual(appendShare({ title: '', body: '' }, first), {
    title: 'press.example.test/leaf/4', body: first,
  });
});

test('only a standalone web address opens from a saved paragraph', () => {
  const target = 'https://press.example.test/leaf/4?size=2#paper';
  assert.equal(webAddress(' ' + target + '\n').href, target);
  for (const other of ['file:///cache/proof', 'javascript:alert(1)', 'https://', 'https://user:pass@host.test/',
    'setknowledge://expo-sharing', 'https://host.test\\path', 'Go to ' + target, target + '\nOther text']) {
    assert.equal(webAddress(other), undefined);
  }
});

test('Library keeps recent non-templates in order and searches titles without changing the input', () => {
  const pages = [
    { title: 'Proof', updated_at: '2026-02-01' },
    { title: 'Template', updated_at: '2026-02-03', is_template: true },
    { title: '', updated_at: '2026-02-02' },
  ];
  const actual = pageList(pages);
  assert.deepEqual(actual, [pages[2], pages[0]]);
  assert.ok(matchesTitle(actual[0], ' untitled '));
  assert.ok(matchesTitle(actual[1], ' PROOF '));
  assert.equal(matchesTitle(actual[0], 'proof'), false);
});

test('Home searches beyond the six recent pages and counts all title matches before limiting rows', () => {
  const source = ['Pier map', '', 'Map A', 'Map B', 'Map C', 'Map D', 'Map E', 'Map F', 'Checklist', 'Map template']
    .map((title, i) => ({
      id: 'page-' + i, title, updated_at: new Date(i * 1000).toISOString(), is_template: i === 9,
    }));
  const pages = pageList(source);
  const recent = pageResults(pages, '   ', 6);
  assert.deepEqual(recent.rows, source.slice(3, 9).reverse());
  assert.equal(recent.count, 9);
  assert.equal(recent.searching, false);

  const found = pageResults(pages, '  PiER ', 6);
  assert.deepEqual(found, { rows: [source[0]], count: 1, searching: true });
  assert.equal(pageResults(pages, 'untitled', 6).rows[0].id, 'page-1');
  const preview = pageResults(pages, 'map', 6);
  assert.equal(preview.count, 7);
  assert.deepEqual(preview.rows, source.slice(2, 8).reverse());
  const library = pageResults(pages, 'map');
  assert.deepEqual(library.rows, [...preview.rows, source[0]]);
  assert.deepEqual(pageResults(pages, 'map', 12), library);
  assert.deepEqual(pageResults(pages, '', 6), recent);
});

test('Home distinguishes an empty Library from no matching titles and uses refreshed page data', () => {
  const page = { id: 'route', title: 'Trail', updated_at: '2026-04-02', is_template: false };
  const template = { ...page, id: 'guide', title: 'Map', is_template: true };
  assert.deepEqual(pageResults(pageList([template]), 'map', 6), { rows: [], count: 0, searching: false });
  assert.deepEqual(pageResults(pageList([template, page]), 'map', 6), { rows: [], count: 0, searching: true });
  const renamed = { ...page, title: 'Trail map' };
  assert.deepEqual(pageResults(pageList([renamed]), 'map', 6), { rows: [renamed], count: 1, searching: true });
});

test('common document blocks retain their text, emphasis and checked state', () => {
  const text = { type: 'text', text: 'Print it', marks: [{ type: 'bold' }] };
  const line = { type: 'paragraph', content: [text] };
  const blocks = [
    { type: 'heading', attrs: { level: 2 }, content: [text] },
    { type: 'taskList', content: [true, false].map(checked => ({
      type: 'taskItem', attrs: { checked }, content: [line],
    })) },
    { type: 'blockquote', content: [line] },
    { type: 'orderedList', attrs: { start: 3 }, content: [{ type: 'listItem', content: [line] }] },
  ];
  assert.equal(readingBlocks({ type: 'doc', content: blocks }), blocks);
});

test('the whole page falls back to its text for unsupported or incomplete content', () => {
  const text = { type: 'text', text: 'Ink' };
  const line = { type: 'paragraph', content: [text] };
  for (const block of [
    undefined, { type: 'image' }, { type: 'table' }, { type: 'taskList', content: [line] },
    { type: 'paragraph', content: [{ ...text, marks: [{ type: 'link' }] }] },
    { type: 'orderedList', content: [{ type: 'listItem', content: [{ type: 'unknown' }] }] },
  ]) assert.equal(readingBlocks({ type: 'doc', content: [line, block] }), undefined);
  assert.equal(readingBlocks(null), undefined);
});

test('page handoff uses a direct workspace address and never the relay or a token', () => {
  const session = { origin: 'https://set.example.test', token: 'private' };
  const result = 'https://set.example.test/app/space/studio/page/proof';
  assert.equal(browserPage(session, 'studio', 'proof'), result);
  assert.equal(browserPage(session, 'studio', '../other'), undefined);
  assert.equal(browserPage({ origin: 'demo://local' }, 'studio', 'proof'), undefined);
  const connection = { relay: 'https://relay.example.test/rpc' };
  assert.equal(browserPage({ ...session, connection }, 'studio', 'proof'), undefined);
  assert.equal(browserPage({ ...session, connection: { ...connection, local: session.origin } }, 'studio', 'proof'), result);
});

test('a named attachment stays in the saved Markdown without turning its label into a second link', () => {
  const id = 'de40f9f4-e200-4a93-93f8-20aa3433cdef';
  const file = { name: 'Proof [one].txt', id };
  const url = '/api/files/' + id;
  assert.equal(withFiles('Note', [file]), 'Note\n\n[Proof  one .txt](' + url + ')');
  assert.equal(withFiles('', []), '');
  const mark = href => ({ type: 'link', attrs: { href } });
  assert.ok(fileMark(mark(url)));
  for (const other of ['https://server.example.test' + url, url + '?other=1', '/api/files/../other']) {
    assert.equal(fileMark(mark(other)), false);
  }
});

const span = (text, ...marks) => ({ type: 'text', text, marks });
const paragraph = (...content) => ({ type: 'paragraph', content });
const heading = (level, ...content) => ({ type: 'heading', attrs: { level }, content });
const doc = (...content) => ({ type: 'doc', content });
const href = '/api/files/de40f9f4-e200-4a93-93f8-20aa3433cdef';
const file = span('Sheet.pdf', { type: 'link', attrs: { href } });
const url = 'https://press.example.test/check';
const content = doc(
  heading(1, span('Ink'), span(' check', { type: 'italic' })),
  { type: 'blockquote', content: [paragraph(span('İnk spot')), heading(3, span('Ink check'))] },
  { type: 'taskList', content: [
    { type: 'taskItem', attrs: { checked: true }, content: [paragraph(span('Clean'))] },
    { type: 'taskItem', attrs: { checked: false }, content: [
      heading(2, span('Rollers')), paragraph(span('Pr', { type: 'bold' }), span('oof. PROOF.')),
    ] },
  ] },
  paragraph(file), paragraph(span(url)),
);

test('outline and find use rendered positions across marks, duplicate headings, quotes, lists and files', () => {
  const page = pageReading(content, '# Other copy\nProof');
  assert.equal(page.blocks, content.content);
  assert.deepEqual(page.headings.map(h => [h.level, h.title, h.block, h.item, h.line]), [
    [1, 'Ink check', 0, undefined, undefined], [3, 'Ink check', 1, undefined, 1], [2, 'Rollers', 2, 1, 0],
  ]);
  const hits = term => findInPage(page, term).matches;
  assert.deepEqual(hits('  proof. ').map(m => [m.block, m.item, m.line, m.start, m.end]),
    [[2, 1, 1, 0, 6], [2, 1, 1, 7, 13]]);
  assert.equal(hits('ink CHECK').length, 2);
  assert.equal(hits('spot')[0].start, 4);
  assert.equal(hits('sheet.pdf')[0].block, 3);
  assert.equal(hits(url)[0].block, 4);
  for (const query of [' ', 'CleanRollers', 'Other copy', href, 'bold', '.*', '[']) assert.deepEqual(hits(query), []);
  for (const type of ['orderedList', 'bulletList']) {
    const list = pageReading(doc({ type, content: [{ type: 'listItem', content: [
      heading(6, span('  ')), paragraph(span('See '), file, span(' for details.')),
    ] }] }), '');
    assert.deepEqual(list.headings, []);
    assert.equal(list.passages[1].text, 'See Attachment · Sheet.pdf for details.');
  }
});

test('unsupported trees use the exact plain Markdown, skipping fenced code only for the outline', () => {
  const text = ['# Start', '  ##  Sheet  ## ', '###', '#no space', '    # indented', '####### seven',
    '````js', '# code', '```', '# still code', '````', '~~~', '# sample', '~~~', '###### End', url].join('\r\n');
  const fallback = pageReading(doc(heading(1, span('Hidden')), { type: 'table' }), text);
  assert.equal(fallback.blocks, undefined);
  assert.deepEqual(fallback.headings.map(h => [h.level, h.title, text.slice(h.start, h.end)]),
    [[1, 'Start', 'Start'], [2, 'Sheet', 'Sheet'], [6, 'End', 'End']]);
  assert.equal(fallback.passages[0].text, text);
  assert.equal(findInPage(fallback, '# code').matches[0].start, text.indexOf('# code'));
  assert.equal(findInPage(fallback, 'Hidden').matches.length, 0);
  assert.equal(findInPage(pageReading(null, ''), 'empty').matches.length, 0);
});

test('large notes bound outline, search work and results without truncating the source blocks', () => {
  const source = doc(...Array(10_001).fill(heading(2, span('Note'))));
  const page = pageReading(source, 'unused');
  assert.equal(page.blocks.length, 10_001);
  assert.equal(page.passages.length, 10_000);
  assert.equal(page.limited, true);
  assert.equal(page.headings.length, 100);
  assert.equal(page.moreHeadings, true);
  const rich = pageReading(doc(paragraph(...Array(20_001).fill(span('a')))), '');
  assert.equal(rich.passages[0].text.length, 20_000);
  assert.equal(rich.limited, true);
  const long = pageReading(null, 'x'.repeat(500_000) + 'tail');
  assert.equal(long.limited, true);
  assert.equal(findInPage(long, 'tail').matches.length, 0);
  assert.equal(findInPage(long, 'x'.repeat(reading.findQueryLimit + 1)).matches.length, 0);
  assert.equal(findInPage(long, 'x').matches.length, 500);
  assert.equal(findInPage(long, 'x').more, true);
  assert.equal(findInPage(pageReading(null, 'x'.repeat(500)), 'x').more, false);
});

// Exercise the real reader, body and cache. Like Home's fixture, keep hook
// values across explicit renders and supply inert controls and layout events.
async function reader(source, role = 'editor', local, queued = false, options = {}) {
  const { spaceId = 'desk', id = 'note', online = false } = options;
  const path = '/pages/' + id;
  const session = { origin: 'https://desk.example.test', userId: 'reader', ...options.session };
  const calls = [];
  const response = { page: { id, space_id: spaceId, title: 'Page title', history_id: 'base',
    revision: 'one', activeReleaseId: null, ...source } };
  async function request(s, url, body, method = body ? 'POST' : 'GET') {
    calls.push(url);
    assert.equal(method, 'GET');
    assert.equal(body, undefined);
    if (url === path + '/backlinks?references=1' && options.request) return options.request(s, url, body, method);
    assert.equal(url, path);
    if (response.error) throw response.error;
    return response;
  }
  const { sql, offline } = offlineClient({ request });
  if (!online) {
    await offline.cached(session, path);
    response.error = new TypeError('Offline');
  }
  if (queued) await offline.queueEdit(session, spaceId, id, 'Page title', 'Pending only', offline.editBase(response.page));
  calls.length = 0;
  const changes = () => sql.prepare('SELECT total_changes() AS n').get().n;
  const before = changes();
  const workspace = { session, space: { id: spaceId, name: 'Print studio', role }, writing: offline.emptyWriting() };
  if (local) workspace.writing.edits.set(spaceId + '/' + id, local);

  const view = readerScreen({ workspace, request, offline, calls, openURL: options.openURL }, (imports, unexpected) => {
    imports['./PageLearning'] = load('../PageLearning.tsx', imports, unexpected);
    const { PageReader } = load('../PageReader.tsx', imports, unexpected);
    return [PageReader, { id, title: 'Old title', close: unexpected, changed: unexpected }];
  });
  assert.match(view.text(), /Opening page/);
  assert.equal(view.find('Find in page'), undefined);
  await view.settle();
  return { ...view, response, workspace, calls, sql, offline,
    unchanged() { assert.deepEqual(calls, [path]); assert.equal(changes(), before); } };
}

test('PageReader jumps in the cached body, including repeated hits, without touching conflicting edits, links or files', async () => {
  const local = { text: 'Draft only', base: { revision: 'old', baseId: 'base', expectedReleaseId: null } };
  const view = await reader({ content, markdown: '# Other copy' }, 'editor', local);
  assert.match(view.text(), /Offline · Saved/);
  assert.match(view.text(), /Compare your unsaved edit/);
  assert.ok(view.find('Discard local edit'));
  assert.equal(view.find('Edit Markdown'), undefined);
  assert.ok(view.find('Open link, ' + url));
  assert.ok(view.find('Share file, Sheet.pdf'));
  view.press('Outline');
  view.press('Go to heading 2, level 3, Ink check');
  assert.equal(view.highlighted(), 'Ink check');
  view.layout([{ text: 'Ink check', y: 0 }]);
  assert.deepEqual(view.jumps.at(-1), { y: 273, animated: false });
  assert.deepEqual(view.focus, ['focus']);
  view.press('Find in page');
  for (const term of ['Page title', 'Draft only', 'Other copy', href]) {
    view.search(term);
    assert.equal(view.status().children, 'No matches');
    assert.ok(view.find('Next match').disabled);
    assert.equal(view.highlighted(), '');
  }
  view.search('proof');
  assert.equal(view.status().children, '1 of 2');
  assert.equal(view.highlighted(), 'Proof');
  view.layout([{ text: 'Proof. ', y: 0 }, { text: 'PROOF.', y: 25 }]);
  view.press('Previous match');
  assert.equal(view.status().children, '2 of 2');
  assert.equal(view.highlighted(), 'PROOF');
  assert.deepEqual(view.jumps.at(-1), { y: 298, animated: false });
  view.press('Next match');
  assert.equal(view.status().children, '1 of 2');
  assert.equal(view.jumps.at(-1).y, 273);
  view.search('sheet.pdf');
  assert.equal(view.highlighted(), 'Sheet.pdf');
  assert.ok(view.find('Share file, Sheet.pdf'));
  view.search('https');
  assert.equal(view.highlighted(), 'https');
  assert.ok(view.find('Open link, ' + url));
  view.press('Clear search');
  assert.equal(view.status(), undefined);
  assert.equal(view.highlighted(), '');
  view.press('Close find in page');
  assert.ok(view.find('Outline'));
  assert.deepEqual(view.workspace.writing.edits.get('desk/note'), local);
  view.unchanged();
});

test('PageReader jumps within a plain fallback and resets find across edit, failed refresh and retry', async () => {
  const markdown = '# Plain\r\nOne line\r\n## Later\r\nLast line.';
  const view = await reader({ markdown, content: doc({ type: 'table' }) });
  assert.match(view.text(), /# Plain/);
  view.press('Outline');
  view.press('Go to heading 2, level 2, Later');
  const lines = [{ text: '# Plain\n', y: 0 }, { text: 'One line', y: 27 },
    { text: '## Later\r\n', y: 54 }, { text: 'Last line.', y: 81 }];
  view.layout(lines);
  assert.equal(view.jumps.at(-1).y, 327);
  assert.deepEqual(view.focus, ['Later']);
  view.press('Find in page');
  view.search('Last');
  assert.equal(view.status().children, '1 of 1');
  assert.ok(view.find('Previous match').disabled);
  view.layout(lines);
  const before = view.jumps.length;
  view.find('Find in page').onSubmitEditing();
  view.render();
  assert.equal(view.jumps.length, before + 1);
  assert.equal(view.jumps.at(-1).y, 354);
  view.press('Edit Markdown');
  assert.equal(view.find('Find in page'), undefined);
  assert.equal(view.find('Edit Markdown').value, markdown);
  view.press('Cancel edit');
  assert.equal(view.highlighted(), '');
  assert.ok(view.find('Outline'));
  view.unchanged();

  view.press('Find in page');
  view.search('line');
  view.response.error = Object.assign(Error(), { status: 403 });
  await view.press('Refresh page');
  view.render();
  assert.match(view.text(), /no longer have access/);
  assert.equal(view.find('Find in page'), undefined);
  delete view.response.error;
  view.response.page = { ...view.response.page, markdown: 'Updated body' };
  await view.press('Try again');
  view.render();
  assert.ok(view.find('Find in page'));
  assert.equal(view.find('Outline'), undefined);
  view.press('Find in page');
  assert.equal(view.find('Find in page').value, '');
  view.search('updated');
  assert.equal(view.highlighted(), 'Updated');
});

test('PageReader keeps queued and resumable edits out of find and leaves empty pages empty', async () => {
  const page = { markdown: 'Saved text' };
  const pending = await reader(page, 'editor', undefined, true);
  assert.match(pending.text(), /Pending edit/);
  assert.equal(pending.find('Edit Markdown'), undefined);
  pending.press('Find in page');
  pending.search('Pending only');
  assert.equal(pending.status().children, 'No matches');
  pending.unchanged();

  const edit = { text: 'Unfinished text', base: { revision: 'one', baseId: 'base', expectedReleaseId: null } };
  const resumed = await reader(page, 'owner', edit);
  resumed.press('Find in page');
  resumed.search('text');
  assert.equal(resumed.status().children, '1 of 1');
  resumed.press('Resume edit');
  assert.equal(resumed.find('Edit Markdown').value, edit.text);
  assert.equal(resumed.find('Find in page'), undefined);
  resumed.unchanged();

  const empty = await reader({ markdown: '' });
  assert.match(empty.text(), /This page is empty/);
  assert.equal(empty.find('Find in page'), undefined);
  empty.unchanged();
});

test('PageReader keeps viewer controls read-only and reports partial results', async () => {
  const view = await reader({ markdown: 'a'.repeat(500_001) }, 'viewer');
  assert.equal(view.find('Edit Markdown'), undefined);
  assert.equal(view.find('Outline'), undefined);
  assert.match(view.text(), /only the first part/);
  view.press('Find in page');
  view.search('a');
  assert.equal(view.status().children, '1 of 500+');
  assert.ok(view.find('Next match'));
  view.unchanged();
});

// One shared source, its cited memory revision, and two distinct occurrences
// in a live path. A release is neither an assignment nor an edition ID.
const spaceId = '10000000-0000-4000-8000-000000000001';
const id = '20000000-0000-4000-8000-000000000002';
const path = '/pages/' + id;
const references = path + '/backlinks?references=1';
const root = '/app/space/' + spaceId;
const origin = 'https://desk.example.test';
const { workspaceLink } = load('../../web/src/lib/workspaceLink.ts', {});
const approval = Object.freeze({
  title: 'Close the print room', number: 7, current: true, changed: false,
  releaseId: '30000000-0000-4000-8000-000000000003',
  editionId: '40000000-0000-4000-8000-000000000004',
  pathId: '50000000-0000-4000-8000-000000000005',
  observationId: '60000000-0000-4000-8000-000000000006', observationVersion: 3,
});
const approved = root + '/paths?path=' + approval.pathId + '&edition=' + approval.editionId;
const position = {
  pathId: '70000000-0000-4000-8000-000000000007', title: 'Print a proof',
  index: 1, total: 5, assigned: true, done: false,
};
const trail = {
  workingCopy: false, superseded: false, editionUrl: null, lessons: null,
  uses: { releases: [approval], more: false },
};
const page = { title: 'Ink storage', markdown: 'Seal the ink tins. Check the ink shelf.' };
const direct = { spaceId, id, online: true, session: { token: 'not-for-links' } };
const checkLinks = async view => {
  view.press('Procedures and lessons');
  await view.settle();
};

test('Home verifies only the selected active course and returns from its exact reader without refreshing or writing', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { pathId, editionId, number, title } = approval;
  const assignedAt = '2026-12-02T10:00:00.000Z', publishedAt = '2026-11-21T17:30:00.000Z';
  const due = '2027-01-15T12:00:00.000Z', completedAt = '2026-12-03T14:35:00.000Z';
  const lesson = { pageId: id, title: 'Check the drying rack', markdown: 'Frozen text',
    recall: { question: 'Which rack?', answer: 'Private answer' } };
  // The repeated page has a receipt at only one position. Counting two
  // receipts would incorrectly point to lesson 3.
  const lessons = [lesson, { ...lesson, pageId: position.pathId, title: 'Store the plates' }, lesson,
    { ...lesson, pageId: approval.observationId, title: 'Lock the door' }];
  const receipts = [{ index: 1, completedAt }, { index: 2, completedAt }];
  const assignment = { pathId, editionId, number, title, assignedAt, done: 2, total: 4,
    nextIndex: 0, nextPageTitle: lesson.title };
  const cycle = { pathId, editionId, number, title, due, rule: '90000000-0000-4000-8000-000000000009',
    cycle: 2, lessonsDone: 2, lessonCount: 4, quiz: '80000000-0000-4000-8000-000000000008', pass: 80, score: null, passed: false };
  const edition = { id: editionId, number, publishedAt, assignment: { assignedAt }, snapshot: { title, lessons }, receipts };
  const mine = '/spaces/' + spaceId + '/mytasks', tasks = '/spaces/' + spaceId + '/procedure-tasks';
  const exact = '/v1/spaces/' + spaceId + '/courses/' + pathId + '/editions/' + editionId;
  const calls = [], urls = [];
  const session = { origin, userId: 'reader', token: 'not-for-links' };
  let list = { paths: [], training: [cycle], editionAssignments: [assignment] };
  let response = { edition }, disconnected = false;
  async function request(actor, url, body, method = 'GET') {
    calls.push(actor === session && method === 'GET' && body === undefined ? url : 'unexpected write or session');
    if (disconnected) throw new TypeError('Offline');
    if (url === mine) return list;
    if (url === tasks) return { tasks: [] };
    if (url !== exact) assert.fail(url);
    if (response instanceof Error) throw response;
    return response;
  }
  const { offline, sql } = offlineClient({ request });
  const workspace = { session, space: { id: spaceId, name: 'Print studio', role: 'viewer' }, writing: offline.emptyWriting() };
  let rows, button;
  const view = homeReader({ workspace, request, offline, calls, openURL: async url => urls.push(url) },
    ({ data, renderItem }) => {
      rows = data;
      const row = rows.find(r => r.kind === 'work');
      button = row && renderItem({ item: row });
    });
  t.after(view.unmount);
  const reads = (...expected) => assert.deepEqual(calls.splice(0), expected);
  const changes = () => sql.prepare('SELECT total_changes() AS n').get().n;
  const back = 'Back to assignments', web = 'Open edition 7 in browser', retry = 'Try again';
  const hidden = () => {
    assert.doesNotMatch(view.text(), /Assignment verified|Course outline|Check the drying rack|Store the plates/);
    assert.equal(view.find(web), undefined);
    assert.equal(view.find('Open assignment in browser'), undefined);
  };
  async function selectCourse() {
    assert.equal(button.disabled, false);
    button.onPress();
    view.render();
    hidden();
    await view.settle();
  }
  await view.settle();
  reads(mine, tasks);
  assert.deepEqual(rows.map(r => r.item?.id ?? r.text), ['Required', cycle.rule]);
  assert.match(view.text(), /View course/);
  // A foreground refresh that started first must finish before selection.
  view.foreground();
  view.render();
  assert.equal(button.disabled, true);
  button.onPress();
  view.render();
  await view.settle();
  reads(mine, tasks);
  assert.equal(view.find(back), undefined);
  const original = structuredClone({ list, edition });
  const home = view.text(), before = changes();
  await selectCourse();
  reads(exact);
  assert.match(view.text(), /Print studio · Course overview\nClose the print room\nEdition 7 · Assignment verified/);
  assert.ok(view.text().includes(calendar.localTime(due)));
  assert.match(view.text(), /2 of 4 lessons acknowledged · Exam follows/);
  assert.match(view.text(), /Next · Lesson 1 of 4\nCheck the drying rack/);
  assert.match(view.text(), /Lesson 1 · Check the drying rack\nNext lesson\nLesson 2 · Store the plates\nAcknowledged .*\nLesson 3 · Check the drying rack\nAcknowledged .*\nLesson 4 · Lock the door/);
  assert.equal(view.text().split('Acknowledged ' + calendar.localTime(completedAt)).length, 3);
  assert.doesNotMatch(view.text(), /Frozen text|Private answer|not-for-links/);
  assert.deepEqual(view.actions(), [back, web]);
  assert.equal(view.find(web).link, true);
  assert.deepEqual(urls, []);
  const overview = view.text();
  await view.press(web);
  view.foreground();
  t.mock.timers.tick(60000);
  await view.settle();
  reads(exact);
  assert.deepEqual(urls, [origin + approved]);
  assert.equal(view.text(), overview);

  // The same count does not verify a different next position.
  response = { edition: { ...edition, receipts: [{ index: 0, completedAt }, receipts[1]] } };
  await view.press(web);
  view.render();
  hidden();
  assert.match(view.text(), /edition is unavailable/);
  response = { edition };
  view.press(retry);
  await view.settle();
  reads(exact, exact);

  // A managed reissue of the same edition has different progress.
  response = { edition: { ...edition, procedureState: 'current' }, currentAssignment: { releaseId: approval.releaseId, assignedAt } };
  await view.press(web);
  view.render();
  reads(exact);
  hidden();
  assert.match(view.text(), /assignment was replaced/);
  view.hardwareBack();
  assert.equal(view.text(), home);
  response = Object.assign(Error(), { status: 403 });
  await selectCourse();
  hidden();
  assert.match(view.text(), /verify access/);
  response = new TypeError('Offline');
  view.press(retry);
  await view.settle();
  hidden();
  assert.match(view.text(), /Reconnect/);
  reads(exact, exact);
  for (const mismatch of [{ id }, { number: 8 }, { assignment: null }, { assignment: { assignedAt: completedAt } },
    { receipts: [receipts[0], receipts[0]] }, { receipts: [receipts[0], { index: 4, completedAt }] },
    { snapshot: { title, lessons: lessons.slice(1) } }]) {
    response = { edition: { ...edition, ...mismatch } };
    view.press(retry);
    await view.settle();
    hidden();
    assert.match(view.text(), /edition is unavailable/);
    reads(exact);
  }
  response = { edition };
  view.press(retry);
  await view.settle();
  assert.equal(view.text(), overview);
  const late = view.press(web);
  view.press(back);
  await late;
  await view.settle();
  reads(exact, exact);
  assert.deepEqual(urls, [origin + approved]);
  assert.equal(view.text(), home);
  assert.equal(changes(), before);
  assert.deepEqual({ list, edition }, original);

  // The same assignment can appear without a training rule or without a
  // duplicate edition row. Only normal Home loads populate its cache.
  for (const data of [{ training: [cycle] }, { editionAssignments: [assignment] }]) {
    list = { paths: [], ...data };
    view.unmount();
    view.render();
    await view.settle();
    reads(mine, tasks);
    const baseline = changes();
    await selectCourse();
    assert.match(view.text(), /Edition 7 · Assignment verified/);
    assert.match(view.text(), /Next · Lesson 1 of 4/);
    session.userId = 'another';
    await view.press(web);
    view.render();
    hidden();
    session.userId = 'reader';
    session.connection = { workspace: spaceId, local: origin };
    view.press(retry);
    await view.settle();
    hidden();
    assert.deepEqual(view.actions(), [back]);
    view.press(back);
    delete session.connection;
    reads(exact);
    assert.equal(changes(), baseline);
  }
  const baseline = changes();
  disconnected = true;
  view.unmount();
  view.render();
  await view.settle();
  reads(mine, tasks);
  await selectCourse();
  assert.match(view.text(), /Offline · copy saved/);
  assert.deepEqual(view.actions(), [back]);
  hidden();
  view.press(back);
  await view.settle();
  reads();
  assert.deepEqual(urls, [origin + approved]);
  assert.equal(changes(), baseline);
});

test('Home reads the assigned source position and returns without writes, even after reissue or offline', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.parse('2026-12-04T12:00:00Z') });
  const { releaseId, editionId, pathId, title, number } = approval;
  const assignedAt = '2026-12-03T10:00:00.000Z';
  const task = { releaseId, editionId, pathId, title, assignedAt, active: true, checks: [], lessonsDone: 1, lessonCount: 2 };
  const lessons = [
    { pageId: '80000000-0000-4000-8000-000000000008', title: 'Dry the proofs', markdown: 'Use the rack.' },
    { pageId: '90000000-0000-4000-8000-000000000009', title: 'Store the plates', markdown: 'Label each sleeve.' },
  ];
  const markdown = lessons.map((l, i) => '## ' + (i + 1) + '. ' + l.title + '\n\n' + l.markdown).join('\n\n');
  const procedure = { releaseId, editionId, title, markdown, pageId: lessons[0].pageId, url: approved, lessons };
  const edition = { id: editionId, number, publishedAt: assignedAt, digest: 'a'.repeat(64), procedureState: 'current',
    snapshot: { title, description: '', lessons }, assignment: null, receipts: [{ index: 0, completedAt: assignedAt }] };
  const tasks = '/spaces/' + spaceId + '/procedure-tasks';
  const course = '/v1/spaces/' + spaceId + '/courses/' + pathId;
  const reads = [course + '/editions/' + editionId, course + '/procedure'];
  const calls = [], urls = [];
  const expectReads = expected => assert.deepEqual(calls.splice(0), expected);
  const session = { origin, userId: 'reader', token: 'not-for-links' };
  let disconnected = false, denied = false, current = procedure;
  async function request(actor, url, body, method = 'GET') {
    calls.push(method === 'GET' && body === undefined && actor === session ? url : 'unexpected write or session');
    if (disconnected) throw new TypeError('Offline');
    if (url === '/spaces/' + spaceId + '/mytasks') return { pathsEnabled: true, paths: [] };
    if (url === tasks) return { tasks: [task], serverTime: assignedAt };
    if (url === tasks + '/' + releaseId) return { task: { ...task, markdown, lessons } };
    if (url === reads[0]) return { edition, currentAssignment: { releaseId: current.releaseId, assignedAt } };
    if (url === reads[1]) {
      if (denied) throw Object.assign(Error(), { status: 403 });
      return { procedure: current };
    }
    assert.fail(url);
  }
  const { offline, sql } = offlineClient({ request });
  const workspace = { session, space: { id: spaceId, name: 'Print studio', role: 'viewer' }, writing: offline.emptyWriting() };
  let select;
  const view = homeReader({ workspace, request, offline, calls, openURL: async url => urls.push(url) }, ({ data, renderItem }) => {
    const row = data.find(row => row.kind === 'work');
    select = row && renderItem({ item: row }).onPress;
  });
  t.after(view.unmount);
  async function openAssignment() {
    await view.settle();
    select();
    view.foreground(); // before the first render of the assignment
    view.render();
    await view.settle();
    assert.match(view.text(), /Lesson 2 of 2\nStore the plates\nLabel each sleeve/);
  }
  await openAssignment();
  const home = ['/spaces/' + spaceId + '/mytasks', tasks, tasks + '/' + releaseId];
  expectReads(home);
  const changes = () => sql.prepare('SELECT total_changes() AS n').get().n;
  const before = changes(), original = view.text();
  const read = 'Read approved source', web = 'Open edition 7 in browser';
  const unchanged = () => {
    assert.equal(view.text(), original);
    assert.ok(view.find('I have read this lesson'));
    assert.equal(changes(), before);
  };
  view.press(read);
  assert.match(view.text(), /Checking the current release/);
  await view.settle();
  t.mock.timers.tick(60000);
  await view.settle();
  assert.match(view.text(), /Print studio · Approved source\nStore the plates\nCurrent release · Edition 7/);
  assert.match(view.text(), /Close the print room\nLesson 2 of 2\nLabel each sleeve\./);
  assert.doesNotMatch(view.text(), /Dry the proofs|Use the rack|Memory v/);
  expectReads(reads);
  const late = view.press(web);
  view.press('Back to assignment');
  await late;
  expectReads(reads);
  assert.deepEqual(urls, []);
  unchanged();

  denied = true;
  view.press(read);
  await view.settle();
  assert.match(view.text(), /verify access/);
  assert.equal(view.find(web), undefined);
  denied = false;
  // Matching wording from a different page cannot authorize a handoff.
  current = { ...procedure, lessons: [lessons[0], { ...lessons[1], pageId: lessons[0].pageId }] };
  view.press('Try again');
  await view.settle();
  assert.match(view.text(), /verify this source/);
  assert.equal(view.find(web), undefined);
  expectReads([...reads, ...reads]);
  current = procedure;
  view.press('Try again');
  await view.settle();
  await view.press(web);
  view.foreground();
  await view.settle();
  expectReads([...reads, ...reads]);
  assert.deepEqual(urls, [origin + approved]);
  unchanged();

  view.press(read);
  await view.settle();
  current = { ...procedure, releaseId: 'a0000000-0000-4000-8000-00000000000a' }; // Same edition, new release.
  await view.press(web);
  view.render();
  assert.match(view.text(), /release was replaced/);
  assert.equal(view.find(web), undefined);
  assert.deepEqual(urls, [origin + approved]);
  view.hardwareBack();
  unchanged();
  expectReads([...reads, ...reads]);

  disconnected = true;
  view.press('Close');
  await view.settle();
  expectReads([]);
  await openAssignment();
  assert.match(view.text(), /Offline · copy saved .*Reopen the assignment online to check the approved source/);
  assert.doesNotMatch(view.text(), /Current release/);
  assert.equal(view.find(read), undefined);
  assert.equal(view.find('I have read this lesson'), undefined);
  expectReads([tasks + '/' + releaseId]);
  assert.equal(changes(), before);
});

test('Home still checks progress after an explicit completion, including a stale attempt', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.parse('2026-12-04T12:00:00Z') });
  const mine = '/spaces/' + spaceId + '/mytasks', tasks = '/spaces/' + spaceId + '/procedure-tasks';
  const detail = path + '?lesson=1', progress = '/paths/' + position.pathId + '/progress';
  const histories = ['80000000-0000-4000-8000-000000000008', '90000000-0000-4000-8000-000000000009'];
  const session = { origin, userId: 'reader', token: 'fixture' };
  const calls = [];
  let done = false, stale = true, button;
  async function request(actor, url, body, method = body ? 'POST' : 'GET') {
    calls.push(actor === session && method === 'GET' && !body ? url : { url, method, body });
    if (url === mine) return { paths: [{ id: position.pathId, title: position.title, total: 2, done: done ? 2 : 1,
      nextIndex: done ? null : 1, nextPageId: done ? null : id, nextPageTitle: done ? null : page.title, due_date: null }] };
    if (url === tasks) return { tasks: [] };
    if (url === detail) return { page: { ...page, id, space_id: spaceId, history_id: histories[stale ? 0 : 1],
      lessons: [{ ...position, total: 2, textStep: true }] } };
    if (url !== progress) assert.fail(url);
    if (stale) throw Object.assign(Error(), { status: 409 });
    done = true;
    return { ok: true };
  }
  const { offline, sql } = offlineClient({ request });
  const workspace = { session, space: { id: spaceId, name: 'Print studio', role: 'viewer' }, writing: offline.emptyWriting() };
  const home = homeReader({ workspace, request, offline, calls }, ({ data, renderItem }) => {
    for (const item of data) if (item.kind === 'work') button = renderItem({ item });
  });
  t.after(() => { home.unmount(); sql.close(); });
  await home.settle();
  for (const history of histories) {
    assert.deepEqual(calls.splice(0), [mine, tasks]);
    button.onPress();
    home.render();
    await home.settle();
    assert.deepEqual(calls.splice(0), [detail]);
    await home.press('Mark complete');
    home.render();
    if (stale) {
      assert.match(home.text(), /lesson changed/);
      assert.equal(home.find('Mark complete'), undefined);
      stale = false;
      home.press('Close');
    }
    await home.settle();
    assert.deepEqual(calls.shift(), { url: progress, method: 'POST',
      body: { pageId: id, itemIndex: 1, expectedHistoryId: history, done: true } });
  }
  assert.deepEqual(calls, [mine, tasks]);
  assert.equal(done, true);
});

test('Home history verifies the assigned edition, keeps old receipts separate and returns without writes', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.parse('2026-12-04T12:00:00Z') });
  const uuid = n => '80000000-0000-4000-8000-' + String(n).padStart(12, '0');
  const assignedAt = '2026-12-02T10:00:00.000Z', acknowledgedAt = '2026-12-03T11:15:00.000Z';
  const publishedAt = '2026-11-01T08:30:00.000Z', completedAt = '2026-11-05T12:00:00.000Z';
  const { releaseId, pathId, editionId, title } = approval;
  const previous = { releaseId, pathId, editionId, title, assignedAt, acknowledgedAt, active: false,
    lessonsDone: 2, lessonCount: 2, checks: [{ state: 'done', stage: 'immediate', correct: 1, total: 2, submittedAt: acknowledgedAt }] };
  const required = { ...previous, releaseId: uuid(1), editionId: uuid(2), title: 'Closing checklist', active: true,
    lessonsDone: 0, acknowledgedAt: undefined, checks: [] };
  const sameTitle = { ...required, title, pathId: uuid(3), releaseId: uuid(4), editionId: uuid(5) };
  const finished = { ...previous, title: 'Store ink', active: true, pathId: uuid(6), releaseId: uuid(7), editionId: uuid(8) };
  const course = { title: 'Make a proof', pathId: uuid(9), editionId: uuid(10), number: 4, assignedAt, total: 2, done: 2 };
  const live = { id: uuid(11), title: 'Set up the press', total: 1, done: 1, due_date: null };
  const tasks = '/spaces/' + spaceId + '/procedure-tasks', mine = '/spaces/' + spaceId + '/mytasks';
  const editionPath = r => '/v1/spaces/' + spaceId + '/courses/' + r.pathId + '/editions/' + r.editionId;
  const lessons = ['Turn off the press', 'Lock the door'].map(title => ({ title, pageId: id, markdown: 'Frozen text' }));
  const receipts = [{ index: 0, completedAt }, { index: 1, completedAt: acknowledgedAt }];
  const snapshot = { title, lessons };
  const historical = { id: editionId, number: 7, procedureState: 'superseded', publishedAt, snapshot,
    assignment: { assignedAt: publishedAt }, receipts };
  const ordinary = { id: course.editionId, number: course.number, publishedAt, snapshot: { ...snapshot, title: course.title },
    assignment: { assignedAt }, receipts };
  const calls = [], urls = [], jumps = [];
  const session = { origin, userId: 'reader', token: 'not-for-links' };
  let old = historical, frozen = ordinary, denied = false, disconnected = false;
  async function request(actor, url, body, method = 'GET') {
    calls.push(actor === session && method === 'GET' && body === undefined ? url : 'unexpected write or session');
    if (disconnected) throw new TypeError('Offline');
    if (url === mine) return { paths: [live], editionAssignments: [course] };
    if (url === tasks) return { tasks: [sameTitle, required, finished, previous] };
    if (url === tasks + '/' + releaseId) return { task: previous };
    if (url === tasks + '/' + finished.releaseId) return { task: finished };
    if (url === editionPath(previous)) {
      if (denied) throw Object.assign(Error(), { status: 403 });
      return { edition: old };
    }
    if (url === editionPath(finished)) return {
      edition: { ...historical, id: finished.editionId, procedureState: 'current', number: 3 },
      currentAssignment: { releaseId: finished.releaseId, assignedAt },
    };
    if (url === editionPath(course)) return { edition: frozen };
    assert.fail(url);
  }
  const { offline, sql } = offlineClient({ request });
  const workspace = { session, space: { id: spaceId, name: 'Print studio', role: 'viewer' }, writing: offline.emptyWriting() };
  let rows, labels, layout;
  const view = homeReader({ workspace, request, offline, calls, openURL: async url => urls.push(url) },
    ({ data, ref, renderItem, accessibilityElementsHidden, onScrollToIndexFailed }) => {
      ref.current = {
        scrollToIndex({ index }) {
          if (!layout) {
            onScrollToIndexFailed({ index, averageItemLength: 86 });
            layout = renderItem({ item: data[index], index }).onLayout;
          } else jumps.push(data[index].item.url);
        },
        scrollToOffset() {},
      };
      rows = data;
      if (!accessibilityElementsHidden) labels = data.map((item, index) => renderItem({ item, index })?.accessibilityLabel);
    });
  t.after(view.unmount);
  const reads = (...expected) => assert.deepEqual(calls.splice(0), expected);
  const changes = () => sql.prepare('SELECT total_changes() AS n').get().n;
  const back = 'Back to assignments', next = 'Show current assignment', retry = 'Try again';
  const review = number => 'Review edition ' + number + ' in browser';
  const historyReads = [tasks + '/' + releaseId, editionPath(previous)];
  await view.settle();
  reads(mine, tasks);
  const before = changes(), home = view.text();
  assert.match(home, /Required[\s\S]*Completed[\s\S]*Previous assignments/);
  assert.match(home, /3 of 5 assignments complete/);
  assert.match(home, /Edition 4 · 2 lessons acknowledged/);
  assert.match(home, /First decisions · 1 of 2 correct/);
  assert.deepEqual(rows.filter(r => r.kind === 'record').map(r => [r.source, r.pathId, r.editionId, r.releaseId]), [
    ['procedure', finished.pathId, finished.editionId, finished.releaseId], ['path', live.id, undefined, undefined],
    ['edition', course.pathId, course.editionId, undefined], ['procedure', pathId, editionId, releaseId],
  ]);
  const open = title => view.press(labels.find(label => label?.startsWith('View record, ') && label.includes(title)));
  open(live.title);
  assert.match(view.text(), /Live pages can change/);
  assert.deepEqual(view.actions(), [back]);
  view.hardwareBack();
  reads();

  open(previous.title);
  assert.match(view.text(), /Checking edition access/);
  assert.equal(view.find(review(7)), undefined);
  await view.settle();
  reads(...historyReads);
  assert.match(view.text(), /Previous release[\s\S]*Historical edition 7 · Read only/);
  assert.ok(view.text().includes('Acknowledged ' + calendar.localTime(acknowledgedAt)));
  assert.ok(view.text().includes('Edition receipt · ' + calendar.localTime(completedAt)));
  assert.match(view.text(), /Lesson 1 · Turn off the press[\s\S]*Lesson 2 · Lock the door/);
  assert.doesNotMatch(view.text(), /Frozen text|not-for-links/);
  assert.ok(view.text().includes('Required now · ' + required.title));
  assert.deepEqual(view.actions(), [back, next, review(7)]);
  assert.equal(view.find(review(7)).link, true);
  assert.deepEqual(urls, []);
  // Workspace access alone doesn't establish a historical assignment.
  old = { ...historical, assignment: null };
  await view.press(review(7));
  view.render();
  assert.deepEqual(view.actions(), [back, next, retry]);
  assert.doesNotMatch(view.text(), /Turn off the press|Edition receipt/);
  reads(...historyReads);
  for (const mismatch of [{ id: required.editionId }, { procedureState: 'current' }]) {
    old = { ...historical, ...mismatch };
    view.press(retry);
    await view.settle();
    assert.equal(view.find(review(7)), undefined);
    reads(...historyReads);
  }
  old = historical;
  denied = true;
  view.press(retry);
  await view.settle();
  assert.match(view.text(), /verify access/);
  assert.equal(view.find(review(7)), undefined);
  view.press(next);
  layout();
  reads(...historyReads);
  assert.deepEqual(jumps, [root + '/tasks?release=' + required.releaseId]);
  assert.equal(view.text(), home);
  assert.deepEqual(urls, []);
  denied = false;
  open(previous.title);
  await view.settle();
  await view.press(review(7));
  view.foreground();
  t.mock.timers.tick(60000);
  await view.settle();
  reads(...historyReads, ...historyReads);
  assert.deepEqual(urls, [origin + approved]);
  assert.equal(workspaceLink(approved), approved);
  assert.deepEqual(view.actions(), [back, next, review(7)]);
  view.press(back);
  assert.equal(view.text(), home);

  open(finished.title);
  await view.settle();
  assert.deepEqual(view.actions(), [back, review(3)]);
  const late = view.press(review(3));
  view.press(back);
  await late;
  const finishedReads = [tasks + '/' + finished.releaseId, editionPath(finished)];
  reads(...finishedReads, ...finishedReads);
  assert.deepEqual(urls, [origin + approved]);
  // An incomplete ordinary edition would offer an acknowledgement in the browser.
  frozen = { ...ordinary, receipts: [receipts[0], receipts[0]] };
  open(course.title);
  await view.settle();
  assert.deepEqual(view.actions(), [back, retry]);
  frozen = ordinary;
  view.press(retry);
  await view.settle();
  assert.deepEqual(view.actions(), [back, review(4)]);
  await view.press(review(4));
  view.render();
  reads(editionPath(course), editionPath(course), editionPath(course));
  assert.deepEqual(urls, [origin + approved, origin + root + '/paths?path=' + course.pathId + '&edition=' + course.editionId]);
  view.hardwareBack();
  assert.equal(view.text(), home);

  // A record opened under one account can't be handed off by another.
  open(course.title);
  await view.settle();
  reads(editionPath(course));
  session.userId = 'other';
  await view.press(review(4));
  view.render();
  assert.deepEqual(view.actions(), [back, retry]);
  assert.equal(urls.length, 2);
  reads();
  session.userId = 'reader';
  session.connection = { workspace: spaceId, local: origin };
  view.press(retry);
  await view.settle();
  assert.deepEqual(view.actions(), [back]);
  reads();
  delete session.connection;
  disconnected = true;
  view.unmount();
  view.render();
  await view.settle();
  reads(mine, tasks);
  open(previous.title);
  await view.settle();
  assert.match(view.text(), /Offline · copy saved/);
  assert.match(view.text(), /First decisions · 1 of 2 correct/);
  assert.deepEqual(view.actions(), [back]);
  view.press(back);
  open(course.title);
  await view.settle();
  assert.deepEqual(view.actions(), [back]);
  reads();
  assert.equal(changes(), before);
});

test('an explicit citation opens the exact edition and returns to the same source match without any writes', async () => {
  const urls = [];
  const local = { text: 'Unsent revision', base: { revision: 'one', baseId: 'base', expectedReleaseId: null } };
  const response = {
    outgoing: [{ title: 'other page' }], connections: { references: [{ assignee: 'other person' }] },
    trail: { ...trail, research: { id: 'private report' }, uses: {
      more: false, releases: [{ ...approval, url: 'https://wrong.example.test', form: 'private question' }],
    } },
  };
  const view = await reader({ ...page, trail: response.trail, uses: trail.uses, lessons: [{ ...position, feedback: 'private answer' }] },
    'editor', local, false, { ...direct, request: async () => response, openURL: async url => urls.push(url) });
  const changes = () => view.sql.prepare('SELECT total_changes() AS n').get().n;
  const before = changes();
  view.press('Find in page');
  view.search('ink');
  view.press('Next match');
  assert.equal(view.status().children, '2 of 2');
  assert.deepEqual(view.calls, [path]);
  assert.doesNotMatch(view.text(), /Close the print room/);
  view.press('Procedures and lessons');
  assert.match(view.text(), /Checking procedures/);
  await view.settle();
  assert.deepEqual(view.calls, [path, references]);
  assert.deepEqual(urls, []);
  assert.match(view.text(), /Close the print room\nCurrent release · Edition 7\nMemory v3/);
  assert.doesNotMatch(view.text(), /evidence changed|Assigned to you|Completed|Print a proof|private|other person/);
  for (const action of ['Mark complete', 'I have read this lesson', 'Open assignment in browser'])
    assert.equal(view.find(action), undefined);
  const label = 'Open edition 7 in browser, Close the print room';
  assert.equal(view.find(label).link, true);
  await view.press(label);
  view.render();
  assert.deepEqual(urls, [origin + approved]);
  assert.equal(workspaceLink(approved), approved);
  assert.equal(view.find('Back to page'), undefined);
  assert.equal(view.status().children, '2 of 2');
  assert.equal(view.highlighted(), 'ink');
  assert.deepEqual(view.calls, [path, references]);
  assert.deepEqual(view.workspace.writing.edits.get(spaceId + '/' + id), local);
  assert.equal(changes(), before);
  const cache = view.sql.prepare('SELECT path, value FROM cache').all();
  assert.deepEqual(cache.map(row => row.path), [path]);
  assert.doesNotMatch(cache[0].value, /private|other person|other page|Close the print room|observation|releaseId|uses|trail/);
  assert.deepEqual(JSON.parse(cache[0].value).page.lessons, [position]);
  view.press('Resume edit');
  assert.equal(view.find('Edit Markdown').value, local.text);
  assert.equal(view.find('Procedures and lessons'), undefined);
});

test('a replaced release and changed evidence remain distinct from live steps and their progress', async () => {
  const urls = [];
  const replaced = { ...approval, current: false, changed: true };
  const data = { ...trail, uses: { releases: [replaced], more: false },
    lessons: [position, { ...position, index: 4, done: true }] };
  const view = await reader(page, 'viewer', undefined, false, {
    ...direct, request: async () => ({ trail: data }), openURL: async url => {
      urls.push(url);
      if (urls.length === 1) throw Error('browser unavailable');
    },
  });
  await checkLinks(view);
  assert.match(view.text(), /Replaced release · Edition 7\nMemory v3\nSource evidence changed/);
  assert.doesNotMatch(view.text(), /Current release/);
  assert.match(view.text(), /Lesson 2 of 5 · Assigned to you/);
  assert.match(view.text(), /Lesson 5 of 5 · Completed/);
  assert.equal(view.find('Edit Markdown'), undefined);
  await view.press('Open edition 7 in browser');
  view.render();
  assert.match(view.text(), /Couldn’t open the browser/);
  assert.deepEqual(urls, [origin + approved]);
  await view.press('Open lesson 5 in browser, Print a proof');
  view.render();
  const exact = root + '/page/' + id + '?path=' + position.pathId + '&step=4';
  assert.equal(workspaceLink(exact), exact);
  assert.deepEqual(urls, [origin + approved, origin + exact]);
  assert.equal(view.find('Back to page'), undefined);
  assert.deepEqual(view.calls, [path, references]);
  assert.match(view.text(), /Seal the ink tins/);
});

test('offline reading keeps page lesson metadata, hides stale approvals and offers no handoff', async () => {
  const view = await reader({ ...page, superseded: true, editionUrl: approved, lessons: [position], uses: trail.uses },
    'owner', undefined, true, { id, spaceId });
  await checkLinks(view);
  assert.match(view.text(), /Offline · Saved/);
  assert.match(view.text(), /Refresh the page online/);
  assert.match(view.text(), /Lesson 2 of 5/);
  assert.doesNotMatch(view.text(), /Close the print room|Current release|Approved version/);
  assert.equal(view.find('Open lesson 2 in browser'), undefined);
  assert.equal(view.find('Open edition 7 in browser'), undefined);
  view.hardwareBack();
  assert.equal(view.find('Back to page'), undefined);
  assert.match(view.text(), /Pending edit/);
  assert.ok(view.find('Refresh page'));
  view.unchanged();
});

test('a missing trail is different from no visible citations, and denials never fall back to older links', async () => {
  let result = { backlinks: [], outgoing: [] };
  const view = await reader({ ...page, lessons: [position] }, 'viewer', undefined, false,
    { ...direct, request: async () => { if (result instanceof Error) throw result; return result; } });
  await checkLinks(view);
  assert.match(view.text(), /citations are unavailable/);
  assert.match(view.text(), /Print a proof/);
  const retry = async () => {
    view.press('Try again');
    assert.equal(view.find('Open lesson 2 in browser'), undefined);
    await view.settle();
  };
  for (const status of [401, 403, 404]) {
    result = Object.assign(Error(), { status });
    await retry();
    assert.match(view.text(), /verify access/);
    assert.doesNotMatch(view.text(), /Print a proof|Close the print room/);
  }
  result = new TypeError('offline');
  await retry();
  assert.match(view.text(), /Check your connection/);
  assert.equal(view.find('Open lesson 2 in browser'), undefined);
  result = { trail: { ...trail, uses: undefined } };
  await retry();
  assert.match(view.text(), /No procedure citations or live lessons listed/);
  assert.doesNotMatch(view.text(), /Print a proof/);
  view.press('Back to page');
  assert.ok(view.find('Find in page'));
  assert.deepEqual(view.calls, [path, ...Array(6).fill(references)]);
});

test('no invented destinations from malformed or cross-workspace data, even with a valid title', async () => {
  const other = approved.replace(spaceId, id);
  const invalid = [null, { ...approval, pathId: '../another' }, { ...approval, editionId: undefined },
    { ...approval, current: 'yes' }, { ...approval, changed: null }, { ...approval, observationVersion: 0 }];
  const view = await reader({ ...page, workingCopy: true, editionUrl: 'https://other.example.test' + approved },
    'viewer', undefined, false, { ...direct, request: async () => ({ trail: {
      ...trail, editionUrl: other, uses: { releases: invalid, more: false },
      lessons: [{ ...position, index: 5 }, { ...position, pathId: 'path&step=0' }],
    } }) });
  await checkLinks(view);
  assert.match(view.text(), /citations couldn’t be verified/);
  assert.match(view.text(), /lesson details couldn’t be verified/);
  assert.doesNotMatch(view.text(), /Approved version|Current release|Replaced release|Close the print room|Print a proof/);
  assert.equal(view.find('Open approved edition in browser'), undefined);
  assert.equal(view.find('Open edition 7 in browser'), undefined);
  assert.deepEqual(view.calls, [path, references]);
  const wrong = await reader({ ...page, space_id: id }, 'viewer', undefined, false, direct);
  assert.equal(wrong.find('Procedures and lessons'), undefined);
  assert.deepEqual(wrong.calls, [path]);
  assert.equal(wrong.sql.prepare('SELECT count(*) AS n FROM cache').get().n, 0);
});

test('Connect never requests personal references or uses a relay as a browser destination', async () => {
  const urls = [];
  const session = { origin: 'connect://device', token: 'private', connection: {
    workspace: spaceId, relay: 'https://relay.example.test/v1/r/private', local: 'http://desk.local',
  } };
  const paired = remote => reader({ ...page, lessons: [position] }, 'viewer', undefined, false, {
    ...direct, session: { ...session, connection: { ...session.connection, remote } }, openURL: async url => urls.push(url),
  });
  for (const remote of ['', 'https://member:password@desk.example.test', origin + '/redirect', origin + '?token=x']) {
    const view = await paired(remote);
    await checkLinks(view);
    assert.match(view.text(), /Sign in to SET directly/);
    assert.match(view.text(), /No direct HTTPS address/);
    assert.equal(view.find('Open lesson 2 in browser'), undefined);
    assert.deepEqual(view.calls, [path]);
  }
  const view = await paired(origin);
  await checkLinks(view);
  assert.deepEqual(urls, []);
  await view.press('Open lesson 2 in browser');
  assert.deepEqual(urls, [origin + root + '/page/' + id + '?path=' + position.pathId + '&step=1']);
  assert.deepEqual(view.calls, [path]);
});

test('dismissal invalidates a slow trail and the next lookup reflects current evidence', async () => {
  const wait = Promise.withResolvers();
  let result = wait.promise;
  const view = await reader(page, 'viewer', undefined, false, { ...direct, request: () => result });
  view.press('Procedures and lessons');
  view.hardwareBack();
  result = { trail: { ...trail, uses: { releases: [{ ...approval, changed: true }], more: true } } };
  await checkLinks(view);
  wait.resolve({ trail });
  await view.settle();
  assert.match(view.text(), /Current release · Edition 7/);
  assert.match(view.text(), /Source evidence changed/);
  assert.match(view.text(), /More citations are available/);
  assert.doesNotMatch(view.text(), /Completed/);
  assert.deepEqual(view.calls, [path, references, references]);
});

test('a working copy has its own approved edition, separate from citations and never inferred from a release', async () => {
  const urls = [];
  const current = { ...trail, uses: undefined, workingCopy: true, editionUrl: approved };
  const view = await reader({ ...page, workingCopy: true, activeReleaseId: approval.releaseId }, 'owner', undefined, false,
    { ...direct, request: async () => ({ trail: current }), openURL: async url => urls.push(url) });
  await checkLinks(view);
  assert.match(view.text(), /Approved version of this page/);
  assert.doesNotMatch(view.text(), /Cited in procedures|Current release|Memory v/);
  await view.press('Open approved edition in browser');
  view.render();
  assert.deepEqual(urls, [origin + approved]);
  for (const editionUrl of [null, approved + '&edition=' + id, approved + '#fragment', origin + approved]) {
    current.editionUrl = editionUrl;
    await checkLinks(view);
    assert.equal(view.find('Open approved edition in browser'), undefined);
    view.press('Back to page');
  }
  assert.deepEqual(urls, [origin + approved]);
});

test('a late tap cannot open a dismissed citation or carry it to a closed session', async () => {
  const urls = [];
  const view = await reader(page, 'viewer', undefined, false, {
    ...direct, request: async () => ({ trail }), openURL: async url => urls.push(url),
  });
  await checkLinks(view);
  const old = view.find('Open edition 7 in browser');
  view.hardwareBack();
  await checkLinks(view);
  await old.onPress();
  await view.offline.closeOfflineSession(view.workspace.session);
  await view.press('Open edition 7 in browser');
  assert.deepEqual(urls, []);
});

test('Home Work opens only the verified checkbox, review and assigned issue without changing learning or drafts', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.parse('2026-12-04T12:00:00Z') });
  const mine = '/spaces/' + spaceId + '/mytasks', procedures = '/spaces/' + spaceId + '/procedure-tasks';
  const session = { origin, userId: 'reader', token: 'never-in-a-link' };
  const issue = { id: position.pathId, version: 3, title: 'Replace the rollers', state: 'active', due: '2026-12-07',
    priority: 'high', url: 'https://elsewhere.example.test' };
  // Same wording twice. Checked, fenced and empty boxes still take up ordinals.
  const markdown = ['~~~', '- [ ] Example', '~~~', '- [x] Finish', '- [ ]', '- [ ] Check ink',
    'At the second press', '  * [ ] Check ink', '- [ ] Review proof', '- [ ] Review change'].join('\r\n');
  const revision = require('node:crypto').createHash('md5').update(markdown).digest('hex');
  const source = { id, title: 'Press setup', space_id: spaceId, revision, markdown };
  const task = { pageId: id, pageTitle: source.title, index: 4, text: 'Check ink', revision, checked: false,
    url: '/app/space/' + spaceId + '/work/new' };
  const draft = { ...task, index: 5, text: 'Review proof', review: { draftId: approval.observationId } };
  const suggestion = { ...task, index: 6, text: 'Review change',
    review: { pathId: approval.pathId, suggestionId: approval.releaseId } };
  const assigned = { id: approval.pathId, title: 'Press safety', total: 2, done: 1, nextPageId: id,
    nextIndex: 1, nextPageTitle: source.title, due_date: null };
  const list = { pathsEnabled: true, paths: [assigned, { ...assigned, id: approval.editionId, done: 2 }],
    tasks: [{ ...task, index: 3 }, task, draft, suggestion], issues: [issue], completedToday: 789 };
  let response = list, page = source, failure, rows;
  const calls = [], urls = [];
  async function request(actor, url, body, method = 'GET') {
    calls.push(actor === session && method === 'GET' && body === undefined ? url : 'unexpected write or session');
    if (failure) throw failure;
    if (url === mine) return response;
    if (url === procedures) return { tasks: [] };
    if (url === path) return { page };
    assert.fail(url);
  }
  const { offline, sql } = offlineClient({ request });
  const writing = offline.emptyWriting();
  const workspace = { session, space: { id: spaceId, name: 'Print studio', role: 'editor' }, writing };
  const note = { title: 'Cover notes', body: 'Unsubmitted', files: [] };
  writing.notes.set(spaceId, note);
  writing.edits.set(spaceId + '/' + id, { text: 'Private edit', base: { revision, baseId: 'base', expectedReleaseId: null } });
  const original = structuredClone({ list, source, notes: writing.notes, edits: writing.edits });
  const view = homeReader({ workspace, request, offline, calls, openURL: async url => {
    urls.push(url);
  } }, ({ data, renderItem }) => {
    rows = data;
    data.forEach((item, index) => renderItem({ item, index }));
  });
  t.after(view.unmount);
  const reads = (...expected) => assert.deepEqual(calls.splice(0), expected);
  const changes = () => sql.prepare('SELECT total_changes() AS n').get().n;
  const checkUrl = relative => {
    assert.equal(workspaceLink(relative), relative);
    assert.deepEqual(urls.splice(0), [origin + relative]);
  };
  const checkbox = 'View open page task, Check ink, Press setup · Checkbox 5';
  const assignedIssue = 'View assigned issue, Replace the rollers, In progress · high priority · Due 2026-12-07';
  const back = 'Back to Home', openTask = 'Open checkbox in browser', openIssue = 'Open issue in browser';
  const select = async label => {
    assert.equal(view.find(label)?.disabled, false, label);
    view.press(label);
    assert.deepEqual(view.actions(), [back]);
    await view.settle();
  };
  await view.settle();
  reads(mine, procedures);
  const baseline = changes();
  assert.match(view.text(), /Work\nAssigned issues\nReplace the rollers\nIn progress · high priority · Due 2026-12-07/);
  assert.match(view.text(), /Shared page tasks\nCheck ink\nPress setup · Checkbox 4\nCheck ink\nPress setup · Checkbox 5/);
  assert.match(view.text(), /Learning\n1 of 2 assignments complete/);
  assert.deepEqual(rows.map(r => r.text ?? r.item?.id ?? r.pathId), ['Required', assigned.id, 'Completed', approval.editionId]);
  assert.doesNotMatch(view.text(), /789|Private edit|Unsubmitted|never-in-a-link|elsewhere|work\/new/);
  view.press('Show more page tasks');
  const home = view.text();
  const unchanged = () => {
    assert.equal(view.text(), home);
    assert.equal(changes(), baseline);
    assert.deepEqual({ list, source, notes: writing.notes, edits: writing.edits }, original);
    assert.deepEqual(urls, []);
    reads();
  };

  // Foregrounding between the tap and the first render must not poll Home.
  view.find(checkbox).onPress();
  view.foreground();
  view.render();
  await view.settle();
  reads(path);
  assert.match(view.text(), /At the second press\nOpen task\nCheck ink\n- \[ \] Review proof/);
  assert.deepEqual(view.actions(), [back, openTask]);
  assert.equal(view.find(openTask).link, true);
  await view.press(openTask);
  view.foreground();
  t.mock.timers.tick(60000);
  await view.settle();
  reads(path);
  checkUrl(calendar.pageTaskUrl(spaceId, task));
  view.hardwareBack();
  unchanged();

  await select(assignedIssue);
  reads(mine);
  assert.deepEqual(view.actions(), [back, openIssue]);
  await view.press(openIssue);
  await view.settle();
  reads(mine);
  checkUrl(root + '/work/' + issue.id);
  response = { ...list, issues: [{ ...issue, version: 4 }] };
  await view.press(openIssue);
  view.render();
  assert.match(view.text(), /item changed/);
  assert.deepEqual(view.actions(), [back]);
  reads(mine);
  view.press(back);
  unchanged();
  response = { ...list, issues: [] };
  await select(assignedIssue);
  reads(mine);
  assert.deepEqual(view.actions(), [back]);
  view.press(back);
  response = list;

  for (const [row, action, relative] of [
    [draft, 'Review draft in browser', root + '/paths?draft=' + draft.review.draftId],
    [suggestion, 'Review suggestion in browser', root + '/paths?procedure=' + approval.pathId + '#suggestion-' + approval.releaseId],
  ]) {
    await select('View open page task, ' + row.text + ', Press setup · Checkbox ' + (row.index + 1));
    assert.deepEqual(view.actions(), [back, openTask, action]);
    await view.press(action);
    view.render();
    reads(path, mine, path, mine);
    checkUrl(relative);
    response = { ...list, tasks: [{ ...row, review: { draftId: issue.id } }] };
    await view.press(action);
    view.render();
    reads(path, mine);
    assert.deepEqual(view.actions(), [back]);
    view.press(back);
    unchanged();
    response = list;
  }

  for (const change of [{ revision: 'b'.repeat(32) }, { space_id: issue.id }, { id: issue.id },
    { superseded: true }, { workingCopy: true }, { markdown: markdown.replace('* [ ]', '* [x]') }]) {
    await select(checkbox);
    page = { ...source, ...change };
    await view.press(openTask);
    view.render();
    reads(path, path);
    assert.equal(view.find(openTask), undefined);
    assert.doesNotMatch(view.text(), /At the second press/);
    view.press(back);
    unchanged();
    page = source;
  }

  failure = Object.assign(Error(), { status: 403 });
  await select(assignedIssue);
  assert.match(view.text(), /Access denied/);
  assert.deepEqual(view.actions(), [back, 'Try again']);
  failure = new TypeError('Offline');
  view.press('Try again');
  await view.settle();
  assert.match(view.text(), /Reconnect/);
  assert.equal(view.find(openIssue), undefined);
  failure = undefined;
  view.press('Try again');
  await view.settle();
  reads(mine, mine, mine);
  const late = view.press(openIssue);
  view.press(back);
  await late;
  await view.settle();
  reads(mine);
  unchanged();

  await select(assignedIssue);
  const switching = view.press(openIssue);
  session.userId = 'other';
  await switching;
  session.userId = 'reader';
  view.render();
  reads(mine, mine);
  assert.equal(view.find(openIssue), undefined);
  view.press(back);
  unchanged();

  failure = new TypeError('Offline');
  view.unmount();
  view.render();
  await view.settle();
  reads(mine, procedures);
  for (const action of [assignedIssue, checkbox]) {
    await select(action);
    assert.match(view.text(), /Offline · Saved/);
    assert.deepEqual(view.actions(), [back, action === assignedIssue ? 'Check issue' : 'Check page task']);
    view.press(back);
  }
  assert.equal(changes(), baseline);
  reads();
  assert.deepEqual(urls, []);

  // Malformed identities cannot fall back to a page, a board or a review
  // with a different ID. Keep valid siblings readable for a viewer.
  view.unmount();
  failure = undefined;
  workspace.space.role = 'viewer';
  const badTasks = [{ index: -1 }, { index: 1.5 }, { index: 1000000000 }, { checked: true },
    { pageId: id + '/other' }, { revision: 'BAD' }, { revision: undefined }, { space_id: issue.id }];
  const badIssues = [{ id: 'new' }, { id: issue.id + '?edit=1' }, { state: 'done' }, { version: 0 },
    { due: '2026-02-30' }, { priority: 'unknown' }, { spaceId: issue.id }];
  response = { ...list, tasks: [...badTasks.map(patch => ({ ...task, ...patch })), draft],
    issues: badIssues.map(patch => ({ ...issue, ...patch })) };
  view.render();
  await view.settle();
  reads(mine, procedures);
  assert.doesNotMatch(view.text(), /Replace the rollers|Check ink|789/);
  assert.match(view.text(), /couldn’t be verified/);
  await select('View open page task, Review proof, Press setup · Checkbox 6');
  reads(path);
  assert.deepEqual(view.actions(), [back, openTask]);

  // Work stays independent of the learning switch. Paired phones receive
  // shared checkboxes, with no issue list or private review guarantee.
  view.unmount();
  session.origin = 'connect://fixture';
  session.connection = { workspace: spaceId, device: 'phone', local: 'http://desk.local', remote: '',
    relay: 'https://relay.example.test/v1/r/' + 'a'.repeat(64) };
  // Even an unexpected personal issue in this response must stay hidden.
  response = { ...list, pathsEnabled: false, tasks: [task] };
  view.render();
  await view.settle();
  reads(mine);
  assert.deepEqual(rows, []);
  assert.match(view.text(), /Sign in directly to SET to see your assigned issues/);
  assert.equal(view.find(assignedIssue), undefined);
  await select(checkbox);
  assert.match(view.text(), /At the second press/);
  assert.match(view.text(), /No direct HTTPS link/);
  assert.deepEqual(view.actions(), [back]);
  reads(path);
  view.unmount();
  session.connection.remote = origin;
  view.render();
  await view.settle();
  await select(checkbox);
  await view.press(openTask);
  view.render();
  reads(mine, path, path);
  checkUrl(calendar.pageTaskUrl(spaceId, task));
  const changed = view.press(openTask);
  session.connection.workspace = issue.id;
  await changed;
  view.render();
  reads(path);
  assert.deepEqual(urls, []);
  assert.equal(view.find(openTask), undefined);

  // Revocation closes the paired session before the surrounding tab unmounts.
  view.unmount();
  session.connection.workspace = spaceId;
  view.render();
  await view.settle();
  await select(checkbox);
  const revoked = view.press(openTask);
  await offline.closeOfflineSession(session);
  await revoked;
  view.render();
  reads(mine, path, path);
  assert.deepEqual(urls, []);
  assert.equal(view.find(openTask), undefined);
});
