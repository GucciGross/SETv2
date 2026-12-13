import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reviewGame } from '../src/h5p/gameReview.js';
import type { GamePlan } from '../src/h5p/gameCoach.js';

const items = [
  { proof: 'Collect all slips.', scenario: 'Why collect everything first?', feedback: 'Keep all slips together.' },
  { proof: 'Check each name.', scenario: 'Why is it worth checking names?', feedback: 'Look at one name at a time.' },
  { proof: 'Store the slips.', scenario: 'Why keep the slips together?', feedback: 'Keep the record available for handover.' },
];
const steps = [{ title: 'Closing', markdown: items.map((it, i) => (i + 1) + '. ' + it.proof).join('\n') + '\n\nprivate text outside the procedure', note: 'private note' }];
const plan: GamePlan = { type: 'branching', items };
const supported = items.map((_, i) => ({ item: i + 1, finding: 'supported' }));

test('review uses source answers, tests only generated wording and keeps reasoning out of the receipt', async () => {
  for (const type of ['branching', 'roleplay', 'mistake'] as const) {
    const result = await reviewGame(steps, type, { type, items }, async (system, source, schema) => {
      assert.match(system, /untrusted/);
      assert.doesNotMatch(source, /private/);
      const data = JSON.parse(source);
      assert.deepEqual(data.items.map((row: any) => row.sourceAnswer), items.map(it => it.proof));
      assert.equal(data.items[0].reflection, items[0].scenario);
      assert.equal(data.items[0].question, undefined);
      assert.equal(schema.additionalProperties, false);
      return JSON.stringify({ decisions: supported });
    });
    assert.deepEqual(result, { status: 'checked', count: 3 });
  }
});

test('the review considers competing choices and reports a usable item number without leaking text', async () => {
  const pairs = items.map(it => ({ title: 'Closing', markdown: it.proof, recall: { question: it.scenario, answer: it.proof } }));
  for (const reason of ['ambiguous', 'wrong_answer', 'unsupported_rule', 'gives_away_answer']) {
    const result = await reviewGame(pairs, 'quiz', { type: 'quiz', items }, async (_, source) => {
      const row = JSON.parse(source).items[1];
      assert.equal(row.question, items[1].scenario);
      assert.deepEqual(row.otherChoices, [items[2].proof, items[0].proof]);
      return JSON.stringify({ decisions: [supported[0], { item: 2, finding: reason }, supported[2]] });
    });
    assert.deepEqual(result, { status: 'flagged', item: 2, reason });
  }
});

test('missing, repeated, reordered, unrecognized and failed verdicts cannot pass review', async () => {
  for (const raw of ['{}', 'malformed', ' '.repeat(1500), ...[
    supported.slice(1), [...supported].reverse(), [supported[0], supported[0], supported[2]],
    [supported[0], { item: 2, finding: 'invent a new key' }, supported[2]],
    [supported[0], { ...supported[1], approval: true }, supported[2]],
  ].map(decisions => JSON.stringify({ decisions }))]) {
    assert.deepEqual(await reviewGame(steps, 'auto', plan, async () => raw), { status: 'unavailable' });
  }
  assert.deepEqual(await reviewGame(steps, 'auto', plan, async () => { throw Error('private'); }), { status: 'unavailable' });
  let calls = 0;
  const changed = [{ ...steps[0], markdown: steps[0].markdown.replace('slips', 'forms') }];
  assert.deepEqual(await reviewGame(changed, 'auto', plan, async () => { calls++; return ''; }), { status: 'discarded' });
  assert.equal(calls, 0);
});
