import { expect, it } from 'vitest';
import { botGreeting, chooseFocus, nextLearningTask } from './nextLearningTask';
import { homeAgenda } from './homeAgenda';
import { type ProcedureTask, type TaskList } from './learningCalendar';

const path = { id: 'p', title: 'Welcome', done: 1, total: 2, due_date: null,
  nextPageId: 'a', nextIndex: 1, nextPageTitle: 'Tour' };
const empty: TaskList = { paths: [], tasks: [], completedToday: 0 };
const first = { stage: 'immediate', state: 'open', opensAt: '2026-05-01', closesAt: '2026-05-02' } as const;
const procedure: ProcedureTask = { active: true, assignedAt: '2026-05-01', releaseId: 'r', pathId: 'proc',
  title: 'Opening', editionId: 'e', checks: [first] };
const review = { due: 1, upcoming: 0, nextDueAt: null };

it('keeps Home, the greeting and the milestone in agreement as work is completed', () => {
  const list = { ...empty, paths: [path], started: [{ ...path, id: 'other' }],
    tasks: [{ pageId: 'sheet', text: 'Prepare supplies', pageTitle: 'Setup', index: 3, revision: 'v' }] };
  const agenda = homeAgenda('s', list);
  const focus = chooseFocus('s', list, agenda);
  expect(focus).toEqual(nextLearningTask('s', list, []));
  expect(focus?.destination).toEqual({ verb: 'Resume', title: 'Tour' });
  expect(nextLearningTask('s', { ...empty, paths: [{ ...path, done: 0 }] }, [])?.destination)
    .toEqual({ verb: 'Start', title: 'Tour' });
  expect(botGreeting(focus, agenda, list, true, false)).toContain('One more lesson');
  expect(botGreeting(focus, agenda, { ...list, practice: review }, true, false)).toContain('One more lesson');
  const completed = { ...list, paths: [{ ...path, done: 2 }] };
  expect(nextLearningTask('s', completed, [])).toMatchObject({ source: 'started', brief: true });
  const page = nextLearningTask('s', { ...completed, started: [] }, []);
  expect(page?.destination).toEqual({ verb: 'Open', title: 'Setup' });
  expect(page).toMatchObject({ source: 'page', brief: true, kind: 'Page checklist', url: '/app/space/s/page/sheet' });
  const practice = nextLearningTask('s', { ...completed, practice: review }, []);
  expect(practice?.source).toBe('practice');
  expect(practice?.brief).toBeUndefined();
  expect(botGreeting(null, homeAgenda('s', completed), completed, true, false)).toContain('finished');
  expect(botGreeting(null, homeAgenda('s', empty), empty, true, true)).toContain('build');
  expect(botGreeting(null, homeAgenda('s', empty), empty, true, false)).toContain('explore');
});

it('uses the first actionable Home assignment with the learner’s current release and step', () => {
  const list = { ...empty, paths: [path], practice: review };
  expect(nextLearningTask('s', list, [procedure])).toMatchObject({
    action: 'Read and acknowledge', url: '/app/space/s/tasks?release=r',
  });
  expect(nextLearningTask('s', list, [{ ...procedure, active: false }])).toMatchObject({
    action: 'Resume Tour', url: '/app/space/s/page/a?path=p&step=1',
  });
  const sameTitle = nextLearningTask('s', { ...empty, paths: [{ ...path, title: 'Tour' }] }, []);
  expect(sameTitle?.action).toBe('Resume lesson');
  expect(sameTitle?.destination).toBeUndefined();
  expect(nextLearningTask('s', { ...list, paths: [{ ...path, done: 2 }] }, [])?.url).toBe('/app/space/s/practice');
});

it('skips just-finished work and unavailable lessons without offering an old edition', () => {
  const cycle = { rule: 'rule', cycle: 1, due: '2026-05-01', pathId: 'p', editionId: 'e', number: 1,
    title: 'Checkout', lessonCount: 2, lessonsDone: 1, quiz: 'quiz', pass: 80, passed: false, score: null };
  const list = { ...empty, paths: [path], training: [cycle] };
  expect(nextLearningTask('s', list, [], 'e')?.action).toBe('Resume Tour');
  expect(nextLearningTask('s', { ...list, training: [{ ...cycle, lessonsDone: 2 }] }, [], 'e'))
    .toMatchObject({ action: 'Open exam', url: '/app/space/s/notebook/none/deck/quiz' });
  expect(nextLearningTask('s', { ...empty, paths: [path], started: [path] }, [], 'p')).toBeNull();
  expect(nextLearningTask('s', { ...empty, paths: [{ ...path, nextPageId: null }] }, [])?.action).toBe('Check My Tasks');
});

it('prefers due practice, an open lesson and a page task before future checks', () => {
  const checks: ProcedureTask[] = [{ ...procedure, acknowledgedAt: '2026-05-01', checks: [{ ...first, state: 'upcoming' }] }];
  const tasks = [{ pageId: 'b', pageTitle: 'Toolkit', text: 'Check the cart', index: 0, revision: 'rev' }];
  const started = [path];
  expect(nextLearningTask('s', { ...empty, tasks, started, practice: review }, checks)?.action).toBe('Open practice');
  expect(nextLearningTask('s', { ...empty, tasks, started }, checks)?.action).toBe('Resume Tour');
  expect(nextLearningTask('s', { ...empty, tasks }, checks)?.url).toBe('/app/space/s/page/b');
  expect(nextLearningTask('s', empty, checks)?.action).toBe('View schedule');
  expect(nextLearningTask('s', empty, [{ ...checks[0], checks: [{ ...first, state: 'missed' }] }])?.action)
    .toBe('Review missed checks');
  expect(nextLearningTask('s', empty, [])).toBeNull();
});
