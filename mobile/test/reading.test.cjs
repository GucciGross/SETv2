const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness.cjs');
const { pageList, matchesTitle, readingBlocks, browserPage, fileMark, withFiles,
  webAddress, sharedTitle, appendShare } = load('../reading.ts', {});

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
