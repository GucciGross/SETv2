import { expect, it } from 'vitest';
import { weeklyActivity } from './workspaceActivity';

it('uses full daily counts and fills quiet days across a year boundary', () => {
  const days = weeklyActivity([
    { date: '2025-12-27', events: 17 },
    { date: '2025-12-28', events: 3 },
    { date: '2026-01-03', events: 29 },
  ], new Date('2026-01-02T19:00:00-06:00'));
  expect(days.map(d => d.events)).toEqual([3, 0, 0, 0, 0, 0, 29]);
  expect(days.at(-1)?.day).toBe('Sat');
});
