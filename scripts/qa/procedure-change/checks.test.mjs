import assert from 'node:assert/strict';
import test from 'node:test';
import { compareLessons } from '../../../web/src/lib/sopChanges.ts';
import { rank, inspect } from '../../../server/src/intelligence/evidence.ts';
import { before, after, title, positives, negatives, impactScore, decisions } from './fixture.mjs';

test('impact counts unique decisions and checks both meanings of a false positive', () => {
  assert.equal(positives.length, 20);
  assert.equal(negatives.length, 20);
  assert.equal(new Set([...positives, ...negatives]).size, 40);
  const exact = [...positives.slice(1), negatives[0]];
  assert.equal(impactScore([...exact, ...exact]).passed, true);
  assert.equal(impactScore(positives.slice(2)).passed, false);
  assert.equal(impactScore(positives.filter(k => k !== 'paper')).passed, false);
  assert.equal(impactScore([...positives, ...negatives.slice(0, 2)]).passed, false);
  assert.equal(impactScore([]).passed, false);
  const baseline = impactScore(['path', 'relief', 'sequence', 'supplyGame']);
  assert.equal(baseline.falsePositiveRate, .05);
  assert.equal(baseline.falseDiscoveryRate, .25);
  assert.equal(baseline.passed, false);
});

test('compare the actual editor alignment with hand-labeled rule changes', t => {
  const lesson = (markdown, name = title) => ({ title: name, markdown });
  const first = lesson(before), next = lesson(after);
  const open = lesson('Read the roster.', 'Start');
  const answer = { question: 'Route?', answer: 'Cart A' };
  // Structural result, semantic consequence. The editor does not infer column two.
  const cases = [
    [[first], [next], 'changed', 'change timer, exception, stop and route'],
    [[first], [lesson(after, 'Reserve desk')], 'new,removed', 'same rule lineage despite rename'],
    [[first, open], [open, first], 'changed,changed', 'no change to independent decisions'],
    [[first], [lesson(before.replace('48 hours', 'two days'))], 'changed', 'equivalent duration here'],
    [[{ ...first, recall: answer }], [first], 'unchanged', 'absent answer field is unknown'],
    [[{ ...first, recall: answer }], [{ ...first, recall: { ...answer, answer: 'Cart B' } }],
      'changed', 'answer contradicts unchanged text'],
    [[next], [lesson(after.replace('At or after', 'After'))], 'changed', 'changes the exact boundary'],
    [[next], [lesson(after.replace(' or missing the ready scan', ''))], 'changed', 'removes a stop condition'],
  ];
  for (const [oldRows, newRows, expected, meaning] of cases) {
    const diff = compareLessons(oldRows, newRows);
    const observed = [...diff.lessons.map(x => x.kind), ...diff.removed.map(() => 'removed')].join(',');
    assert.equal(observed, expected);
    t.diagnostic(observed + ' | ' + meaning);
  }
});

test('compare current conflict flags to adjudicated disagreements, with and without units', t => {
  const now = new Date('2026-01-01T00:00:00Z');
  for (const [a, b] of [
    ['Process West renewals within 14 days.', 'Process West renewals within 30 days.'],
    ['Move East parcels to locker red.', 'Move East parcels to locker green.'],
    ['North staff must release the hold.', 'North staff must not release the hold.'],
  ]) {
    const rows = [a, b].map((excerpt, i) => ({
      kind: 'page', id: String(i), parent_id: String(i), title: 'Desk policy', excerpt, revision: '1',
      updated_at: now, locator: '', verified: i === 0, superseded: false,
      links: 0, feedback: 0, semantic: 0, keyword: 0,
    }));
    const ranked = rank('Desk policy', rows, now.getTime());
    assert.equal(ranked.length, 2);
    t.diagnostic('Gold conflict | ' + a + ' vs ' + b + ' | SET ' + inspect(ranked).confidence);
  }
});

test('independent decision table covers boundary, exception, missing input and outage precedence', () => {
  // Oracle only. The application receives text and example items, never this function.
  const action = (age, extended, online) => {
    if (!online || age === null) return 2;
    return age >= (extended ? 48 : 24) ? 1 : 0;
  };
  const prompts = [[24, false, true], [36, true, true], [53, false, false], [48, true, true]];
  assert.deepEqual(prompts.map(args => action(...args)), decisions.map(row => row[1]));
  for (const extension of [true, false]) {
    const expires = extension ? 48 : 24;
    assert.equal(action(expires - 1 / 60, extension, true), 0);
    assert.equal(action(expires, extension, true), 1);
    assert.equal(action(expires + 1, extension, false), 2);
    assert.equal(action(null, extension, true), 2);
  }
});
