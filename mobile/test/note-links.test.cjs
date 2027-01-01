const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { load } = require('./harness.cjs');
const { notebook } = require('./private-notebook.cjs');
const { wikiTargets } = load('../../server/src/notes/links.ts', {});
const { noteLinks, titleKey, listedNotes, exactNotes, localNotes, linkLimit, libraryLimit, choiceLimit } =
  load('../noteLinks.ts', {});

function context(role = 'editor') {
  return {
    session: { origin: 'https://desk.example.test', userId: randomUUID(), token: 'synthetic' },
    space: { name: 'Bindery', id: randomUUID(), role },
  };
}

const note = (title, markdown, extra = {}) => ({
  title, markdown, id: randomUUID(), baseId: randomUUID(), archived: false, content: null,
  folder: '', delegated: false, preview: 'Private preview', ...extra,
});
const draft = ({ session, space }, title, markdown, extra = {}) => ({
  title, markdown, origin: session.origin, user: session.userId, space: space.id, localId: randomUUID(), ...extra,
});

test('wiki targets agree with the notes parser outside code, images and Markdown destinations', () => {
  const text = [
    'Start [[  Types | two faces ]] and `[[inline]]` or ![[cover|photo]].',
    '[file](/notes/[[other]]) ![art](https://example.test/a(b/[[hidden]]))',
    '  ````js', '[[code]]', '```', '[[still code]]', '````', '[[Ink]]',
    ' ~~~', '[[hidden]]', '```', '[[hidden]]', '~~~~', '[[Proof|label|other]] and [[Fold]]',
    '```', '[[unfinished]]',
  ].join('\r\n');
  const parsed = noteLinks(text);
  assert.deepEqual(parsed.links.map(l => l.title), wikiTargets(text));
  assert.deepEqual(parsed.links.map(l => l.label), ['two faces', 'Ink', 'label', 'Fold']);
  assert.equal(parsed.limited, false);
  assert.deepEqual(noteLinks('![see [[Cover]]](photo) [[Index]]').links, [{ title: 'Index', label: 'Index' }]);
});

test('private title links ignore empty, typed and unsafe targets and deduplicate normalized references in order', () => {
  const text = [
    '[[Cafe\u0301.MD#Setup| Proof ]] [[CAFÉ|again]] [[Map.markdown| ]] [[#This section]]',
    '[[|empty]] [[ ]] [[]] [[two\nlines]] [[one\ttwo]] [[no close]',
    '[[page:' + randomUUID() + ']] [[note:' + randomUUID() + ']] [[https://example.test]]',
    '[[setknowledge://open|open]] [[/api/files]] [[javascript:alert(1)]] ``[[example]]``',
  ].join('\n');
  assert.deepEqual(noteLinks(text), { limited: false, links: [
    { title: 'Cafe\u0301', label: 'Proof' }, { title: 'Map', label: 'Map' },
  ] });
  assert.equal(titleKey('  CAFÉ  '), titleKey('Cafe\u0301'));
});

