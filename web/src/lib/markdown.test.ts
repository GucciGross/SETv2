import { describe, expect, it } from 'vitest';
import { docToMd, mdToDoc } from './markdown';

function reopen(markdown: string) {
  const original = mdToDoc(markdown);
  const saved = docToMd(original);
  const reopened = mdToDoc(saved);
  expect(reopened).toEqual(original);
  expect(docToMd(reopened)).toBe(saved);
  return reopened;
}

describe('Markdown checklists', () => {
  it('restores checked and unchecked items with their wiki links', () => {
    const markdown = '- [ ] Read [[Lab tour|the guide]]\n- [x] Sign in';
    const doc = reopen(markdown);
    expect(doc.content).toMatchObject([{ type: 'taskList', content: [
      { type: 'taskItem', attrs: { checked: false }, content: [{ type: 'paragraph', content: [
        { text: 'Read ' },
        { text: 'the guide', marks: [{ type: 'wikiLink', attrs: { target: 'Lab tour' } }] },
      ] }] },
      { type: 'taskItem', attrs: { checked: true } },
    ] }]);
    expect(docToMd(doc)).toBe(markdown);
  });

  it('splits mixed bullets into valid lists without changing their order', () => {
    const markdown = '- Welcome\n- [ ] Read\n- [x] Sign in\n- Resources';
    const doc = reopen(markdown);
    expect(doc.content).toMatchObject([
      { type: 'bulletList', content: [{ type: 'listItem' }] },
      { type: 'taskList', content: [{ type: 'taskItem' }, { type: 'taskItem' }] },
      { type: 'bulletList', content: [{ type: 'listItem' }] },
    ]);
    expect(docToMd(doc).replace(/\n\n/g, '\n')).toBe(markdown);
  });

  it('keeps nested tasks inside their parent after a second save', () => {
    const doc = reopen('- [ ] Prepare\n  - [x] Invite\n  - [ ] Confirm');
    expect(doc.content).toMatchObject([{ type: 'taskList', content: [
      { type: 'taskItem', attrs: { checked: false }, content: [
        { type: 'paragraph', content: [{ text: 'Prepare' }] },
        { type: 'taskList', content: [
          { type: 'taskItem', attrs: { checked: true } },
          { type: 'taskItem', attrs: { checked: false } },
        ] },
      ] },
    ] }]);
  });

  it('preserves a checklist inside a blockquote', () => {
    const markdown = '> - [x] Read notes\n> - [ ] Reply';
    const doc = reopen(markdown);
    expect(doc.content).toMatchObject([{ type: 'blockquote', content: [{ type: 'taskList' }] }]);
    expect(docToMd(doc)).toBe(markdown);
  });
});
