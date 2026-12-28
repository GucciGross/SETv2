import { describe, expect, it } from 'vitest';
import { learningLabel, matchesShortcut, searchDestination, searchResults, tagOptions, workspaceResults } from './workspaceSearch';

const path = '10000000-0000-4000-8000-000000000001';
const page = '20000000-0000-4000-8000-000000000002';
const edition = '30000000-0000-4000-8000-000000000003';
const course = {
  kind: 'course' as const, id: path, title: 'Shift handover', done: 0, total: 3,
  nextPageId: page, nextIndex: 0, nextPageTitle: 'Open the desk',
};
const frozen = { kind: 'edition' as const, id: edition, pathId: path, title: 'Desk basics', number: 3, done: 1, total: 2 };
const content = { pages: [{ id: page, title: 'Open the desk' }], notebooks: [] };

describe('workspace shortcuts', () => {
  it('links approved tag matches to the edition and keeps tag suggestions separate from pages', () => {
    const response = { pages: [{ id: page, title: 'Desk', approved: { pathId: path, editionId: edition } }],
      notebooks: [], tags: [{ tag: 'north desk', count: 2 }] };
    const items = searchResults(response);
    expect(items).toHaveLength(1);
    expect(searchDestination('s', items[0])).toBe(`/app/space/s/paths?path=${path}&edition=${edition}`);
    expect(tagOptions(response)).toEqual([{ kind: 'tag', id: 'north desk', title: '#north desk', count: 2 }]);
    expect(() => searchResults({ ...response, pages: [{ id: page, title: 'Door', approved: { pathId: 'bad', editionId: edition } }] })).toThrow();
  });
  it('matches labels and everyday names in either order', () => {
    expect(matchesShortcut('TOUR', 'Quick guide and tour')).toBe(true);
    expect(matchesShortcut('  bot  name ', 'Customize bot', 'change name')).toBe(true);
    expect(matchesShortcut('key api', 'Create a Content API key')).toBe(true);
    expect(matchesShortcut('wall', 'Quick guide and tour', 'walkthrough')).toBe(false);
    expect(matchesShortcut('p', 'Settings', 'preferences')).toBe(false);
  });
});

describe('personal search results', () => {
  it('opens a named source or its matching passage without changing tool results', () => {
    const source = { id: page, title: 'Desk checklist', notebookId: path, notebookTitle: 'Intake', chunkId: null };
    const response = { ...content, sources: [source, { ...source, chunkId: edition }] };
    const [, match, passage] = searchResults(response);
    expect(searchDestination('s', match)).toBe(`/app/space/s/notebook/${path}?source=${page}`);
    expect(searchDestination('s', passage)).toBe(`/app/space/s/notebook/${path}?source=${page}&chunk=${edition}`);
    expect(workspaceResults.parse(response)).toEqual(searchResults(content));
    expect(() => searchResults({ ...content, sources: [{ ...source, notebookId: '../elsewhere' }] })).toThrow();
  });

  it('keeps web-only learning matches out of restored tool results', () => {
    const response = { ...content, learning: [course, frozen] };
    expect(searchResults(response).map(item => item.kind)).toEqual(['course', 'edition', 'page']);
    expect(workspaceResults.parse(response)).toEqual(searchResults(content));
    expect(() => searchResults({ ...content, learning: [{ ...course, nextIndex: -1 }] })).toThrow();
    expect(() => searchResults({ ...content, learning: [{ ...course, nextPageId: '../elsewhere' }] })).toThrow();
  });

  it('distinguishes the first lesson, a repeated page, a finished path and a frozen edition', () => {
    expect(searchDestination('s', course)).toBe(`/app/space/s/page/${page}?path=${path}&step=0`);
    expect(learningLabel(course)).toBe('Start lesson 1 · Open the desk');
    const next = { ...course, done: 1, nextIndex: 1 };
    expect(searchDestination('s', next)).toBe(`/app/space/s/page/${page}?path=${path}&step=1`);
    expect(learningLabel(next)).toBe('Resume lesson 2 · Open the desk');
    const finished = { ...course, done: 3, nextPageId: null, nextIndex: null };
    expect(searchDestination('s', finished)).toBe(`/app/space/s/paths#${path}`);
    expect(learningLabel(finished)).toMatch(/Completed/);
    expect(learningLabel({ ...finished, done: 1 })).toBe('View learning path');
    expect(searchDestination('s', frozen)).toBe(`/app/space/s/paths?path=${path}&edition=${edition}`);
    expect(learningLabel(frozen)).toBe('Edition 3 · 1 of 2 complete');
  });
});
