import { expect, it } from 'vitest';
import { practiceCards, resumedPractice } from './sourceRound';

const id = '10000000-0000-4000-8000-000000000001';
const sourceId = '10000000-0000-4000-8000-000000000002';
const book = { kind: 'notebook' as const, id, title: 'Desk' };
const page = { kind: 'page' as const, id, title: 'Returns' };
const cue = { before: 'Scan the ', word: 'barcode', after: ' on the book.' };
const entry = { ...cue, source: { ...book, sourceId, source: 'Counter', locator: 'p. 3' } };

it('practice links use only the selected workspace, current edition and exact notebook source', () => {
  const edition = '/app/space/' + id + '/paths?path=' + sourceId + '&edition=' + id;
  const cards = practiceCards(id, [entry, { ...cue, source: { ...page, edition } }], [book, page]);
  expect(cards).toEqual([
    { ...cue, label: 'Counter · p. 3', to: '/app/space/' + id + '/notebook/' + id + '?source=' + sourceId },
    { ...cue, label: page.title, to: edition },
  ]);
  expect(practiceCards(id, [], [page])).toEqual([]);
});

it('malformed practice cannot change source, move to another workspace or become a larger round', () => {
  expect(practiceCards(id, [entry], [page])).toBeUndefined();
  expect(practiceCards(id, Array(6).fill(entry), [book])).toBeUndefined();
  expect(practiceCards(id, [{ ...entry, word: '<img>' }], [book])).toBeUndefined();
  for (const source of [book, { ...page, sourceId }, { ...page, edition: 'https://example.test' },
    { ...entry.source, sourceId: '../other' }, { ...book, id: sourceId, sourceId }]) {
    expect(practiceCards(id, [{ ...cue, source }], [page, book])).toBeUndefined();
  }
});

it('a resumed round keeps the exact order and rejects duplicate, missing or substituted cards', () => {
  const raw = { cards: [entry, { ...cue, source: page }], sources: [book, page], remaining: [1, 0] };
  const saved = resumedPractice(id, raw);
  expect(saved?.remaining).toEqual([1, 0]);
  expect(saved?.cards[saved.remaining[0]].label).toBe('Returns');
  for (const remaining of [[], [1, 1], [0, 2], [-1], [0.5], ['1']])
    expect(resumedPractice(id, { ...raw, remaining })).toBeUndefined();
  expect(resumedPractice(id, { ...raw, sources: [page] })).toBeUndefined();
  expect(resumedPractice(id, { ...raw, sources: undefined })).toBeUndefined();
});

it('opens the exact indexed paragraph and rejects a substituted passage in a task brief', () => {
  const chunkId = '30000000-0000-4000-8000-000000000003';
  const source = { ...entry.source, chunkId };
  const card = { ...entry, source };
  expect(practiceCards(id, [card], [source])?.[0].to).toBe(
    '/app/space/' + id + '/notebook/' + id + '?source=' + sourceId + '&chunk=' + chunkId);
  for (const other of [{ ...source, chunkId: sourceId }, { ...source, sourceId: id }, { ...source, chunkId: '#other' }])
    expect(practiceCards(id, [{ ...card, source: other }], [source])).toBeUndefined();
  expect(practiceCards(id, [{ ...card, source: { ...page, chunkId } }], [page])).toBeUndefined();
});
