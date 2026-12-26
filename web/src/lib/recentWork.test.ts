import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { readRecent, recentKey, recentLinks, rememberVisit, saveRecent } from './recentWork';
import { notebookAccess } from './notebookAccess';

const key = recentKey('reader', 'library');
const id = (n: number) => '12340000-1111-4000-8000-00000000000' + n;
let data: Map<string, string>;

beforeEach(() => {
  data = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => data.set(k, v),
    removeItem: (k: string) => data.delete(k),
  });
});
afterEach(() => { vi.unstubAllGlobals(); });

it('keeps five IDs, moves a reopened item to the front and separates accounts and workspaces', () => {
  for (let i = 0; i < 6; i++) rememberVisit(key, i % 2 ? 'page' : 'notebook', id(i));
  rememberVisit(key, 'page', id(3));
  rememberVisit(key, 'page', id(3));
  expect(readRecent(key)).toEqual([3, 5, 4, 2, 1].map(n => (n % 2 ? 'page/' : 'notebook/') + id(n)));
  expect(readRecent(recentKey('member', 'library'))).toEqual([]);
  expect(readRecent(recentKey('reader', 'personal'))).toEqual([]);
  expect(data.size).toBe(1);
});

it('uses current titles and hides missing items and IDs in the wrong collection', () => {
  rememberVisit(key, 'page', id(1));
  rememberVisit(key, 'notebook', id(2));
  const list = readRecent(key);
  const renamed = { id: id(1), title: 'Updated' };
  expect(recentLinks(list, [renamed], [])).toEqual([{ route: 'page/' + id(1), title: 'Updated', kind: 'page' }]);
  expect(recentLinks(list, [], [renamed])).toEqual([]);
  expect(recentLinks(list, [], [{ id: id(2), title: '' }])[0].title).toBe('Untitled');
  expect(data.get(key)).not.toContain('Updated');
});

it('rejects stored links, query strings, unexpected kinds and oversized values', () => {
  data.set(key, ['page/' + id(1) + '?path=x', 'draft/' + id(2), 'https://example.invalid', '../page/' + id(3)].join(','));
  expect(readRecent(key)).toEqual([]);
  rememberVisit(key, 'page', 'not/an/id');
  expect(readRecent(key)).toEqual([]);
  data.set(key, 'page/' + id(1) + ',' + 'x'.repeat(501));
  expect(readRecent(key)).toEqual([]);
});

it('clears when paused and stays off until enabled, including visits from another tab', () => {
  rememberVisit(key, 'notebook', id(1));
  expect(saveRecent(key, 'paused')).toBe(true);
  rememberVisit(key, 'page', id(2));
  expect(readRecent(key)).toBe('paused');
  expect(recentLinks('paused', [], [])).toEqual([]);
  expect(saveRecent(key, [])).toBe(true);
  expect(data.size).toBe(0);
  rememberVisit(key, 'notebook', id(3));
  expect(readRecent(key)).toEqual(['notebook/' + id(3)]);
});

it('leaves navigation available when browser storage is disabled', () => {
  vi.stubGlobal('localStorage', { getItem() { throw Error(); }, setItem() { throw Error(); } });
  expect(readRecent(key)).toBe('unavailable');
  expect(saveRecent(key, 'paused')).toBe(false);
  expect(() => rememberVisit(key, 'notebook', id(3))).not.toThrow();
});

it('separates notebook, subject, source, generation and chat permissions', () => {
  const space = { id: 'lab', icon: '', kind: 'team', name: 'Lab', role: 'viewer', permissions: ['sources'] };
  expect(notebookAccess(space)).toEqual({ notebooks: false, subjects: false, sources: true, h5p: false, generate: false, chat: false });
  expect(notebookAccess({ ...space, permissions: ['subjects', 'notebooks', 'aiUse'] }))
    .toEqual({ notebooks: true, subjects: true, sources: false, h5p: false, generate: false, chat: true });
  expect(notebookAccess({ ...space, permissions: ['h5p'] })).toMatchObject({ sources: false, h5p: true });
  expect(notebookAccess({ ...space, role: 'editor' }).generate).toBe(true);
  expect(notebookAccess({ ...space, role: 'owner' }).chat).toBe(true);
  expect(notebookAccess().notebooks).toBe(false);
});