test('work, target lengths, unique rows, and saved and local choices are bounded', () => {
  const text = Array.from({ length: linkLimit }, (_, i) => '[[Note ' + i + ']]').join(' ');
  assert.equal(noteLinks(text + ' [[Note 0]]').limited, false);
  assert.equal(noteLinks(text + ' [[More]]').limited, true);
  assert.equal(noteLinks(text + ' [[More]]').links.length, linkLimit);
  assert.deepEqual(noteLinks('['.repeat(200_000) + '[[Late]]'), { links: [], limited: true });
  assert.deepEqual(noteLinks('[[' + 'x'.repeat(181) + ']]'), { links: [], limited: true });
  const w = context();
  const notes = Array.from({ length: libraryLimit + 1 }, () => note('Map', 'body'));
  const library = listedNotes(notes, false);
  assert.equal(library.partial, true);
  assert.equal(library.notes.length, libraryLimit);
  assert.equal('preview' in library.notes[0] || 'markdown' in library.notes[0], false);
  const drafts = notes.map(() => draft(w, 'Map', 'local'));
  const local = localNotes(drafts, w.session, w.space);
  assert.equal(local.length, libraryLimit);
  const matches = exactNotes('map', library, local);
  assert.equal(matches.local.length, choiceLimit);
  assert.equal(matches.saved.length, choiceLimit);
  assert.equal(matches.partial, true);
  assert.equal(matches.more, true);
  const first = notes[0];
  const list = listedNotes([first, first, note('Maps', 'Map'), note('Other', 'Map', { folder: 'Map' })], false);
  assert.deepEqual(exactNotes(' MAP ', list, []).saved.map(n => n.id), [first.id]);
  assert.equal(exactNotes('ma', list, []).saved.length, 0);
  const wrong = ['space', 'origin', 'user'].map(k => ({ ...local[0], [k]: 'other' }));
  assert.deepEqual(localNotes(wrong, w.session, w.space), []);
  assert.deepEqual(localNotes(local, w.session, { ...w.space, role: 'viewer' }), []);
});

// Only the explicitly supplied synthetic list/search and note IDs can succeed.
function screen(notes, role = 'editor', create = false) {
  const workspace = context(role);
  const root = '/spaces/' + workspace.space.id + '/notes';
  const calls = [];
  const response = { list: { notes, nextOffset: null }, search: { notes: [], nextOffset: null } };
  const view = notebook(workspace, async (session, path, body, method) => {
    calls.push({ session, path, body, method });
    if (session !== workspace.session || method || !path.startsWith(root + '/')) throw Error('Unexpected request');
    if (path === root + '/search') return body.search ? response.search : response.list;
    const item = notes.find(n => path === root + '/' + n.id);
    if (!item) throw Error('Unavailable');
    return response.open ? response.open(item) : { note: item };
  }, create);
  return {
    ...view, workspace, calls, root, response,
    async open(title) {
      view.press(create ? 'New private note' : 'Private notes');
      await view.settle();
      if (title) {
        view.press(title);
        await view.settle();
      }
    },
    async links() {
      view.press('Linked notes');
      await view.settle();
    },
    async keep(d) {
      await view.offline.keepPrivateDraft({ ...workspace.session, userId: d.user, origin: d.origin }, d.space, d.localId, d);
    },
    changes: () => view.sql.prepare('SELECT total_changes() AS n').get().n,
  };
}

test('dirty editor follows an exact title, reads rich and delegated notes, then returns to the same unsaved text', async () => {
  const source = note('Setup', 'Saved version');
  const target = note('Café', 'Body after opening. [[Paper]]', { content: { type: 'doc' }, delegated: true });
  const paper = note('Paper', 'Fold in half.', { targets: ['setup'] });
  const v = screen([source, target, paper, note('Café extras', 'Café')]);
  await v.open(source.title);
  const body = 'Unsent [[Cafe\u0301.md#Ink|Read this]] `[[Ignore]]` ![[Image]]';
  v.find('Note content').onChangeText(body);
  v.render();
  v.appState('background');
  const { session, space } = v.workspace;
  const before = await v.offline.privateDrafts(session, space.id);
  const changes = v.changes();
  assert.equal(before[0].markdown, body);
  assert.equal(v.calls.length, 2);
  await v.links();
  assert.equal(v.calls.length, 2);
  assert.doesNotMatch(v.text(), /Private preview|Body after|Fold in half|Ignore|Image|Unsent/);
  assert.ok(v.find('Read linking note, Paper'));
  v.press('Follow link, Read this, Cafe\u0301');
  assert.match(v.text(), /Opening note/);
  await v.settle();
  assert.match(v.text(), /Body after opening/);
  assert.match(v.text(), /connection has access/);
  assert.match(v.text(), /Markdown preview/);
  assert.equal(v.find('Save note'), undefined);
  assert.equal(v.find('Note content'), undefined);
  v.press('Follow link, Paper');
  await v.settle();
  assert.match(v.text(), /Fold in half/);
  v.hardwareBack();
  assert.match(v.text(), /Body after opening/);
  v.press('Back to links');
  v.press('Read linking note, Paper');
  await v.settle();
  assert.match(v.text(), /Fold in half/);
  v.press('Back to editor');
  assert.equal(v.find('Note content').value, body);
  assert.equal(v.find('Save note').disabled, false);
  assert.deepEqual(v.calls.slice(2).map(c => c.path), [target, paper, paper].map(n => v.root + '/' + n.id));
  assert.equal(v.changes(), changes);
  assert.deepEqual(await v.offline.privateDrafts(session, space.id), before);
});

