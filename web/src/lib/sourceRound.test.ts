import { expect, it } from 'vitest';
import { practiceCards } from './sourceRound';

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
