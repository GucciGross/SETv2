import { expect, it } from 'vitest';
import { notebookEvidence, pageEvidence } from './copilotEvidence';

const spaceId = '10000000-0000-4000-8000-000000000001';
const id = '20000000-0000-4000-8000-000000000002';
const sourceId = '30000000-0000-4000-8000-000000000003';
const base = '/app/space/' + spaceId;
const page = { spaceId, id, title: 'Hold policy' };

it('restricts page references to the current workspace and uses verified edition routes for approved guidance', () => {
  const url = base + '/paths?path=' + id + '&edition=' + sourceId;
  const approved = { ...page, releaseId: sourceId, url };
  expect(pageEvidence(spaceId, page)?.url).toBe(base + '/page/' + id);
  expect(pageEvidence(spaceId, approved)?.url).toBe(url);
  expect(pageEvidence(id, approved)).toBeUndefined();
  expect(pageEvidence(spaceId, { ...page, superseded: true })?.url).toBeNull();
  for (const address of [null, 'https://example.invalid/', url + '&token=value', url.replace(spaceId, id),
    base + '/page/' + id, base + '/paths?path=invalid']) {
    expect(pageEvidence(spaceId, { ...approved, url: address })?.url).toBeNull();
  }
  expect(pageEvidence(spaceId, { ...page, spaceId: undefined })?.url).toBeNull();
});

it('builds a local notebook reference from three validated IDs and never follows an arbitrary agent URL', () => {
  const hit = { sourceId, source: 'Desk notes', page: 'p. 2', heading: 'Returns', excerpt: 'Check the tray.', url: '//example.invalid/' };
  const result = { spaceId, notebookId: id, hits: [hit] };
  expect(notebookEvidence(spaceId, result)).toEqual([{
    source: hit.source, passages: [{ location: 'p. 2 · Returns', excerpt: 'Check the tray.' }],
    url: base + '/notebook/' + id + '?source=' + sourceId,
  }]);
  expect(notebookEvidence(id, result)).toBeUndefined();
  expect(notebookEvidence(spaceId, { ...result, notebookId: '../another' })).toBeUndefined();
  expect(notebookEvidence(spaceId, { ...result, hits: [{ ...hit, sourceId: '?other' }] })).toBeUndefined();
  expect(notebookEvidence(spaceId, { hits: [hit] })?.[0].url).toBeNull();
  expect(notebookEvidence(spaceId, { results: [{ source_title: 'Archive', text: 'Earlier' }] })?.[0])
    .toMatchObject({ source: 'Archive', passages: [{ excerpt: 'Earlier' }], url: null });
  const second = { ...hit, heading: 'Closing', excerpt: '## Closing\n\nLock up.' };
  const grouped = notebookEvidence(spaceId, { ...result, hits: [hit, second, { ...hit, sourceId: id }] });
  expect(grouped).toHaveLength(2);
  expect(grouped?.[0].passages[1]).toEqual({ location: 'p. 2 · Closing', excerpt: 'Lock up.' });
  expect(notebookEvidence(spaceId, { hits: [hit, second] })).toHaveLength(2);
  expect(notebookEvidence(spaceId, { hits: [] })).toEqual([]);
  expect(notebookEvidence(spaceId, { hits: 'unexpected' })).toBeUndefined();
});
