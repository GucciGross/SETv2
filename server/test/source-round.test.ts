import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { hash } from '../src/operations/core.js';
import { replyRound } from '../src/study/quickPractice.js';
import { sourceRound } from '../src/study/sourceRound.js';

const page = { id: randomUUID(), kind: 'page' as const, title: 'Desk',
  excerpt: 'Scan the barcode on each book. Keep the windows closed in winter. Store the folders in the office.' };
const book = { id: randomUUID(), kind: 'notebook' as const, sourceId: randomUUID(),
  title: 'Holds', source: 'Desk notes', locator: 'p. 7',
  excerpt: 'Put the collection slip inside the cover. Bring the empty basket back downstairs. Take the pencil with you.' };

test('practice rotates sources and reconstructs each cue verbatim with bounded attribution', () => {
  const cards = sourceRound([page, book, { kind: 'page', unavailable: true }]);
  assert.deepEqual(cards.map(c => c.source.id), [page.id, book.id, page.id, book.id, page.id]);
  assert.equal(cards[1].source.sourceId, book.sourceId);
  assert.equal(cards[1].source.locator, 'p. 7');
  for (const { source, before, word, after } of cards) {
    assert.ok(!('excerpt' in source));
    assert.ok((source.id === page.id ? page : book).excerpt.includes(before + word + after));
  }
});

test('fragments, code, answer lines, questions and unavailable results cannot become prompts', () => {
  const excerpt = [
    '## This is a heading.', '~~~', 'Leave the envelope on the desk.', '~~~',
    'Q: Fill in the blanks.', 'A: The answer is Paris.', 'What is the collection policy?',
    '…store the receipts here.', 'Keep the collection slip…', 'Open https://example.invalid/ask.',
    'Never leave the window open until', '<img src=x> Place all the envelopes here.',
  ].join('\n');
  assert.deepEqual(sourceRound([{ ...page, excerpt }, { kind: 'notebook', unavailable: true }]), []);
});

test('repeat cues appear once, and conflicting source wording leaves a cue out', () => {
  assert.equal(sourceRound([page, page]).length, 3);
  const one = { ...page, excerpt: 'File the collection slip.' };
  const two = { ...book, excerpt: 'File the delivery slip.' };
  assert.deepEqual(sourceRound([one, two]), []);
});

test('notebook cards keep their exact passage and can reopen a bookmark saved before deep links', () => {
  const work = randomUUID();
  const chunkId = randomUUID();
  const original = sourceRound([book]);
  const round = replyRound(work, 1, [{ ...book, chunkId }]);
  assert.equal(round.practiceKey, hash([work, 1, original]));
  assert.ok(round.practice.length && round.practice.every(c => c.source.chunkId === chunkId));
});
