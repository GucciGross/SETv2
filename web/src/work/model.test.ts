import { expect, it } from 'vitest';
import {
  all,
  allowedMoves,
  blank,
  diff,
  editFields,
  filterIssues,
  sourceKey,
  type Card,
  type Ref,
} from './model';

const card: Card = {
  ...blank(),
  id: 'task',
  title: 'Check trail',
  project: 'Park',
  milestone: 'June',
  assigneeName: 'Sam',
  assignee: { kind: 'person', id: 'sam' },
  version: 2,
  updatedAt: '2026-05-15T13:00:00Z',
  blockedBy: [],
  handoffState: null,
  decision: null,
  labels: ['Water'],
  due: '2026-06-01',
};

it('keeps server receipts and unrelated fields out of a partial edit', () => {
  const original = { ...blank(), ...card, handoffId: 'handoff' };
  const next = editFields(original);
  expect(next).not.toHaveProperty('handoffId');
  expect(next).not.toHaveProperty('decision');
  expect(diff(original, { ...next, labels: [...next.labels], due: null })).toEqual({ due: null });
});

it('uses the same intersection of filters for a board and a list', () => {
  const agent: Card = { ...card, id: 'second', assignee: { kind: 'agent', id: 'agent' }, blockedBy: ['task'] };
  const done: Card = { ...card, id: 'third', state: 'done' };
  const items = [card, agent, done];
  const filters = { ...all(), query: ' park ', label: 'Water', milestone: 'June' };
  expect(filterIssues(items, { ...filters, scope: 'mine', due: 'late' }, 'sam', '2026-06-02')).toEqual([card]);
  expect(filterIssues(items, { ...filters, scope: 'blocked', due: 'today' }, 'sam', '2026-06-01')).toEqual([
    agent,
  ]);
  expect(filterIssues(items, { ...filters, due: 'late' }, 'sam', '2026-06-01')).toEqual([]);
  expect(items).toEqual([card, agent, done]);
});

it('cannot drag a review into done, skip a dependency or sign for an agent', () => {
  expect(allowedMoves({ ...card, state: 'review' })).toEqual([]);
  expect(allowedMoves({ ...card, state: 'done' })).toEqual(['active']);
  expect(allowedMoves({ ...card, blockedBy: ['pending'] })).not.toContain('done');
  expect(allowedMoves({ ...card, assignee: { kind: 'agent', id: 'worker' } })).not.toContain('done');
  expect(allowedMoves(card)).not.toContain('review');
  expect(allowedMoves(card)).toContain('done');
});

it('distinguishes a whole page from its first checkbox and preserves identity across revisions', () => {
  const page: Ref = { kind: 'page', id: 'page', revision: 'v1', releaseId: null };
  expect(sourceKey(page)).not.toBe(sourceKey({ ...page, task: 0 }));
  expect(sourceKey(page)).toBe(sourceKey({ ...page, releaseId: 'release', revision: 'v2' }));
});
