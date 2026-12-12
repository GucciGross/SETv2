import { describe, expect, it } from 'vitest';
import { dueInfo, lessonUrl, nextLesson, pathUrl, practiceUrl } from './learningPaths';
import { resolveCopilotRoute } from './copilotRoutes';

describe('learning path dates', () => {
  it.each(['2026-03-08', '2026-11-01', '2026-12-31'])('keeps %s current until local midnight', value => {
    const evening = new Date(value + 'T23:59:59');
    const midnight = new Date(evening.getTime() + 1000);
    expect(dueInfo(value, true, evening)).toEqual({ label: 'Due today', overdue: false });
    expect(dueInfo(value + 'T00:00:00.000Z', true, evening)).toEqual({ label: 'Due today', overdue: false });
    expect(dueInfo(value, true, midnight).overdue).toBe(true);
    expect(dueInfo(value, false, midnight).overdue).toBe(false);
  });
});

describe('learning path navigation', () => {
  it('opens all practice or one path without introducing extra route or query segments', () => {
    expect(practiceUrl('lab')).toBe('/app/space/lab/practice');
    expect(practiceUrl('lab', 'cards')).toBe('/app/space/lab/practice?path=cards');
    expect(practiceUrl('lab/a', 'cards & notes#2')).toBe('/app/space/lab%2Fa/practice?path=cards%20%26%20notes%232');
  });

  it('skips unavailable pages and retains distinct positions for a repeated lesson', () => {
    const steps = ['a', 'missing', 'b', 'a'].map(pageId => ({ pageId }));
    const titles = new Map([['a', 'Intro'], ['b', 'Lab']]);
    expect(nextLesson(steps, new Set([0]), titles)).toBe(2);
    expect(nextLesson(steps, new Set([2, 0]), titles)).toBe(3);
    expect(nextLesson(steps, new Set([0, 2, 3]), titles)).toBe(-1);
  });

  it('resolves practice, lesson and outline links within the current Copilot workspace', () => {
    const id = '10000000-0000-4000-8000-000000000001';
    for (const to of [pathUrl('lab', id), practiceUrl('lab', id), lessonUrl('lab', id, 'page', 0)]) {
      expect(resolveCopilotRoute(to, 'lab')).toEqual({ to });
      expect(resolveCopilotRoute(to, 'other')).toHaveProperty('error');
    }
    expect(resolveCopilotRoute(practiceUrl('lab', id) + '&path=' + id, 'lab')).toHaveProperty('error');
    expect(resolveCopilotRoute(practiceUrl('lab', 'broken'), 'lab')).toHaveProperty('error');
    expect(resolveCopilotRoute('/app/space/lab/paths#broken', 'lab')).toHaveProperty('error');
    expect(resolveCopilotRoute('/app/tasks', 'lab')).toEqual({ to: '/app/space/lab/tasks' });
  });
});
