import test from 'node:test';
import assert from 'node:assert/strict';
import { docToMd, mdToDoc, type TNode } from '../src/lib/markdown.js';
import { inlineEdit } from '../src/pages/inline-edit.js';

const paragraph = (text: string): TNode => ({ type: 'paragraph', content: [{ type: 'text', text }] });
const task = { type: 'taskItem', attrs: { checked: false, id: 'a' }, content: [paragraph('Seal the box')] };
const content: TNode = { type: 'doc', content: [
  { type: 'orderedList', attrs: { start: 7 }, content: [{ type: 'listItem', content: [paragraph('Check the seal')] }] },
  { type: 'paragraph', content: [{ type: 'text', text: 'Keep dry', marks: [{ type: 'underline' }] }] },
  { type: 'paragraph' },
  { type: 'codeBlock', content: [{ type: 'text', text: '- [ ] Example' }] },
  { type: 'taskList', content: [task, { ...task, attrs: { ...task.attrs, id: 'b' } }] },
  paragraph('Read Paper stock before packing.'),
] };
const page = { markdown: docToMd(content), content, history_id: 'current' };

test('completing the second matching checkbox and undoing preserves the original document', () => {
  const next = page.markdown.replace(/Seal the box\n- \[ \]/, 'Seal the box\n- [x]');
  const expected = structuredClone(content);
  expected.content![4].content![1].attrs!.checked = true;
  const checked = inlineEdit(page, next, { task: 1, checked: true });
  assert.deepEqual(checked, expected);
  assert.deepEqual(inlineEdit({ ...page, content: checked, markdown: next }, page.markdown,
    { task: 1, checked: false }), content);
  assert.equal(inlineEdit(page, next, { task: 0, checked: true }), null);
  assert.equal(task.attrs.checked, false);
});

test('a suggested link marks just the mention and leaves list starts, blank lines and underline intact', () => {
  const next = page.markdown.replace('Paper stock', '[[Paper stock]]');
  const linked = inlineEdit(page, next, { link: 'Paper stock' });
  assert.deepEqual(linked?.content?.slice(0, -1), content.content!.slice(0, -1));
  assert.deepEqual(linked?.content?.at(-1)?.content?.[1], {
    type: 'text', text: 'Paper stock', marks: [{ type: 'wikiLink', attrs: { target: 'Paper stock' } }],
  });
  assert.equal(inlineEdit(page, next.replace('dry', 'damp'), { link: 'Paper stock' }), null);
  assert.equal(inlineEdit({ ...page, markdown: '' }, next, { link: 'Paper stock' }), null);
});

test('a Markdown import with noncanonical list syntax must round-trip before reparsing', () => {
  const markdown = '* [ ] Seal the box\r\n';
  const next = markdown.replace('[ ]', '[x]');
  const source = { ...page, markdown, content: mdToDoc(markdown) };
  assert.deepEqual(inlineEdit(source, next, { task: 0, checked: true }), mdToDoc(next));
  source.content.content!.unshift({ type: 'paragraph' });
  assert.equal(inlineEdit(source, next, { task: 0, checked: true }), null);
});
