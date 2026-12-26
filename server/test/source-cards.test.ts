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

test('ordinary prose becomes editable recall prompts with complete source answers', () => {
  const lines = ['Scan the barcode on the book.', 'Place the book in the returns tray.', 'Record any damage in the log.'];
  const cards = suggestCards('Returns', '# Returns\n' + lines.slice(0, 2).join(' ') + '\n## Repairs\n' + lines[2]);
  assert.deepEqual(cards.map(c => c.answer), lines);
  assert.equal(cards[0].question, 'Scan the _____ on the book.');
  assert.equal(cards[2].question, 'Repairs\nRecord any _____ in the log.');
  assert.deepEqual(suggestCards('Desk', lines[0] + '\n' + lines[0]), [cards[0]]);
  assert.deepEqual(suggestCards('Desk', 'Q: Where?\nA: Shelf\n\n' + lines[1]), [{ question: 'Where?', answer: 'Shelf' }]);
  const many = Array.from({ length: 25 }, (_, n) => 'Move the returns to shelf ' + (n + 1) + '.');
  assert.deepEqual(suggestCards('Shelf', many.join('\n')).map(c => c.answer), many.slice(0, 12));
});

test('ignore code, markup, incomplete excerpts and ambiguous cues', () => {
  const complete = 'Inspect the barcode on each book.';
  const conflict = ['Pick the yellow bin.', 'Pick the orange bin.'];
  const text = ['~~~', 'Q: Wrong?', 'A: Wrong', '~~~', '@[video](/api/files/abc)', ...conflict, complete,
    'A longer sentence is cut short right before the important'].join('\n');
  assert.deepEqual(suggestCards('Desk', text, true), [{ question: 'Inspect the _____ on each book.', answer: complete }]);
  assert.equal(suggestCards('Desk', 'Partial text without an end', true)[0].answer, '');
  assert.equal(suggestCards('Desk', 'Q: Where?\nA: In the', true)[0].answer, '');
  const linked = suggestCards('Desk', 'Inspect the [barcode](https://example.invalid/abc) on each book.');
  assert.equal(linked[0].answer, complete);
  assert.ok(!JSON.stringify(linked).includes('https:'));
});

test('strict source and card shapes prevent mixed destinations and client-supplied attribution', () => {
  const source = { kind: 'page', id: randomUUID() };
  const input = { requestId: randomUUID(), source, revision: 'a'.repeat(64), title: 'Desk', cards: suggestCards('Desk', 'Check the log.') };
  assert.ok(sourceCardsSchema.safeParse(input).success);
  assert.ok(!cardSourceSchema.safeParse({ ...source, sourceId: randomUUID() }).success);
  assert.ok(!cardSourceSchema.safeParse({ ...source, kind: 'notebook' }).success);
  assert.ok(!cardSourceSchema.safeParse({ ...source, chunkId: randomUUID() }).success);
  const chunk = { kind: 'notebook', id: source.id, sourceId: randomUUID(), chunkId: randomUUID() };
  assert.deepEqual(cardSourceSchema.parse(chunk), chunk);
  assert.ok(!cardSourceSchema.safeParse({ ...chunk, chunkId: '' }).success);
  assert.ok(!cardSourceSchema.safeParse({ ...chunk, sourceId: undefined }).success);
  assert.ok(!sourceCardsSchema.safeParse({ ...input, releaseId: randomUUID() }).success);
  assert.ok(!sourceCardsSchema.safeParse({ ...input, cards: [{ question: ' ', answer: 'yes' }] }).success);
  assert.throws(() => deckParameters({ kind: 'flashcards', title: 'Desk', items: input }, []), /Install H5P.Dialogcards/);
});
