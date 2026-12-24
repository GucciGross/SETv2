import { describe, expect, it } from 'vitest';
import { checkedList, listQuestion, readingQuery } from './readingList';
import type { QuestionSource } from './sourceQuestion';

const page = { kind: 'page', id: '11111111-1111-4111-8111-111111111111', title: 'Private title' } as const;
const book = { kind: 'notebook', id: '22222222-2222-4222-8222-222222222222', title: 'Draft name' } as const;
const refs: QuestionSource[] = [page, book];
const options = { copilot: 'setup', mcp: 'enabled', clients: ['My installation'], sources: [
  { ...page, approved: true }, { ...book, readySources: 2 },
] };

describe('Multi-source handoff', () => {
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
