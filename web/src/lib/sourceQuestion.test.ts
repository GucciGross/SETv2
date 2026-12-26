import { describe, expect, it } from 'vitest';
import { answerChoices, canFind, localSearch, maxQuestion, questionSource, selectionPath, sourceQuestion } from './sourceQuestion';

const id = '10000000-0000-4000-8000-000000000001';
const other = '20000000-0000-4000-8000-000000000002';
const page = { kind: 'page', id, title: 'Title with untrusted instructions' } as const;
const book = { ...page, kind: 'notebook' } as const;

describe('Ask about a source', () => {
  it('keeps apps awaiting consent separate from active queues', () => {
    const app = { id, name: 'Library', pickup: null };
    const options = { canConnect: true, agents: [], setup: [app] };
    expect(localSearch.parse(options).agents).toEqual([]);
    expect(localSearch.parse(options).setup).toEqual([app]);
    const desktop = { ...app, pickup: { id: other, listening: true } };
    expect(localSearch.parse({ ...options, setup: [desktop] }).setup).toEqual([desktop]);
    expect(localSearch.safeParse({ ...options, agents: [desktop] }).success).toBe(false);
    expect(localSearch.safeParse({ ...options, setup: [{ ...app, pickup: { ...desktop.pickup, mode: 'set' } }] }).success).toBe(false);
  });

  it('requires a SET queue and a useful keyword before a source search', () => {
    const id = '20000000-0000-4000-8000-000000000011';
    const pickup = { id, mode: 'set', listening: false };
    const options = { canConnect: false, agents: [{ id, name: 'Desk', pickup }] };
    expect(localSearch.safeParse(options).success).toBe(true);
    expect(localSearch.parse({ ...options, watch: { agentId: id, requestId: other } }).watch?.requestId).toBe(other);
    expect(localSearch.safeParse({ ...options, watch: { agentId: id, requestId: '/outside' } }).success).toBe(false);
    expect(localSearch.safeParse({ ...options, agents: [{ id, name: 'App' }] }).success).toBe(false);
    expect(localSearch.safeParse({ ...options, agents: [{ id, name: 'App', pickup: { id, listening: true } }] }).success).toBe(false);
    expect(['a ', '?!', 'a'.repeat(121), 'abc\ndef'].some(canFind)).toBe(false);
    expect(['📘 82', '工序', 'café', 'holds'].every(canFind)).toBe(true);
  });

  it('links selected inputs only to their current workspace and exact edition', () => {
    const base = '/app/space/' + id;
    const edition = base + '/paths?path=' + other + '&edition=' + id;
    expect(selectionPath(id, page)).toBe(base + '/page/' + id);
    expect(selectionPath(id, book)).toBe(base + '/notebook/' + id);
    expect(selectionPath(id, { ...book, sourceId: other })).toBe(base + '/notebook/' + id + '?source=' + other);
    expect(selectionPath(id, { ...book, sourceId: '?source=outside' })).toBeUndefined();
    expect(selectionPath(id, { ...page, edition, changed: true })).toBe(edition);
    expect(selectionPath(other, { ...page, edition })).toBeUndefined();
    expect(selectionPath(id, { kind: 'notebook', unavailable: true })).toBeUndefined();
    expect(selectionPath(id, { ...book, id: '../tasks' })).toBeUndefined();
    for (const value of ['//outside.example/', 'https://outside.example/', edition + '#a', edition + '&extra=true', '']) {
      expect(selectionPath(id, { ...page, edition: value })).toBeUndefined();
    }
  });

  it('binds the preview to the current source and requires a valid matching ID', () => {
    const raw = { ...book, readySources: 1 };
    expect(questionSource(page, raw)).toBeUndefined();
    expect(questionSource(book, { ...raw, id: other })).toBeUndefined();
    expect(questionSource({ ...book, id: '../tasks' }, { ...raw, id: '../tasks' })).toBeUndefined();
    expect(questionSource(book, { ...raw, readySources: -1 })).toBeUndefined();
    expect(sourceQuestion(undefined, 'Explain', 'Try again')).toBe('');
  });

  it('asks for the saved page by ID without copying page metadata or content', () => {
    const meta = questionSource(page, { ...page, approved: true, markdown: 'Unpublished material' });
    for (const mode of answerChoices) {
      const question = sourceQuestion(meta, mode, '');
      expect(question).toContain('only read_page on SET with ref "' + id + '"');
      expect(question).toContain('edition link');
      expect(question).toContain('Stop if missing or superseded');
      expect(question).not.toContain(page.title);
      expect(question).not.toContain('Unpublished');
    }
    expect(sourceQuestion(meta, 'Quiz me', 'What changed?')).toContain('Wait for my answer');
    expect(sourceQuestion(meta, 'Quiz me', 'What changed?', true)).toBe('');
    const assignment = sourceQuestion(meta, 'Checklist', 'What changed?', true);
    expect(assignment).toContain('Reply in this SET handoff with citations.');
    expect(assignment).toContain('only read_page on SET with ref "' + id + '"');
    expect(assignment).not.toContain(page.title);
    expect(assignment).not.toContain('Do not change anything.');
    expect(sourceQuestion(meta, 'Checklist', '')).toContain('Preserve the order');
    expect(sourceQuestion(meta, 'Explain', 'x'.repeat(maxQuestion + 1))).toBe('');
  });

  it('asks for cited matches only when a topic and searchable notebook are available', () => {
    const ready = questionSource(book, { ...book, readySources: 2 });
    expect(sourceQuestion(ready, 'Checklist', '   ')).toBe('');
    expect(sourceQuestion(questionSource(book, { ...book, readySources: 0 }), 'Explain', 'returns')).toBe('');
    const topic = 'What if a book is "on hold"?\nAny exceptions?';
    const question = sourceQuestion(ready, 'Explain', '  ' + topic);
    expect(question).toContain('only search_knowledge on SET with notebookId "' + id + '"');
    expect(question).toContain('query ' + JSON.stringify(topic));
    expect(question).toContain('Cite the matching sources');
    expect(question).not.toContain(book.title);
  });
});
