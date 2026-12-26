import { describe, expect, it } from 'vitest';
import { checkedList, listKeys, listRefs, savedLists, listQuestion, readingQuery, reuseSources, sourceShortcut } from './readingList';
import type { QuestionSource } from './sourceQuestion';

const page = { kind: 'page', id: '11111111-1111-4111-8111-111111111111', title: 'Private title' } as const;
const book = { kind: 'notebook', id: '22222222-2222-4222-8222-222222222222', title: 'Draft name' } as const;
const refs: QuestionSource[] = [page, book];
const options = { copilot: 'setup', mcp: 'enabled', clients: ['My installation'], sources: [
  { ...page, approved: true }, { ...book, readySources: 2 },
] };

describe('Saved lists', () => {
  const list = { id: page.id, name: 'First shift', refs: listRefs(refs) };
  it('sends references only and keeps gaps in the original order', () => {
    expect(list.refs).toEqual([{ kind: 'page', id: page.id }, { kind: 'notebook', id: book.id }]);
    const { lists } = savedLists.parse({ revision: 3, lists: [{ ...list, refs: [
      { kind: 'notebook', unavailable: true }, list.refs[0], { kind: 'page', unavailable: true },
    ] }] });
    expect(listKeys(lists[0])).toEqual(['unavailable:0', 'page:' + page.id, 'unavailable:2']);
  });

  it('rejects damaged or expanded selections, prompts and ambiguous identifiers', () => {
    for (const lists of [[list, list], [{ ...list, refs }], [{ ...list, refs: [] }], [{ ...list, topic: 'private' }],
      [{ ...list, refs: [list.refs[1], list.refs[1]] }], [{ ...list, refs: [{ kind: 'notebook', id: book.id, unavailable: true }] }]])
      expect(savedLists.safeParse({ revision: 2, lists }).success).toBe(false);
  });
});

describe('Multi-source handoff', () => {
  it('reuses only the installation ID and the complete, ordered selection', () => {
    const agent = '33333333-3333-4333-8333-333333333333';
    const shortcut = reuseSources(agent, [book, { ...page, edition: '/private-link' }]);
    expect(shortcut).toEqual({
      questionAgent: agent, questionKinds: ['notebook', 'page'],
      questionSources: [{ kind: 'notebook', id: book.id }, { kind: 'page', id: page.id }],
    });
    expect(reuseSources(agent, [{ ...page, changed: true }, book])).toBeUndefined();
    expect(reuseSources(agent, [page, { kind: 'notebook', unavailable: true }])).toBeUndefined();
    expect(reuseSources(agent, [page, page])).toBeUndefined();
    expect(reuseSources(undefined, refs)).toBeUndefined();
    expect(reuseSources('not an installation', refs)).toBeUndefined();
    expect(reuseSources(agent, [])).toBeUndefined();
    expect(reuseSources(agent, [{ ...page, id: 'outside' }])).toBeUndefined();
    expect(sourceShortcut.safeParse({ ...shortcut, questionKinds: ['page'] }).success).toBe(false);
  });

  it('excludes source text, titles and installation names from the prompt and preview request', () => {
    const list = checkedList(refs, options);
    const prompt = listQuestion(list, 'compare', 'Which test?');
    expect(prompt).toContain('read_page with ref "' + page.id + '"');
    expect(prompt).toContain('search_knowledge with notebookId "' + book.id + '"');
    expect(prompt).toContain('approved edition link');
    expect(prompt).toContain('Which test?');
    expect(prompt + readingQuery('space', refs)).not.toMatch(/Private title|Draft name|My installation/);
    expect(readingQuery('space', refs)).not.toContain('Which test');
  });
  it('keeps assignment instructions separate from read-only questions', () => {
    const agents = [{ id: page.id, name: 'Studio helper', token: 'never-used' }];
    const list = checkedList(refs, { ...options, assignees: agents });
    expect(list?.assignees).toEqual([{ id: page.id, name: 'Studio helper' }]);
    const task = listQuestion(list, 'summary', 'Which test?', true);
    expect(task).toContain('Reply in this SET handoff with citations.');
    expect(task).not.toMatch(/read-only task|mark work complete|Studio helper|Private title|Draft name/);
    expect(listQuestion(list, 'summary', 'Which test?')).toContain('read-only task');
    expect(checkedList(refs, { ...options, assignees: [{ id: '../x', name: 'x' }] })).toBeUndefined();
  });

  it('blocks partial, stale and duplicate confirmations or unindexed notebooks', () => {
    expect(checkedList([page], options)).toBeUndefined();
    expect(checkedList([book, page], options)).toBeUndefined();
    expect(checkedList([page, page], { ...options, sources: [options.sources[0], options.sources[0]] })).toBeUndefined();
    expect(listQuestion(checkedList(refs, options), 'summary', '')).toBe('');
    expect(listQuestion(checkedList(refs, options), 'summary', 'a'.repeat(601))).toBe('');
    const empty = { ...options, sources: [options.sources[0], { ...book, readySources: 0 }] };
    expect(listQuestion(checkedList(refs, empty), 'checklist', 'Review')).toBe('');
  });
});
