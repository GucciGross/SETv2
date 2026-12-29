import { expect, it } from 'vitest';
import { mdToDoc } from './markdown';
import { comparePage, parseDraft, proposed, type PageBase } from './pageChanges';

const base: PageBase = { title: 'Samples', markdown: 'Cold.\n\nKeep the cap on.', history_id: 'a' };
const current = { ...base, history_id: 'b' };
const draft = (markdown: string) => ({ base, changes: [{ markdown, content: mdToDoc(markdown) }] });

it('combines separate blocks without sending a teammate’s unchanged title', () => {
  const live = { ...current, title: 'Lake', markdown: 'Cold.\n\n**Record** the time.' };
  const result = comparePage(draft('Chilled.\n\nKeep the cap on.'), live);
  expect(result.resolved).toBe(true);
  expect(result.title).toEqual('Lake');
  expect(result.change).not.toHaveProperty('title');
  expect(result.change.markdown).toBe('Chilled.\n\n**Record** the time.');
  expect(result.change.content).toEqual(mdToDoc(result.markdown));
});

it('requires choices on an overlapping block and title while preserving independent work', () => {
  const copy = draft('Cool.\n\nTest again.');
  const live = { ...current, title: 'Water', markdown: 'Ice.\n\nKeep the cap on.' };
  const edits = { ...copy, changes: [...copy.changes, { title: 'Pier' }] };
  const result = comparePage(edits, live);
  expect(result.differences.map((d) => d.id)).toEqual(['title', 'block-0']);
  expect(result.resolved).toBe(false);
  expect(comparePage(edits, live, { title: 'saved' }).resolved).toBe(false);
  const final = comparePage(edits, live, { title: 'saved', 'block-0': 'draft' });
  expect(final.resolved).toBe(true);
  expect(final.markdown).toBe('Cool.\n\nTest again.');
  expect(final.title).toBe('Water');
});

it('keeps rich formatting and refuses to guess across structural edits', () => {
  const saved = { ...current, content: mdToDoc(base.markdown) };
  Object.assign(saved.content.content![0], { attrs: { textAlign: 'center' } });
  const copy = draft('Cold.\n\nSent.');
  const result = comparePage(copy, saved);
  expect(result.change.content?.content?.[0]).toEqual(saved.content.content![0]);
  const left = draft(base.markdown);
  Object.assign(left.changes[0].content.content![0], { attrs: { textAlign: 'right' } });
  const overlap = comparePage(left, saved);
  expect(overlap.resolved).toBe(false);
  expect(overlap.differences[0].saved).toContain('center');
  expect(overlap.differences[0].draft).toContain('right');
  for (const markdown of ['New.\n\n' + base.markdown, 'Keep the cap on.\n\nCold.', 'Cold.']) {
    expect(comparePage(copy, { ...current, markdown }).differences[0].id).toBe('body');
  }
});

it('a lost response already visible in another revision needs no second write', () => {
  const copy = draft('Cold.\n\n**Test.**');
  const result = comparePage(copy, { ...current, ...proposed(copy), title: 'New title' });
  expect(result.resolved).toBe(true);
  expect(result.change).toEqual({});
  expect(result.title).toBe('New title');
});

it('rebuilds only text changes from the tab and rejects partial or malformed copies', () => {
  const changes = [{ title: 'New', requestId: 'request', parentId: 'stray', sortOrder: 4 }];
  const copy = parseDraft(JSON.stringify({ base: { ...base, private: 1 }, changes }));
  expect(copy).toEqual({ base, changes: [{ title: 'New', requestId: 'request' }] });
  for (const value of ['{', 'null', JSON.stringify({ base, changes: [{ markdown: 'Bad' }] })]) {
    expect(parseDraft(value)).toBeUndefined();
  }
});
