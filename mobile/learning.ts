import { homeAgenda, type AgendaItem } from '../web/src/lib/homeAgenda';
import { checkLabels, localTime, nextTransition, procedureApi, type ProcedureTask, type TaskList } from '../web/src/lib/learningCalendar';
import { cached } from './offline';
import { request, type Session } from './session';

export type { ProcedureTask, AgendaItem };
export { checkLabels, localTime };

export type AssignmentWork = {
  kind: 'work'; item: AgendaItem; procedure?: ProcedureTask; schedule?: ProcedureTask; livePage?: string;
};
export type AssignmentRow =
  | { kind: 'heading'; text: string }
  | AssignmentWork
  | { kind: 'record'; title: string; detail: string };

export function assignmentAction({ item, procedure, schedule, livePage }: AssignmentWork, demo: boolean, readOnly: boolean) {
  if (schedule) return 'View schedule';
  if (livePage) {
    if (!demo) return 'Preview lesson';
    const done = item.progress?.[0] ?? 0;
    return done ? 'Continue to lesson ' + (done + 1) : 'Start lesson 1';
  }
  if (procedure && !procedure.acknowledgedAt) return readOnly ? 'Read lesson' : item.action;
  return 'View assignment';
}

export function receipt(task: ProcedureTask) {
  const count = (task.lessonsDone ?? 0) + ' of ' + (task.lessonCount ?? 1) + ' lessons';
  return [
    'Assigned ' + localTime(task.assignedAt),
    task.acknowledgedAt ? 'Acknowledged ' + localTime(task.acknowledgedAt) : count + (task.active ? '' : ' · Closed'),
    ...task.checks.filter(c => c.state === 'done').map(c => checkLabels[c.stage] +
      (c.total != null ? ' · ' + c.correct + ' of ' + c.total + ' correct' : ' · Completed') +
      (c.submittedAt ? ' · ' + localTime(c.submittedAt) : '')),
  ].join('\n');
}

export function assignments(space: string, list: TaskList | undefined, procedures: ProcedureTask[], now = new Date()) {
  const agenda = homeAgenda(space, list, procedures, now);
  const rows: AssignmentRow[] = [];
  const live = new Map(list?.paths.map(p => [p.id, p.nextPageId]));
  const current = new Map(procedures.filter(p => p.active).map(p => [p.releaseId, p]));
  const inAgenda = new Set<string>();
  function group(text: string, items: AgendaItem[], scheduleOnly = false) {
    if (items.length) rows.push({ kind: 'heading', text });
    for (const item of items) {
      inAgenda.add(item.id);
      // The same release can have a required lesson and a future or missed check.
      // Only the required row can open the reader and submit an acknowledgement.
      rows.push(scheduleOnly ? { kind: 'work', item, schedule: current.get(item.id) }
        : { kind: 'work', item, procedure: current.get(item.id), livePage: live.get(item.id) ?? undefined });
    }
  }
  group('Required', agenda.required);
  group('Coming up', agenda.upcoming, true);
  group('Missed checks', agenda.missed, true);
  const completed: AssignmentRow[] = [];
  for (const p of current.values()) if (!inAgenda.has(p.releaseId))
    completed.push({ kind: 'record', title: p.title, detail: receipt(p) });
  for (const p of list?.paths ?? []) if (p.total > 0 && p.done >= p.total)
    completed.push({ kind: 'record', title: p.title, detail: p.total + ' lessons completed' });
  for (const e of list?.editionAssignments ?? []) if (e.done >= e.total)
    completed.push({ kind: 'record', title: e.title, detail: 'Edition ' + e.number + ' · ' + e.total + ' lessons acknowledged' });
  if (completed.length) rows.push({ kind: 'heading', text: 'Completed' }, ...completed);
  const previous = procedures.filter(p => !p.active);
  if (previous.length) rows.push({ kind: 'heading', text: 'Previous assignments' });
  for (const p of previous) rows.push({ kind: 'record', title: p.title, detail: receipt(p) });
  return { rows, finished: agenda.finished, total: agenda.total };
}

