import { describe, expect, it } from 'vitest';
import { assignmentUrl, dueInfo, editionUrl, lessonUrl, nextLesson, partitionEditions, pathUrl, practiceUrl, reviewPlanUrl } from './learningPaths';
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
  it('keeps release and edition notices attached to the assigned wording', () => {
    const notice = { pathId: 'p', editionId: 'e' };
    expect(assignmentUrl('lab', { ...notice, releaseId: 'r&b' })).toBe('/app/space/lab/tasks?release=r%26b');
    expect(assignmentUrl('lab', notice)).toBe(editionUrl('lab', 'p', 'e'));
    expect(assignmentUrl('lab', { editionId: 'e' })).toBe(editionUrl('lab', '', 'e'));
    expect(assignmentUrl('lab', { pathId: 'p' })).toBe(pathUrl('lab', 'p'));
  });

  it('allows the task tool to open only a complete edition link in the current workspace', () => {
    const path = '10000000-0000-4000-8000-000000000001';
    const id = '20000000-0000-4000-8000-000000000002';
    const to = editionUrl('lab', path, id);
    expect(resolveCopilotRoute(to, 'lab')).toEqual({ to });
    expect(resolveCopilotRoute(to, 'other')).toHaveProperty('error');
    for (const bad of [to + '&edition=' + id, to + '#other', to.replace(path, ''), to.replace(id, 'broken')]) {
      expect(resolveCopilotRoute(bad, 'lab')).toHaveProperty('error');
    }
  });

  it('opens the exact assigned edition even when a newer edition shares its path', () => {
    expect(editionUrl('lab', 'first', 'v1')).toBe('/app/space/lab/paths?path=first&edition=v1');
    expect(editionUrl('lab', 'first', 'v2')).toBe('/app/space/lab/paths?path=first&edition=v2');
    expect(editionUrl('lab/a', 'p&edition=bad', 'v#1')).toBe('/app/space/lab%2Fa/paths?path=p%26edition%3Dbad&edition=v%231');
  });

  it('keeps completed editions in history without hiding a new assignment for the same path', () => {
    const first = {
      pathId: 'first', title: 'Orientation', editionId: 'v1', number: 1, done: 2, total: 2,
      assignedAt: '2026-11-01T01:00:00Z', nextIndex: null, nextPageTitle: null,
    };
    const second = { ...first, editionId: 'v2', number: 2, done: 0, nextIndex: 0, nextPageTitle: 'Welcome' };
    expect(partitionEditions([first, second])).toEqual({ pending: [second], completed: [first] });
    expect(partitionEditions(undefined)).toEqual({ pending: [], completed: [] });
  });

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

  it('opens the review plan only with the supported scope and filter', () => {
    const id = '10000000-0000-4000-8000-000000000001';
    for (const path of [undefined, id]) {
      for (const again of [false, true]) {
        const to = reviewPlanUrl('lab', path, again);
        expect(resolveCopilotRoute(to, 'lab')).toEqual({ to });
        expect(resolveCopilotRoute(to, 'other')).toHaveProperty('error');
        expect(resolveCopilotRoute(to.replace('/space/lab', ''), 'lab')).toEqual({ to });
      }
    }
    expect(resolveCopilotRoute('/app/practice?view=plan')).toHaveProperty('error');
    for (const query of ['path=broken&view=plan', `path=${id}&path=${id}&view=plan`, 'view=plan&view=plan',
      'view=plan&filter=other', 'filter=again', 'view=plan&filter=again&filter=again', 'view=plan#other', 'view=plan/']) {
      expect(resolveCopilotRoute('/app/space/lab/practice?' + query, 'lab')).toHaveProperty('error');
    }
  });
});