test('viewer chooses a folder for duplicate exact titles, never seeing drafts or previews', async () => {
  const source = note('Source', '[[Proof]]');
  const a = note('Proof', 'First proof', { folder: 'Old' });
  const b = note('PROOF', 'Second proof', { folder: 'New' });
  const v = screen([source, a, b, note('Proofing', 'Wrong match')], 'viewer');
  await v.keep(draft(v.workspace, 'Proof', 'Device draft'));
  await v.open(source.title);
  const changes = v.changes();
  await v.links();
  v.press('Follow link, Proof');
  assert.match(v.text(), /Choose a note/);
  assert.doesNotMatch(v.text(), /Proofing|First proof|Second proof|Private preview|On this device/);
  assert.ok(v.find('Read saved note, Old/Proof'));
  assert.equal(v.calls.length, 2);
  v.press('Read saved note, New/PROOF');
  await v.settle();
  assert.match(v.text(), /Second proof/);
  assert.equal(v.find('Save note'), undefined);
  v.hardwareBack();
  v.hardwareBack();
  assert.match(v.text(), /\[\[Proof\]\]/);
  assert.equal(v.find('Note title'), undefined);
  assert.deepEqual(v.calls.slice(2).map(c => c.path), [v.root + '/' + b.id]);
  assert.equal(v.changes(), changes);
});

test('a direct draft reads an offline draft in this account and workspace without sending any request', async () => {
  const v = screen([], 'owner', true);
  const w = v.workspace;
  const local = draft(w, 'Paper', 'Local sample [[Sizes]] [[Plan]]', { attempt: randomUUID() });
  await v.keep(local);
  for (const fields of [{ user: randomUUID() }, { space: randomUUID() }, { origin: 'https://other.example.test' }]) {
    await v.keep(draft(w, 'Paper', 'Other scope', fields));
  }
  await v.offline.enqueue(w.session, w.space.id, 'Paper', 'Shared note');
  await v.open();
  v.find('Note title').onChangeText('Plan');
  v.render();
  v.find('Note content').onChangeText('[[Paper]]');
  v.render();
  const changes = v.changes();
  await v.links();
  v.press('Follow link, Paper');
  assert.equal(v.nodes().filter(n => n.onPress && n.label?.includes('Paper')).length, 1);
  assert.doesNotMatch(v.text(), /Local sample|Other scope|Shared note/);
  v.press('Paper · Save unconfirmed');
  assert.match(v.text(), /Local sample/);
  assert.match(v.text(), /On this device · Save unconfirmed/);
  assert.equal(v.find('Retry save'), undefined);
  v.press('Follow link, Sizes');
  assert.match(v.text(), /No exact title/);
  v.press('Back');
  v.press('Follow link, Plan');
  assert.match(v.text(), /matches the note in your editor/);
  assert.doesNotMatch(v.text(), /No exact title/);
  v.press('Back to editor');
  assert.equal(v.find('Note title').value, 'Plan');
  assert.equal(v.find('Note content').value, '[[Paper]]');
  assert.equal(v.calls.length, 0);
  assert.equal(v.changes(), changes);
  assert.deepEqual(await v.offline.privateDrafts(w.session, w.space.id), [local]);
});

