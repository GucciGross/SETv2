import { afterEach, expect, it, vi } from 'vitest';
import { captureTitle, restoreCapture, storeCapture } from './capture';

afterEach(() => vi.unstubAllGlobals());

it('names a capture from its first line without breaking a character pair', () => {
  expect(captureTitle('\n## Field notes\nEast row')).toBe('Field notes');
  expect(captureTitle('\t A\tB \nC')).toBe('A B');
  expect(captureTitle('a'.repeat(78) + '𐐒ab')).toBe('a'.repeat(78) + '𐐒…');
  expect(captureTitle('  ')).toBe('Quick note');
});

it('restores the original destination on an ambiguous reply and scopes drafts per member and workspace', () => {
  const data = new Map<string, string>();
  vi.stubGlobal('sessionStorage', {
    getItem: (k: string) => data.get(k),
    setItem: (k: string, v: string) => data.set(k, v),
    removeItem: (k: string) => data.delete(k),
  });
  const draft = { text: 'East row', attempt: { requestId: 'first', inbox: null, time: '08:15' } };
  expect(storeCapture('a:one', draft)).toBe(true);
  expect(restoreCapture('a:one')).toEqual(draft);
  expect(restoreCapture('a:two')).toEqual({ text: '' });
  expect(restoreCapture('b:one')).toEqual({ text: '' });
  storeCapture('a:one');
  expect(data.size).toBe(0);
});

it('reports storage failure and never invents a shared destination', () => {
  vi.stubGlobal('sessionStorage', undefined);
  expect(storeCapture('a', { text: 'Local' })).toBe(false);
  expect(restoreCapture('a')).toEqual({ text: '' });
});
