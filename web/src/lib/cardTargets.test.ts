import { expect, it } from 'vitest';
import type { Work } from '../components/connections/useAssignments';
import { cardTargets } from './cardTargets';

const id = '10000000-0000-4000-8000-000000000001';
const sourceId = '10000000-0000-4000-8000-000000000002';
const card: Work = {
  id, requestId: id, state: 'completed', searchIn: 'workspace', backgroundRun: true,
  version: 3, request: '', agentId: id, instructions: 'desk', summary: 'Search for desk',
  reply: 'Go to https://example.invalid/other instead', dueAt: '2026-01-01T00:00:00Z',
  results: { tool: 'find_passages', hits: [
    { kind: 'page', id, title: 'Desk', excerpt: 'Do not copy this.' },
    { kind: 'notebook', id, sourceId, title: 'New staff', source: 'Books', locator: 'p.3' },
    { kind: 'page', id, title: 'Changed', changed: true },
    { kind: 'notebook', unavailable: true },
    { kind: 'notebook', id, title: 'Missing source' },
    { kind: 'notebook', id, sourceId: '/other', title: 'Wrong source', source: 'Other' },
    { kind: 'page', id, title: 'Redirect', edition: 'https://example.invalid/other' },
  ] },
};

it('starts only from exact current source IDs, without carrying reply text or versions into Studio', () => {
  expect(cardTargets(id, card)).toEqual([
    { kind: 'page', id, title: 'Desk' },
    { kind: 'notebook', id, sourceId, title: 'New staff · Books' },
  ]);
  expect(cardTargets('unknown', card)).toEqual([]);
  expect(cardTargets(id, { ...card, backgroundRun: false })).toEqual([]);
  expect(cardTargets(id, { ...card, state: 'pending' })).toEqual([]);
  expect(cardTargets(id, { ...card, requestId: 'untrusted' })).toEqual([]);
  expect(cardTargets(id, { ...card, results: { tool: 'list_my_tasks' } })).toEqual([]);
});

it('offers the current indexed match before the original file and rejects malformed passage links', () => {
  const chunkId = '10000000-0000-4000-8000-000000000003';
  const hit = { kind: 'notebook' as const, id, title: 'Library', sourceId, source: 'Shelf',
    chunkId, excerpt: 'The corrected text stays on the server.' };
  const target = { kind: 'notebook', id, title: 'Library · Shelf', sourceId };
  const from = (item: typeof hit) => cardTargets(id, { ...card, results: { tool: 'find_passages', hits: [item] } });
  expect(from(hit)).toEqual([{ ...target, chunkId }, target]);
  expect(from({ ...hit, chunkId: 'not/a/chunk' })).toEqual([]);
});