test('an offline list keeps an unconfirmed source locked and distinguishes duplicate local drafts', async () => {
  const v = screen([]);
  v.response.list = undefined;
  const source = draft(v.workspace, 'Ink', '[[Recipes]]', { attempt: randomUUID() });
  await v.keep(source);
  await v.keep(draft(v.workspace, 'Recipes', 'First draft'));
  await v.keep(draft(v.workspace, 'Recipes', 'Second draft'));
  const { session, space } = v.workspace;
  assert.equal((await v.offline.privateDrafts(session, space.id, 2)).length, 2);
  await v.open(source.title);
  const changes = v.changes();
  await v.links();
  v.press('Follow link, Recipes');
  assert.match(v.text(), /Choose a note/);
  assert.doesNotMatch(v.text(), /First draft|Second draft/);
  v.press('Recipes · Unsent draft 2');
  assert.match(v.text(), /First draft/);
  v.press('Back to editor');
  assert.equal(v.find('Note content').editable, false);
  assert.ok(v.find('Retry save'));
  assert.equal(v.calls.length, 1);
  assert.equal(v.changes(), changes);
  assert.deepEqual((await v.offline.privateDrafts(session, space.id)).find(d => d.title === 'Ink'), source);
});

test('hardware back returns to the dirty editor and a failed device checkpoint still blocks leaving', async () => {
  const v = screen([], 'editor', true);
  const w = v.workspace;
  await v.keep(draft(w, 'Sizes', 'Local dimensions'));
  v.sql.exec(`CREATE TRIGGER fail_checkpoint BEFORE INSERT ON private_writing
    BEGIN SELECT RAISE(FAIL, 'device unavailable'); END;`);
  await v.open();
  v.find('Note content').onChangeText('Unsaved [[Sizes]]');
  v.render();
  await v.links();
  v.press('Follow link, Sizes');
  v.press('Sizes · Unsent draft');
  assert.match(v.text(), /Local dimensions/);
  v.hardwareBack();
  v.hardwareBack();
  assert.equal(v.find('Note content').value, 'Unsaved [[Sizes]]');
  v.hardwareBack();
  await v.settle();
  assert.match(v.text(), /Copy the text before leaving/);
  assert.equal(v.find('Note content').value, 'Unsaved [[Sizes]]');
  assert.equal(v.calls.length, 0);
});

test('only deliberate searches send the title, never the label, draft, preview or a URL parameter', async () => {
  const item = note('Proof', 'Opened body', { folder: 'Print' });
  const v = screen([item], 'editor', true);
  await v.open();
  v.find('Note content').onChangeText('Private paragraph [[ Proof.md#Page | tomorrow ]]');
  v.render();
  await v.links();
  v.press('Follow link, tomorrow, Proof');
  assert.equal(v.calls.length, 0);
  assert.match(v.text(), /No exact title/);
  v.response.search = { notes: [note('Proof copy', 'Proof')], nextOffset: null };
  v.press('Search saved notes');
  await v.settle();
  assert.match(v.text(), /No exact title in these results/);
  assert.doesNotMatch(v.text(), /Proof copy|Private preview/);
  assert.deepEqual(v.calls, [{ session: v.workspace.session, path: v.root + '/search',
    body: { search: 'Proof', offset: 0, trashed: '0' }, method: undefined }]);
  v.response.search = { notes: [item, item], nextOffset: 100 };
  v.press('Search saved notes');
  await v.settle();
  assert.match(v.text(), /Only some notes/);
  assert.equal(v.calls.length, 2);
  assert.equal(v.nodes().filter(n => n.label === 'Print/Proof').length, 1);
  assert.doesNotMatch(v.text(), /Opened body|Private preview/);
  v.press('Read saved note, Print/Proof');
  await v.settle();
  assert.match(v.text(), /Opened body/);
  assert.equal(v.calls.length, 3);
  assert.equal(v.calls[2].path, v.root + '/' + item.id);
  assert.equal(v.calls[2].body, undefined);
});

