import { describe, expect, it } from 'vitest';
import { challengeUrl, dailyRound, recallCue, sameTerm, sequenceSteps, type ScheduledCard } from './DailyRound';

function due(index: number, good = 1440, pathId = 'desk'): ScheduledCard {
  return { index, pathId, pageId: 'shared', pageTitle: 'Library desk', pathTitle: 'Orientation',
    question: 'Question ' + index, answer: 'Answer ' + index, version: pathId + '-' + index,
    intervals: { again: 10, good, easy: 4320 } };
}

describe('a short round of scheduled reviews', () => {
  it('prioritizes Again then shorter intervals, with stable ties and a five-card limit', () => {
    const cards = [due(0, 9000), due(1), due(2, 3000), due(3), due(4), due(5, 8000), due(6)];
    const hint = { ...cards[5], lastRating: 'again' as const, ready: true, answer: 'Outdated' };
    const round = dailyRound(cards, [{ ...hint, pageId: 'wrong', index: 2 },
      { ...hint, index: 0, ready: false }, hint]);
    expect(round.map(card => card.index)).toEqual([5, 1, 3, 4, 6]);
    expect(round[0]).toBe(cards[5]);
    expect(cards[0].index).toBe(0);
  });

  it('keeps path and position boundaries on repeated pages and ignores unrelated plan entries', () => {
    const other = due(1, 1440, 'returns');
    const cards = [due(0), other, due(1)];
    const hint = { ...other, lastRating: 'again' as const, ready: true };
    expect(dailyRound(cards, [hint], 'desk')).toEqual([cards[0], cards[2]]);
    expect(dailyRound(cards, [hint])).toEqual([other, cards[0], cards[2]]);
    expect(dailyRound([], [hint])).toEqual([]);
    expect(challengeUrl('space', 'desk')).toBe('/app/space/space/practice?path=desk&view=challenge');
  });

  it('works from the due queue alone without adding a filler card', () => {
    const cards = [due(0, 2880), due(1)];
    expect(dailyRound(cards)).toEqual([cards[1], cards[0]]);
    expect(challengeUrl('space')).toBe('/app/space/space/practice?view=challenge');
  });

  it('puts recurring misses first and uses the scheduled mode ahead of a stale plan', () => {
    const cards: ScheduledCard[] = [
      { ...due(0, 2880), mode: 'apply' }, due(1), { ...due(2), mode: 'retry' }, { ...due(3), mode: 'guided' },
    ];
    const stale = { ...cards[0], ready: true, lastRating: 'again' as const };
    expect(dailyRound(cards, [stale]).map(item => item.index)).toEqual([3, 2, 1, 0]);
  });
});

describe('guided recall from one lesson answer', () => {
  it('masks an intact source detail without giving away the term or selecting a list number', () => {
    const question = 'How many labels in a pack?';
    const answer = '1. Count the labels.\r\n2. Pack 25 labels per envelope.';
    expect(recallCue({ question, answer })).toEqual({ before: '2. Pack ', term: '25', after: ' labels per envelope.' });
    expect(recallCue({ question, answer: 'Restock at 14:30.' })?.term).toBe('14:30');
    expect(recallCue({ question, answer: 'Labels in Montréal.' })?.term).toBe('Montréal');
  });

  it('supports a single term and skips giveaways and ambiguous duplicates', () => {
    const question = 'What color?';
    expect(recallCue({ question, answer: 'Indigo' })).toEqual({ before: '', term: 'Indigo', after: '' });
    for (const answer of ['color', 'Indigo, indigo', '...', 'a'.repeat(1000)]) {
      expect(recallCue({ question, answer })).toBeUndefined();
    }
    expect(sameTerm('  MONTRE\u0301AL ', 'Montréal')).toBe(true);
    expect(sameTerm('14:00', '14:30')).toBe(false);
  });
});

describe('rebuild the steps', () => {
  it('keeps the wording of an entire numbered procedure', () => {
    expect(sequenceSteps('1. Count kits.\r\n\r\n2. Compare with yesterday.\r\n3. Record mismatches.'))
      .toEqual(['Count kits.', 'Compare with yesterday.', 'Record mismatches.']);
    expect(sequenceSteps('1) Check\n2) Compare\n3) Record')).toEqual(['Check', 'Compare', 'Record']);
  });

  it('declines unordered, duplicate, nested, ambiguous or incomplete steps without truncation', () => {
    for (const rows of ['1. Check\n2. Record', '1. Check\n2. Record\n3. check!',
      '- Check\n- Compare\n- Record', '1. Check\n  2. Compare\n3. Record',
      '1. Check\n2. Compare\n4. Record', '1. Check\n2. Compare\n3. Record\nUnless closed.',
      '1. Check\n2. Compare\n3. ' + 'x'.repeat(121),
      '1. One\n2. Two\n3. Three\n4. Four\n5. Five\n6. Six\n7. Seven']) {
      expect(sequenceSteps(rows)).toBeUndefined();
    }
  });
});