export async function loadHome(s: Session, space: string) {
  const list = await cached(s, '/spaces/' + space + '/mytasks');
  const enabled = list.pathsEnabled !== false;
  const schedule = enabled ? await cached(s, procedureApi(space)) : { tasks: [] };
  const saved = [list, schedule].filter(r => r.offline).map(r => r.savedAt);
  return {
    ...assignments(space, enabled ? list : undefined, schedule.tasks),
    offlineAt: saved.length ? Math.min(...saved) : undefined,
    refreshIn: saved.length ? 30000 : Math.min(60000, nextTransition(schedule.tasks, schedule.serverTime) + 500),
  };
}

// Link only to the configured workspace. A relay route carries an encrypted
// transport and is never a destination for a personal browser session.
export function browserTarget(s: Session, space: string, item: AgendaItem) {
  const origin = s.connection ? s.connection.remote || s.connection.local : s.origin;
  if (!origin?.startsWith('https://') || !item.url.startsWith('/app/space/' + space + '/')) return;
  try {
    const url = new URL(origin + item.url);
    if (url.origin === origin && !url.username && !url.password && url.pathname.startsWith('/app/space/' + space + '/'))
      return url.href;
  } catch { /* show instructions for the web app */ }
}

type Lesson = { pageId: string; title: string; markdown: string; content?: unknown };
// A live path previews the editable page. Its assignment URL, including
// the lesson index, stays on the assignment and is the only way to finish.
export async function loadPreview(s: Session, space: string, id: string) {
  const { page, savedAt, offline } = await cached(s, '/pages/' + id);
  if (page?.space_id !== space || page.id !== id) throw Error('This lesson is unavailable.');
  return {
    title: page.title as string,
    content: page.content as unknown,
    text: (page.markdown ?? '') as string,
    offlineAt: offline ? savedAt as number : undefined,
  };
}

type ReadTask = ProcedureTask & { lessons?: Lesson[] };
const lessonPath = (space: string, task: ProcedureTask) => procedureApi(space) + '/' + task.releaseId;

function nextReading(expected: ProcedureTask, task: ReadTask) {
  const index = expected.lessonsDone ?? 0;
  if (!expected.active || !task?.active || task.releaseId !== expected.releaseId || task.pathId !== expected.pathId ||
      task.editionId !== expected.editionId || task.acknowledgedAt || (task.lessonsDone ?? 0) !== index ||
      !task.lessons?.[index] || task.lessonCount !== task.lessons.length)
    throw Error('This assignment changed. Refresh Home to see the current lesson.');
  const lesson = task.lessons[index];
  const plain = !lesson.content && !!lesson.markdown?.trim() && !/!\[|@\[|<\w|\]\(|\|.*\||~{3}|https?:\/\//i.test(lesson.markdown);
  return { index, lesson, plain };
}

export async function loadLesson(s: Session, space: string, expected: ProcedureTask) {
  // An assignment may advance to a scored form in another browser.
  // Store only the released text and its identity, never questions or feedback.
  const result = await cached(s, lessonPath(space, expected), ({ task }) => {
    const { active, releaseId, editionId, pathId, lessonsDone, lessonCount, acknowledgedAt, lessons } = task;
    return { task: { active, releaseId, editionId, pathId, lessonsDone, lessonCount, acknowledgedAt, lessons } };
  });
  return { ...nextReading(expected, result.task), offlineAt: result.offline ? result.savedAt as number : undefined };
}

export async function acknowledge(s: Session, space: string, expected: ProcedureTask, shown: Awaited<ReturnType<typeof loadLesson>>) {
  if (s.connection || !s.origin.startsWith('https://') || shown.offlineAt != null || !shown.plain)
    throw Error('Open this assignment online in your personal SET session.');
  const path = lessonPath(space, expected);
  const fresh = nextReading(expected, (await request(s, path)).task);
  if (!fresh.plain || fresh.index !== shown.index || fresh.lesson.pageId !== shown.lesson.pageId ||
      fresh.lesson.title !== shown.lesson.title || fresh.lesson.markdown !== shown.lesson.markdown)
    throw Error('The lesson changed. Reopen it before acknowledging.');
  const { task } = await request(s, path, { stage: 'ack', index: shown.index }, 'PUT');
  if (!task.active || task.releaseId !== expected.releaseId || task.editionId !== expected.editionId ||
      task.lessonsDone <= shown.index) throw Error('Review your current assignment in Home.');
}
