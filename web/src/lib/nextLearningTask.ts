import { homeAgenda } from './homeAgenda';
import { editionUrl, lessonUrl, practiceUrl, type ProcedureTask, type TaskList } from './learningCalendar';

export interface Suggestion {
  title: string;
  action: string;
  url: string;
}

// Use Home's order and URLs. A second device may still report the assignment
// we just finished. An exam on the same edition is a separate, valid next step.
export function nextLearningTask(space: string, list: TaskList, procedures: ProcedureTask[], finishedId?: string): Suggestion | null {
  const { required, upcoming, missed } = homeAgenda(space, list, procedures);
  const tasksUrl = '/app/space/' + encodeURIComponent(space) + '/tasks';
  const completedCourse = finishedId && list.training?.find(c => c.editionId === finishedId);
  const next = required.find(item => !item.blocked && item.id !== finishedId &&
    (!completedCourse || item.url !== editionUrl(space, completedCourse.pathId, completedCourse.editionId)));
  if (next) {
    const path = list.paths?.find(p => p.id === next.id);
    return path && path.title === path.nextPageTitle
      ? { ...next, action: path.done ? 'Resume lesson' : 'Start lesson' } : next;
  }

  const due = list.practice?.due;
  if (due && due > 0) return { title: due + (due === 1 ? ' review due' : ' reviews due'),
    action: 'Open practice', url: practiceUrl(space) };
  const started = list.started?.find(p => p.id !== finishedId && p.done < p.total && p.nextPageId && p.nextIndex != null);
  if (started) return { title: started.title, action: 'Resume ' +
    (started.nextPageTitle && started.nextPageTitle !== started.title ? started.nextPageTitle : 'lesson'),
    url: lessonUrl(space, started.id, started.nextPageId!, started.nextIndex!) };
  const task = list.tasks?.[0];
  if (task) return { title: task.text, action: 'Open ' + (task.pageTitle || 'page'),
    url: '/app/space/' + encodeURIComponent(space) + '/page/' + encodeURIComponent(task.pageId) };

  if (required.some(t => t.blocked && t.id !== finishedId)) {
    return { title: 'A lesson is unavailable', action: 'Check My Tasks', url: tasksUrl };
  }
  if (upcoming.length) return { ...upcoming[0], title: upcoming[0].title + ' · ' + upcoming[0].timeLabel };
  if (missed.length) return { title: 'A check has closed', action: 'Review missed checks', url: tasksUrl };
  return null;
}
