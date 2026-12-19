import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rank, inspect, type Evidence } from '../src/intelligence/evidence.js';
import { evaluate } from '../src/intelligence/evaluate.js';
import { windows } from '../src/intelligence/models.js';

const hit = (id: string, excerpt: string, extra: Partial<Evidence> = {}): Evidence => ({
  kind: 'page',
  id,
  parent_id: id,
  title: 'Training policy',
  excerpt,
  revision: id,
  updated_at: new Date(),
  locator: '',
  verified: false,
  superseded: false,
  links: 0,
  feedback: 0,
  semantic: 0,
  keyword: 0,
  ...extra,
});
const text = 'Safety training is required within 30 days.';
test('Relevance is distinct from evidence strength and copies do not count twice', () => {
  const primary = hit('a', text, { verified: true });
  const copy = hit('b', text);
  const ranked = rank('training', [copy, primary]);
  assert.equal(ranked[0].id, 'a');
  assert.equal(inspect(ranked).distinctRelevantSources, 1);
  assert.equal(inspect(ranked).confidence, 'moderate');
  assert.equal(
    inspect(rank('training', [primary, hit('c', 'Staff training is part of induction.')])).confidence,
    'strong',
  );
  assert.equal(inspect(rank('missing', [primary])).confidence, 'insufficient');
});
test('Competing quantities and negation are flagged for review', () => {
  const old = hit('a', text.replace('30', '14'));
  const current = hit('b', text);
  assert.equal(inspect(rank('training', [old, current])).confidence, 'conflicting');
  old.superseded = true;
  assert.equal(inspect(rank('training', [old, current])).confidence, 'moderate');
  assert.equal(
    inspect(
      rank('training', [
        hit('a', 'Remote training is allowed.'),
        hit('b', 'Remote training is not allowed.'),
      ]),
    ).confidence,
    'conflicting',
  );
  assert.equal(
    inspect(rank('training', [hit('a', 'Work shifts end within 14 days.'), current])).flags.length,
    0,
  );
});
test('parallel routing instructions can conflict even within the same source', () => {
  const first = hit('a', 'Move returns to cart A.');
  for (const text of ['Move returns to cart B.', 'Move returns to the blue bin.', '1. Move returns to cart C.\n2. Sign out.']) {
    const other = hit('b', text, { parent_id: first.parent_id });
    assert.equal(inspect(rank('returns', [first, other])).confidence, 'conflicting');
  }
  for (const text of ['Move repairs to cart B.', 'Move returns to the cart A.']) {
    assert.equal(inspect(rank('training', [first, hit('b', text)])).flags.length, 0);
  }
});
test('A pronoun or partial word cannot introduce unrelated policy conflicts', () => {
  const found = rank('How should I check the radio?', [
    hit('policy', text),
    hit('draft', text.replace('30', '14')),
    hit('handbook', 'Inspect the portable radio before every shift.'),
  ]);
  assert.deepEqual(
    found.map((d) => d.id),
    ['handbook'],
  );
  assert.equal(rank('rain', [hit('policy', text)]).length, 0);
});
test('Indexing windows cover long text with overlap and stable offsets', () => {
  const text = '0123456789'.repeat(400);
  const parts = windows(text);
  assert.equal(parts[1].start, 1200);
  assert.equal(parts.at(-1)!.start + parts.at(-1)!.text.length, text.length);
  assert.ok(parts.every((p) => p.text.length <= 1500));
});
test('Evaluation excludes missing labels and pricing and rejects fabricated citations', () => {
  const report = evaluate([
    {
      relevant: ['a'],
      retrieved: ['b', 'a'],
      citations: [{ source: 'x', supportsClaim: true }],
      claims: ['unreviewed'],
      latencyMs: 50,
    },
  ]);
  assert.equal(report.meanReciprocalRank, 0.5);
  assert.equal(report.groundedness, null);
  assert.equal(report.citationAccuracy, 0);
  assert.equal(report.meanCostUsd, null);
});
