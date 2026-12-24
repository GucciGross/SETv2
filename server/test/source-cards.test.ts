import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { cardSourceSchema, sourceCardsSchema, suggestCards } from '../src/h5p/sourceCards.js';
import { deckParameters } from '../src/h5p/from-deck.js';

test('card review uses explicit pairs and never cuts a long answer in half', () => {
  assert.deepEqual(suggestCards('Desk', '# Desk\nQ: When?\r\n\r\nA: Friday\nQ: Who?\nA: Lee'), [
    { question: 'When?', answer: 'Friday' }, { question: 'Who?', answer: 'Lee' },
  ]);
  assert.equal(suggestCards('Desk', 'a'.repeat(1001))[0].answer, '');
  assert.equal(suggestCards('Desk', 'Q: Which?\nA: Green\n'.repeat(14)).length, 12);
});

test('strict source and card shapes prevent mixed destinations and client-supplied attribution', () => {
  const source = { kind: 'page', id: randomUUID() };
  const input = { requestId: randomUUID(), source, revision: 'a'.repeat(64), title: 'Desk', cards: suggestCards('Desk', 'Check the log.') };
  assert.ok(sourceCardsSchema.safeParse(input).success);
  assert.ok(!cardSourceSchema.safeParse({ ...source, sourceId: randomUUID() }).success);
  assert.ok(!cardSourceSchema.safeParse({ ...source, kind: 'notebook' }).success);
  assert.ok(!sourceCardsSchema.safeParse({ ...input, releaseId: randomUUID() }).success);
  assert.ok(!sourceCardsSchema.safeParse({ ...input, cards: [{ question: ' ', answer: 'yes' }] }).success);
  assert.throws(() => deckParameters({ kind: 'flashcards', title: 'Desk', items: input }, []), /Install H5P.Dialogcards/);
});
