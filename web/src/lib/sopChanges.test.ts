import { describe, expect, it } from 'vitest';
import { changedPassage, compareLessons, refresherTitle } from './sopChanges';

const one = { title: 'Open', markdown: 'Check the desk.\nSign in.' };
const two = { title: 'Records', markdown: 'Count the cases.' };
const three = { title: 'Close', markdown: 'Close the desk.' };
const recall = { question: 'Where?', answer: 'At the desk.' };

describe('SOP comparisons', () => {
  it('ignores transport line endings and omitted editor-only fields, preserving meaningful spaces', () => {
    const old = [{ ...one, note: 'Editor tip', recall }];
    const compare = (row: typeof one & { note?: string; recall?: typeof recall }) => compareLessons(old, [row]).lessons[0].kind;
    expect(compare({ ...one, markdown: 'Check the desk.\r\nSign in.\r\n' })).toBe('unchanged');
    expect(compare({ ...one, note: 'Revised tip' })).toBe('changed');
    expect(compare({ ...one, recall: { ...recall, answer: 'At the window.' } })).toBe('changed');
    expect(compare({ ...one, markdown: '    ' + one.markdown })).toBe('changed');
  });

  it('matches renamed or rewritten lessons and treats a new title and text as a different lesson', () => {
    const incoming = [{ title: 'Start', markdown: one.markdown }, { ...two, markdown: 'Count the books.' },
      { title: 'Handover', markdown: 'Leave the cart here.' }];
    const diff = compareLessons([one, two, three], incoming);
    expect(diff.lessons.map(row => [row.kind, row.from])).toEqual([['changed', 0], ['changed', 1], ['new', undefined]]);
    expect(diff.removed).toEqual([2]);
  });

  it('reserves exact matches across duplicate headings and repeated pages before pairing edits', () => {
    const old = [one, { ...one, note: 'Second time' }, { ...one, markdown: 'Another step' }];
    const diff = compareLessons(old, [{ ...one, markdown: 'Revised' }, ...old.slice(1)]);
    expect(diff.lessons.map(row => [row.kind, row.from])).toEqual([['changed', 0], ['unchanged', 1], ['unchanged', 2]]);
    expect(diff.removed).toEqual([]);
  });

  it('distinguishes a relative order change from an insertion or removal', () => {
    const old = [one, two, three];
    expect(compareLessons(old, [two, three]).lessons.map(row => row.kind)).toEqual(['unchanged', 'unchanged']);
    expect(compareLessons([one, three], old).lessons.map(row => row.kind)).toEqual(['unchanged', 'new', 'unchanged']);
    const diff = compareLessons(old, [two, one, three]);
    expect(diff.lessons.map(row => row.reordered)).toEqual([true, true, false]);
    expect(diff.lessons.map(row => row.kind)).toEqual(['changed', 'changed', 'unchanged']);
  });

  it('finds one short changed span in long text without splitting a surrogate pair', () => {
    const lead = 'A'.repeat(100000), tail = 'B'.repeat(99998);
    const change = changedPassage(lead + '𐐀' + tail, lead + '𐐁' + tail);
    expect(change).toEqual({ lead: '…' + 'A'.repeat(90), before: '𐐀', after: '𐐁', tail: 'B'.repeat(90) + '…' });
    expect(changedPassage('all', 'small')).toEqual({ lead: '', before: '', after: 'sm', tail: 'all' });
  });

  it('keeps the new path name distinct and within the import limit', () => {
    expect(refresherTitle('Desk', ['Desk (REFRESHER)'])).toBe('Desk (refresher 2)');
    expect(refresherTitle('A'.repeat(160), [])).toHaveLength(160);
  });
});
