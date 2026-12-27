import { expect, it } from 'vitest';
import { answered, quizClock, scoreLabel, type AttemptSummary } from './quiz';

it('counts the first option but leaves blank written responses unanswered', () => {
  const answers = { 0: 0, 1: '  ', 2: 'Check the plates' };
  expect([0, 1, 2, 3].map(i => answered(answers, i))).toEqual([true, false, true, false]);
});

it('counts down to zero without dropping whole hours or the final second', () => {
  expect([86400000, 3790501, 30000, 1, -1000].map(quizClock)).toEqual(['24:00:00', '1:03:11', '00:30', '00:01', '00:00']);
});

it('shows the actual status until grading is complete, including a final score of zero', () => {
  const attempt: AttemptSummary = { id: 'a', status: 'in_progress', late: false,
    started_at: '2026-01-01', total_points: 0, auto_score: null, final_score: null };
  expect(scoreLabel(attempt)).toBe('In progress');
  expect(scoreLabel({ ...attempt, status: 'submitted', total_points: 3, auto_score: 0 })).toBe('Awaiting grading');
  expect(scoreLabel({ ...attempt, status: 'graded', total_points: 3, final_score: 0 })).toBe('0 / 3');
});
