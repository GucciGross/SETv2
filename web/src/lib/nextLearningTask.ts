import { homeAgenda, type AgendaItem } from './homeAgenda';
import { editionUrl, lessonUrl, pageTaskUrl, practiceUrl, type ProcedureTask, type TaskList } from './learningCalendar';

export type Focus = AgendaItem & {
  destination?: { title: string; verb: 'Start' | 'Resume' | 'Open' };
  source: 'required' | 'practice' | 'started' | 'page' | 'blocked' | 'upcoming' | 'missed';
};
type Agenda = ReturnType<typeof homeAgenda>;

// Home and the milestone bot use the same selection. A second device may
// still report the assignment just finished. An exam on that edition counts
// as a distinct next step, even while the edition's receipt is refreshing.
export function chooseFocus(space: string, list: TaskList, agenda: Agenda, finishedId?: string): Focus | null {
  const { required, upcoming, missed } = agenda;
  const base = '/app/space/' + encodeURIComponent(space);
  const completedCourse = finishedId && list.training?.find(c => c.editionId === finishedId);
  const next = required.find(item => !item.blocked && item.id !== finishedId &&
    (!completedCourse || item.url !== editionUrl(space, completedCourse.pathId, completedCourse.editionId)));
  if (next) {
    const path = list.paths?.find(p => p.id === next.id);
    const action = path && path.title === path.nextPageTitle ? (path.done ? 'Resume lesson' : 'Start lesson') : next.action;
    return { ...next, source: 'required', action, destination: path?.nextPageTitle && path.nextPageTitle !== path.title
      ? { verb: path.done ? 'Resume' : 'Start', title: path.nextPageTitle } : undefined };
  }

  const due = list.practice?.due;
  if (due && due > 0) return {
    source: 'practice', id: 'practice', kind: 'Practice', title: due + (due === 1 ? ' review due' : ' reviews due'),
    detail: 'Revisit questions from lessons you’ve completed.', action: 'Open practice', url: practiceUrl(space),
  };
  const started = list.started?.find(p => p.id !== finishedId && p.done < p.total && p.nextPageId && p.nextIndex != null);
  if (started) return {
    source: 'started', brief: true, id: started.id, kind: 'At your own pace', title: started.title,
    progress: [started.done, started.total], detail: started.done + ' of ' + started.total + ' lessons complete',
    destination: started.nextPageTitle && started.nextPageTitle !== started.title
      ? { verb: 'Resume', title: started.nextPageTitle } : undefined,
    action: 'Resume ' + (started.nextPageTitle && started.nextPageTitle !== started.title ? started.nextPageTitle : 'lesson'),
    url: lessonUrl(space, started.id, started.nextPageId!, started.nextIndex!),
  };
  // Page checkboxes are shared, never evidence of a personal assignment.
  const task = list.tasks?.[0];
  if (task) return {
    source: 'page', brief: true, id: task.pageId + '-' + task.index, kind: 'Page checklist', title: task.text,
    destination: task.pageTitle ? { verb: 'Open', title: task.pageTitle } : undefined,
    detail: 'Shared checklist', action: 'Open ' + (task.pageTitle || 'page'),
    url: pageTaskUrl(space, task),
  };

  const blocked = required.find(t => t.blocked && t.id !== finishedId);
  if (blocked) return { ...blocked, source: 'blocked', kind: 'Lesson unavailable', action: 'Check My Tasks', url: base + '/tasks' };
  if (upcoming.length) return { ...upcoming[0], source: 'upcoming' };
  if (missed.length) return {
    source: 'missed', id: 'missed', kind: 'Missed checks', title: 'No checks open right now',
    detail: 'Review the closed checks with your manager.', action: 'Review missed checks', url: base + '/tasks',
  };
  return null;
}

export function nextLearningTask(space: string, list: TaskList, procedures: ProcedureTask[], finishedId?: string) {
  const focus = chooseFocus(space, list, homeAgenda(space, list, procedures), finishedId);
  if (focus?.source === 'upcoming') return { ...focus, title: focus.title + ' · ' + focus.timeLabel };
  return focus;
}

/** Only use confirmed data for the greeting. A failed read must never look like a clear schedule. */
export function botGreeting(focus: Focus | null, agenda: Agenda, list: TaskList, paths: boolean, canWrite: boolean) {
  if (!focus) {
    if (agenda.finished) return 'You’ve finished your required work.';
    if (paths) return canWrite ? 'Ready to build a lesson for your team?' : 'You can choose a path to explore.';
    return canWrite ? 'Start with a page or open a notebook.' : 'Explore the material in this workspace.';
  }
  const other = agenda.required.filter(item => !item.blocked).length - 1;
  switch (focus.source) {
    case 'required':
      if (focus.late) return 'This assignment is overdue. You can still open it.';
      if (other > 0) return focus.when ? 'This assignment has the earliest deadline.'
        : 'You have ' + (other + 1) + ' assignments ready to start.';
      if (list.practice?.due) return 'Start with your assignment. Practice can follow.';
      if (focus.progress?.[0]) {
        const left = focus.progress[1] - focus.progress[0];
        return left === 1 ? 'One more lesson in this assignment.' : left + ' lessons left in this assignment.';
      }
      return 'Here’s your next assignment.';
    case 'practice': return 'Your next review is ready.';
    case 'started': return 'Pick up where you left off.';
    case 'page': return 'Here’s an open item from a workspace page.';
    case 'blocked': return 'Your assignment needs an update before you can continue.';
    case 'upcoming': return 'Your next check opens later.';
    case 'missed': return 'A check closed before you finished it.';
  }
}
