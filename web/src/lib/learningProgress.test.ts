import { describe, expect, it } from 'vitest';
import { groupTopics, studyGoal, weekTotals } from './learningProgress';
import type { PageMastery } from './mastery';

describe('My learning', () => {
  it('counts active days once even if there are lessons and submissions', () => {
    expect(weekTotals([
      { day: '2026-03-08', lessons: 1, submissions: 2 },
      { day: '2026-03-09', lessons: 0, submissions: 0 },
      { day: '2026-03-10', lessons: 0, submissions: 1 },
    ])).toEqual({ active: 2, lessons: 1, submissions: 3, high: 3 });
    expect(weekTotals([])).toEqual({ active: 0, lessons: 0, submissions: 0, high: 1 });
  });

  it('ignores old goals outside the seven-day window', () => {
    expect([null, '3.5', 8, -1, 0, 'one', '1', 7].map(studyGoal)).toEqual([0, 0, 0, 0, 0, 0, 1, 7]);
  });

  it('uses current evidence only and never includes titles from another workspace', () => {
    const entry = (state: PageMastery['state']) => ({ state, history: { mastered: 4 } } as PageMastery);
    const result = groupTopics([
      { id: 'one', title: 'B' }, { id: 'two', title: 'A' }, { id: 'three', title: 'Old' },
    ], { one: entry('learning'), two: entry('learning'), three: entry('untested'), four: entry('mastered') });
    expect(result.learning.map(topic => topic.id)).toEqual(['two', 'one']);
    expect(result.mastered).toHaveLength(0);
  });
});
