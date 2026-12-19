import { describe, expect, it } from 'vitest';
import { checkSummary, materialKey, validateReplacement, type HeldMaterial } from './alignment';

const procedure = { assessed: true, assigned: 8 };
const empty = { submitted: 0, eligible: 0, correct: 0, total: 0, missed: 0 };
const item = { question: 'Where do returned kits go?', options: ['Cart A', 'Cart B'], answerIndex: 0 };

describe('Alignment overview', () => {
  it('separates checks that are absent, unassigned, pending or unanswered from incorrect decisions', () => {
    expect(checkSummary({ ...procedure, assessed: false }, empty)).toBe('No check');
    expect(checkSummary({ ...procedure, assigned: 0 }, empty)).toBe('No assignments');
    expect(checkSummary(procedure, empty)).toBe('Not due yet');
    expect(checkSummary(procedure, { ...empty, eligible: 5, missed: 2 })).toBe('No submissions');
    expect(checkSummary(procedure, { ...empty, eligible: 5, submitted: 2, total: 4 })).toBe('0 of 4 correct');
    expect(checkSummary(procedure, { eligible: 5, missed: 2, submitted: 2, correct: 3, total: 4 })).toBe('3 of 4 correct');
  });

  it('scopes a held item to its release and kind', () => {
    const hold: HeldMaterial = {
      kind: 'page', id: 'a', releaseId: 'r', pathId: 'p', title: 'Returns', reason: 'Review required',
    };
    expect(materialKey(hold)).toBe('r/page/a');
    expect(materialKey({ ...hold, releaseId: 's' })).not.toBe(materialKey(hold));
    expect(materialKey({ ...hold, kind: 'path' })).not.toBe(materialKey(hold));
  });

  it('requires meaningful owner edits and a valid answer before a replacement can be created', () => {
    const validate = (changes: Partial<typeof item>) => validateReplacement([item], [{ ...item, ...changes }]);
    expect(validate({ question: ' ' + item.question })).toMatch(/Change/);
    expect(validate({ options: ['CART A', 'cart a '] })).toMatch(/distinct/);
    expect(validate({ options: ['Cart A', ' '] })).toMatch(/Complete/);
    expect(validate({ answerIndex: -1 })).toMatch(/Complete/);
    expect(validate({ answerIndex: 1 })).toBeUndefined();
    expect(validate({ options: ['Cart C', 'Cart B'] })).toBeUndefined();
    expect(validate({ question: 'Which cart holds new kits?' })).toBeUndefined();
  });
});