test('a stale title or denied read shows no returned content and lets the user try again', async () => {
  const item = note('Proof', 'Visible only after success');
  const v = screen([note('Start', '[[Proof]]'), item], 'viewer');
  await v.open('Start');
  await v.links();
  v.response.open = () => ({ note: { ...item, title: 'Unexpected title' } });
  v.press('Follow link, Proof');
  await v.settle();
  assert.match(v.text(), /title no longer matches/);
  assert.doesNotMatch(v.text(), /Unexpected title|Visible only/);
  v.response.open = () => { throw Object.assign(Error('Private error'), { status: 403 }); };
  v.press('Back');
  v.press('Follow link, Proof');
  await v.settle();
  assert.match(v.text(), /unavailable/);
  assert.doesNotMatch(v.text(), /Private error|Visible only/);
  v.response.search = undefined;
  v.press('Search saved notes');
  await v.settle();
  assert.match(v.text(), /Couldn’t search/);
  v.response.search = { notes: [item], nextOffset: null };
  delete v.response.open;
  v.press('Search saved notes');
  await v.settle();
  v.press('Read saved note, Proof');
  await v.settle();
  assert.match(v.text(), /Visible only after success/);
});

test('back and scope changes dismiss pending reads, including a late reply after another link opens', async () => {
  const items = [note('Start', '[[One]] [[Two]]'), note('One', 'Late body'), note('Two', 'New body')];
  const v = screen(items, 'viewer');
  await v.open('Start');
  await v.links();
  const first = Promise.withResolvers();
  v.response.open = () => first.promise;
  const tap = v.find('Follow link, One').onPress;
  tap();
  tap();
  v.render();
  assert.equal(v.calls.length, 3);
  v.hardwareBack();
  delete v.response.open;
  v.press('Follow link, Two');
  await v.settle();
  first.resolve({ note: items[1] });
  await v.settle();
  assert.match(v.text(), /New body/);
  assert.doesNotMatch(v.text(), /Late body/);
  v.hardwareBack();
  const second = Promise.withResolvers();
  v.response.open = () => second.promise;
  v.press('Follow link, One');
  v.workspace.space = context('viewer').space;
  v.render();
  second.resolve({ note: items[1] });
  await v.settle();
  assert.doesNotMatch(v.text(), /New body|Late body|Follow link|Opening note/);
  assert.ok(v.find('Search private notes'));
});

test('a late title search cannot populate a new account, and paired or closed sessions cannot browse links', async () => {
  const v = screen([], 'editor', true);
  await v.open();
  v.find('Note content').onChangeText('[[Proof]]');
  v.render();
  await v.links();
  const pending = Promise.withResolvers();
  v.response.search = pending.promise;
  v.press('Follow link, Proof');
  v.press('Search saved notes');
  assert.match(v.text(), /Searching saved notes/);
  v.workspace.session = context().session;
  v.render();
  pending.resolve({ notes: [note('Proof', 'Other body')], nextOffset: null });
  await v.settle();
  assert.equal(v.find('Note content').value, '');
  assert.doesNotMatch(v.text(), /Proof|Other body/);
  await v.offline.closeOfflineSession(v.workspace.session);
  v.render();
  assert.equal(v.text(), '');
  assert.equal(v.calls.length, 1);
  for (const override of [{ connection: {} }, { userId: undefined }, { origin: 'http://localhost' }]) {
    const w = context();
    Object.assign(w.session, override);
    assert.equal(notebook(w, assert.fail).find('Private notes'), undefined);
  }
});

test('cycles stop at the navigation limit and can always return to the source', async () => {
  const v = screen([note('Start', '[[One]]'), note('One', '[[Two]]'), note('Two', '[[One]]')], 'viewer');
  await v.open('Start');
  await v.links();
  for (let i = 0; i < 6; i++) {
    v.press(i % 2 ? 'Follow link, Two' : 'Follow link, One');
    await v.settle();
  }
  assert.match(v.text(), /Go back to follow another link/);
  assert.equal(v.find('Follow link, One'), undefined);
  v.press('Back to note');
  assert.ok(v.find('Back to notes'));
  assert.equal(v.calls.length, 8);
});
