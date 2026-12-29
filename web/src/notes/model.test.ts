import { describe, expect, it } from 'vitest';
import { emptyNote, indexNotes, missingNote, patch, sourceLinks, type Entry } from './model';
import { backToSurface, rememberVisit, surfaceFor } from '../lib/surfaces';
import { mdToDoc } from '../lib/markdown';

const entry = (
  id: string,
  title: string,
  folder = '',
  aliases: string[] = [],
  targets: string[] = [],
): Entry => ({ ...emptyNote(), id, title, folder, aliases, targets, preview: '', delegated: false });

describe('personal library', () => {
  it('keeps suggested tags separate from links and resolves a missing title in context', () => {
    const tagged = (key: string, targets: string[] = []) => ({
      ...entry(key, key, '', [], targets),
      tags: ['plant'],
    });
    const graph = indexNotes([
      tagged('map', ['guide']),
      tagged('orchard', ['map']),
      tagged('guide'),
      tagged('botany'),
    ]);
    expect(graph.suggestions('map').map((r) => r.note.id)).toEqual(['botany']);
    expect(missingNote('Flora.md#roots', 'Field')).toMatchObject({ title: 'Flora', folder: 'Field' });
    expect(missingNote('Guide/Plan', 'Field')).toMatchObject({ title: 'Plan', folder: 'Guide' });
    expect(missingNote('note:' + crypto.randomUUID(), 'Field')).toBeUndefined();
    expect(missingNote('../Plan', 'Field')).toBeUndefined();
  });
  it('lists explicit web references only and never treats examples as sources', () => {
    const link = '[Field guide](https://example.test/trees)';
    const markdown = [link, link, '[No](file:///tmp/test)', '`[Code](https://example.test/code)`'].join('\n\n');
    expect(sourceLinks({ markdown, content: null })).toEqual([
      { href: 'https://example.test/trees', name: 'Field guide', host: 'example.test' },
    ]);
  });
  it('return paths retain selection per member, workspace and surface without copying actions', () => {
    const page = crypto.randomUUID(),
      note = crypto.randomUUID();
    rememberVisit('author', 'first', 'page/' + page);
    rememberVisit('author', 'first', 'notes/' + note);
    rememberVisit('author', 'first', 'notes/new');
    rememberVisit('author', 'first', 'settings');
    expect(backToSurface('author', 'first', 'set')).toBe('/app/space/first/page/' + page);
    expect(backToSurface('author', 'first', 'notes')).toBe('/app/space/first/notes/' + note);
    expect(backToSurface('author', 'second', 'notes')).toBe('/app/space/second/notes');
    expect(backToSurface('learner', 'first', 'notes')).toBe('/app/space/first/notes');
    expect(surfaceFor('notebooks')).toBe('set');
  });
  it('returns to the same learning material without carrying searches, briefs or setup actions', () => {
    const space = crypto.randomUUID();
    const root = '/app/space/' + space + '/';
    const id = crypto.randomUUID();
    const second = crypto.randomUUID();
    for (const [path, suffix, wanted] of [
      ['tasks', '?release=' + id + '&search=personal', '?release=' + id],
      ['paths', '?path=' + id + '&edition=' + second, '?path=' + id + '&edition=' + second],
      ['page/' + id, '?path=' + second + '&step=3', '?path=' + second + '&step=3'],
      ['notebook/' + id + '/deck/' + second, '?token=test', ''],
      ['notebook/' + id, '?source=' + second + '&q=personal', '?source=' + second],
      ['tasks', '?brief=1', ''],
      ['inbox', '?view=agents&new=1&connection=' + id, ''],
      ['research', '?q=personal', ''],
    ]) {
      rememberVisit('reader', space, path, suffix);
      rememberVisit('reader', space, 'notes');
      expect(backToSurface('reader', space, 'set')).toBe(root + path + wanted);
      expect(backToSurface('other', space, 'set')).toBe('/app/space/' + space);
    }
  });
  it('resolves moves, ignores ambiguous backlinks and prefers a sibling', () => {
    const a = entry('a', 'Observations', 'Park', ['Field/Journal']);
    const b = entry('b', 'Observations', 'Garden');
    const sibling = entry('c', 'Spring', 'Park', [], ['observations']);
    const other = entry('d', 'March', '', [], ['observations']);
    const old = entry('e', 'Old', '', [], ['field/journal']);
    const graph = indexNotes([a, b, sibling, other, old]);
    expect(graph.find('Observations#pollen', 'Park')).toEqual([a]);
    expect(graph.find('Observations', '')).toEqual([a, b]);
    expect(graph.backlinks(a.id)).toEqual([sibling, old]);
    expect(graph.backlinks(b.id)).toEqual([]);
  });
  it('submits only touched fields, clearing stale formatting on a Markdown edit', () => {
    const n = { ...emptyNote(), title: 'Field', markdown: 'Map' };
    expect(patch(n, { ...n, tags: ['spring'] })).toEqual({ tags: ['spring'] });
    expect(patch(n, { ...n, markdown: '' })).toEqual({ markdown: '', content: null });
    expect(mdToDoc('![Plot](my plot.png)').content?.[0]?.content?.[0]?.attrs?.src).toBe('my plot.png');
  });
});
