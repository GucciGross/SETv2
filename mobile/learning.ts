import { homeAgenda, type AgendaItem } from '../web/src/lib/homeAgenda';
import { checkLabels, editionUrl, localTime, nextTransition, procedureApi, type EditionAssignment,
  type PageLesson, type ProcedureTask, type TaskList } from '../web/src/lib/learningCalendar';
import { cached } from './offline';
import { readingBlocks } from './reading';
import { request, type Session } from './session';
import { homeScope, homeWork, inSpace, lessonSource } from './work';
import type { DecisionDraft, DecisionForm } from '../web/src/lib/decisionDraft';

export type { ProcedureTask, AgendaItem };
export { checkLabels, localTime };

type LiveStep = { pathId: string; pageId: string; index: number };
type Reviewer = { origin: string; userId: string };
export type AssignedCourse = {
  space: string; pathId: string; editionId: string; number: number;
  assignment?: EditionAssignment; cycle?: number; reviewer?: Reviewer;
};
export type AssignmentWork = {
  kind: 'work'; item: AgendaItem; procedure?: ProcedureTask; schedule?: ProcedureTask; step?: LiveStep;
  course?: AssignedCourse;
};
// A record is never work. In particular, a release and an edition can have
// different assignment dates and a live path has no frozen lesson identity.
export type AssignmentRecord = {
  kind: 'record'; space: string; pathId: string; title: string; detail: string;
  reviewer?: Reviewer;
} & (
  | { source: 'path'; total: number; dueDate: string | null }
  | { source: 'edition'; editionId: string; number: number; total: number; assignedAt: string }
  | { source: 'procedure'; releaseId: string; editionId: string; active: boolean; assignedAt: string;
      acknowledgedAt?: string; lessonCount?: number; lessonsDone?: number }
);
export type AssignmentRow =
  | { kind: 'heading'; text: string }
  | AssignmentWork
  | AssignmentRecord;

export function recordKey(row: AssignmentRecord) {
  const path = [row.space, row.source, row.pathId].join('/');
  if (row.source === 'path') return path;
  return path + '/' + row.editionId + (row.source === 'procedure' ? '/' + row.releaseId : '');
}

export function assignmentAction({ item, procedure, schedule, step, course }: AssignmentWork,
  { demo, readOnly, pending }: { demo?: boolean; readOnly?: boolean; pending?: string } = {}) {
  if (pending === item.url) return null;
  if (schedule) return 'View schedule';
  if (course) return 'View course';
  if (step) {
    const number = step.index + 1;
    if (demo) return number > 1 ? 'Continue to lesson ' + number : 'Start lesson 1';
    const action = readOnly ? 'Preview lesson' : 'Open lesson';
    return action + ' ' + number + (item.destination ? ' · ' + item.destination.title : '');
  }
  if (procedure && !procedure.acknowledgedAt) return readOnly ? 'Read lesson' : item.action;
  if (!readOnly && !demo && procedure?.checks.some(check=>check.state==='open')) return item.action;
  return 'View assignment';
}

function recordedTime(value?: string) {
  return value && Number.isFinite(Date.parse(value)) ? localTime(value) : '';
}

export function receipt(task: ProcedureTask) {
  const count = task.lessonsDone != null && task.lessonCount != null
    ? task.lessonsDone + ' of ' + task.lessonCount + ' lessons' : '';
  const assigned = recordedTime(task.assignedAt);
  return [
    assigned && 'Assigned ' + assigned,
    task.acknowledgedAt ? ('Acknowledged ' + recordedTime(task.acknowledgedAt)).trim()
      : [count, !task.active && 'Closed'].filter(Boolean).join(' · '),
    ...task.checks.filter(c => c.state === 'done').map(c => [
      checkLabels[c.stage], c.correct != null && c.total != null ? c.correct + ' of ' + c.total + ' correct' : 'Completed',
      recordedTime(c.submittedAt),
    ].filter(Boolean).join(' · ')),
  ].filter(Boolean).join('\n');
}

function procedureRecord(space: string, task: ProcedureTask): AssignmentRecord {
  const { title, pathId, releaseId, editionId, active, assignedAt, acknowledgedAt, lessonsDone, lessonCount } = task;
  return { kind: 'record', source: 'procedure', space, title, pathId, releaseId, editionId, active,
    assignedAt, acknowledgedAt, lessonsDone, lessonCount, detail: receipt(task) };
}

export function assignments(space: string, list: TaskList | undefined, procedures: ProcedureTask[], now = new Date()) {
  const agenda = homeAgenda(space, list, procedures, now);
  const rows: AssignmentRow[] = [];
  const live = new Map<string, LiveStep>();
  for (const p of list?.paths ?? []) {
    if (p.nextPageId && p.nextIndex != null && p.nextIndex >= 0 && p.nextIndex < p.total)
      live.set(p.id, { pathId: p.id, pageId: p.nextPageId, index: p.nextIndex });
  }
  const current = new Map(procedures.filter(p => p.active).map(p => [p.releaseId, p]));
  // Home merges a pending edition into its training deadline. Keep the
  // edition's assignment time and next position even on the rule's row.
  const editions = new Map(list?.editionAssignments?.map(e => [e.editionId, e]));
  const cycles = new Map(list?.training?.map(t => [t.rule, t]));
  function courseFor(item: AgendaItem): AssignedCourse | undefined {
    const training = cycles.get(item.id);
    const selected = training ?? editions.get(item.id);
    if (!selected || item.url !== editionUrl(space, selected.pathId, selected.editionId)) return;
    const { pathId, editionId, number } = selected;
    return { space, pathId, editionId, number, cycle: training?.cycle, assignment: editions.get(editionId) };
  }
  const inAgenda = new Set<string>();
  function group(text: string, items: AgendaItem[], scheduleOnly = false) {
    if (items.length) rows.push({ kind: 'heading', text });
    for (const item of items) {
      inAgenda.add(item.id);
      // The same release can have a required lesson and a future or missed check.
      // Only the required row can open the reader and submit an acknowledgement.
      const course = !scheduleOnly && courseFor(item);
      rows.push(scheduleOnly ? { kind: 'work', item, schedule: current.get(item.id) }
        : course ? { kind: 'work', item, course }
        : { kind: 'work', item, procedure: current.get(item.id), step: live.get(item.id) });
    }
  }
  group('Required', agenda.required);
  group('Coming up', agenda.upcoming, true);
  group('Missed checks', agenda.missed, true);
  const completed: AssignmentRecord[] = [];
  for (const p of current.values()) if (!inAgenda.has(p.releaseId))
    completed.push(procedureRecord(space, p));
  for (const p of list?.paths ?? []) if (p.total > 0 && p.done >= p.total)
    completed.push({ kind: 'record', source: 'path', space, pathId: p.id, title: p.title,
      total: p.total, dueDate: p.due_date, detail: p.total === 1 ? '1 lesson completed' : p.total + ' lessons completed' });
  for (const e of list?.editionAssignments ?? []) if (e.done >= e.total) {
    const assigned = recordedTime(e.assignedAt);
    completed.push({ kind: 'record', source: 'edition', space, pathId: e.pathId, editionId: e.editionId,
      title: e.title, number: e.number, total: e.total, assignedAt: e.assignedAt,
      detail: (Number.isSafeInteger(e.number) && e.number > 0 ? 'Edition ' + e.number : 'Assigned edition') + ' · ' +
        e.total + (e.total === 1 ? ' lesson' : ' lessons') + ' acknowledged' + (assigned ? '\nAssigned ' + assigned : '') });
  }
  if (completed.length) rows.push({ kind: 'heading', text: 'Completed' }, ...completed);
  const previous = procedures.filter(p => !p.active);
  if (previous.length) rows.push({ kind: 'heading', text: 'Previous assignments' });
  for (const p of previous) rows.push(procedureRecord(space, p));
  return { rows, finished: agenda.finished, total: agenda.total };
}

export async function loadHome(s: Session, space: string) {
  const scope = homeScope(s, space);
  const list = await cached(s, '/spaces/' + space + '/mytasks');
  if (!inSpace(list, space)) throw Error('Wrong workspace.');
  const enabled = list.pathsEnabled !== false;
  const schedule = enabled ? await cached(s, procedureApi(space)) : { tasks: [] };
  if (!inSpace(schedule, space)) throw Error('Wrong workspace.');
  const saved = [list, schedule].filter(r => r.offline).map(r => r.savedAt);
  const offlineAt = saved.length ? Math.min(...saved) : undefined;
  const tasksAt = list.offline ? list.savedAt as number : undefined;
  const proceduresAt = schedule.offline ? schedule.savedAt as number : undefined;
  const home = assignments(space, enabled ? list : undefined, schedule.tasks);
  // Bind only fresh assignments to the reading account, after the cache boundary.
  if (!saved.length && s.userId && !s.connection) {
    const reviewer = { origin: s.origin, userId: s.userId };
    for (const row of home.rows) {
      if (row.kind === 'record' && row.source !== 'path') row.reviewer = reviewer;
      if (row.kind === 'work' && row.course) row.course.reviewer = reviewer;
    }
  }
  return {
    ...home, scope, offlineAt, tasksAt, proceduresAt,
    // Date Work from its own copy. A saved schedule still prevents private
    // review links, but it doesn't make a fresh My Tasks response a copy.
    work: homeWork(s, space, list, tasksAt, !saved.length),
    refreshIn: saved.length ? 30000 : Math.min(60000, nextTransition(schedule.tasks, schedule.serverTime) + 500),
  };
}

// Link only to the configured workspace. A relay route carries an encrypted
// transport and is never a destination for a personal browser session.
export function browserTarget(s: Session, space: string, item: Pick<AgendaItem, 'url'>) {
  const origin = s.connection ? s.connection.remote || s.connection.local : s.origin;
  if (!origin?.startsWith('https://') || !item.url.startsWith('/app/space/' + space + '/')) return;
  try {
    const url = new URL(origin + item.url);
    if (url.origin === origin && !url.username && !url.password && url.pathname.startsWith('/app/space/' + space + '/'))
      return url.href;
  } catch { /* show instructions for the web app */ }
}

type Lesson = { pageId: string; title: string; markdown: string; content?: unknown };
// Only a fresh personal read can offer completion. Older servers, paired
// devices and lessons that need the web reader keep the exact browser link.
export async function loadPreview(s: Session, space: string, step: LiveStep) {
  const scope = homeScope(s, space);
  const personal = !s.connection && !!s.userId && s.origin.startsWith('https://');
  const { page, savedAt, offline } = await cached(s, '/pages/' + step.pageId + (personal ? '?lesson=1' : ''));
  if (page?.space_id !== space || page.id !== step.pageId) throw Error('This lesson is unavailable.');
  const text: string = page.markdown ?? '';
  const lessons: (PageLesson & { textStep?: boolean })[] = page.lessons ?? [];
  const eligible = personal && !offline && page.history_id && !page.richLesson && !page.workingCopy &&
    !page.superseded && !page.activeReleaseId && text.trim() && !/!\[|@\[|<\w|\]\(|~{3}|`{3}/.test(text) &&
    (!page.content || readingBlocks(page.content)) && lessons.some(l =>
      l.pathId === step.pathId && l.index === step.index && l.assigned && !l.done && l.textStep === true);
  return {
    title: page.title as string,
    content: page.content as unknown,
    text,
    historyId: page.history_id as string | undefined,
    // Retain the exact occurrence for read-only checks, even from a saved
    // preview. Only the separate online eligibility check can grant completion.
    source: lessonSource(scope, page, step),
    offlineAt: offline ? savedAt as number : undefined,
    completion: eligible ? { ...step, space, origin: s.origin, userId: s.userId, historyId: page.history_id as string } : undefined,
  };
}

export async function completeStep(s: Session, space: string, shown: Awaited<ReturnType<typeof loadPreview>>) {
  const step = shown.completion;
  if (!step || shown.offlineAt != null || s.connection || !s.origin.startsWith('https://') ||
      step.origin !== s.origin || step.space !== space || !s.userId || step.userId !== s.userId)
    throw Error('Reopen the assignment online in your personal SET session.');
  const result = await request(s, '/paths/' + step.pathId + '/progress', {
    pageId: step.pageId, itemIndex: step.index, expectedHistoryId: step.historyId, done: true,
  });
  if (result?.ok !== true) throw Error('Completion unconfirmed.');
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
  const reading = nextReading(expected, result.task);
  // Keep the binding to the opened assignment in memory only. An edition
  // can be reissued under another release with identical lesson text.
  const { pathId, releaseId, editionId } = expected;
  return {
    ...reading,
    offlineAt: result.offline ? result.savedAt as number : undefined,
    assignment: result.offline || s.connection || !s.userId ? undefined : {
      origin: s.origin, userId: s.userId, space, pathId, releaseId, editionId,
      lessonCount: result.task.lessonCount as number,
    },
  };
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

// Scored decisions use the direct personal session and never go through the
// offline cache, the share extension, background sync or the Connect tunnel.
type OpenCheck={
  origin:string;userId:string;space:string;releaseId:string;editionId:string;pathId:string;form:DecisionForm;
};
export type CheckFeedback={stage:DecisionForm['stage'];items:{
  question:string;correct:boolean;action:string;explanation:string;
}[]};
function identity(s:Session) {
  if(s.connection||!s.userId||!s.origin.startsWith('https://')) throw Error('Use a personal connection.');
  return s.userId;
}
export async function openCheck(s:Session,space:string,expected:ProcedureTask):Promise<OpenCheck> {
  const userId=identity(s);
  const stage=expected.checks.find(c=>c.state==='open')?.stage;
  if(!stage||!expected.active||!expected.acknowledgedAt) throw Error('Refresh this assignment.');
  const {task}=await request(s,lessonPath(space,expected));
  const form:DecisionForm=task?.form;
  if(!task?.active||!task.acknowledgedAt||task.releaseId!==expected.releaseId||task.pathId!==expected.pathId||
    task.editionId!==expected.editionId||form?.stage!==stage||!form.items?.length||form.items.length>8||
    form.items.some(item=>!item.question||!Array.isArray(item.options)||item.options.length<2)||
    (form.draft&&form.draft.choices.length!==form.items.length)) throw Error('Refresh this assignment.');
  return {origin:s.origin,userId,space,releaseId:task.releaseId,editionId:task.editionId,pathId:task.pathId,form};
}
function verifiedPath(s:Session,space:string,check:OpenCheck,stage:string) {
  if(identity(s)!==check.userId||s.origin!==check.origin||space!==check.space||stage!==check.form.stage)
    throw Error('Reopen the check in the original session.');
  return procedureApi(space)+'/'+check.releaseId;
}
export async function saveChoices(s:Session,space:string,check:OpenCheck,body:{stage:string;draft:DecisionDraft}) {
  const url=verifiedPath(s,space,check,body.stage);
  return request(s,url,{stage:body.stage,draft:body.draft},'PUT');
}
export async function submitChoices(s:Session,space:string,check:OpenCheck,body:{
  stage:string;answers:number[];draftVersion?:number;
}):Promise<CheckFeedback> {
  const url=verifiedPath(s,space,check,body.stage);
  if(body.answers.length!==check.form.items.length||body.answers.some((v,i)=>!Number.isInteger(v)||!check.form.items[i].options[v]))
    throw Error('Choose one option for each question.');
  const {task}=await request(s,url,body,'PUT');
  if(!task?.active||task.releaseId!==check.releaseId||task.editionId!==check.editionId||task.pathId!==check.pathId||
    task.feedback?.stage!==body.stage||task.feedback.items?.length!==body.answers.length||
    !task.checks?.some((row:ProcedureTask['checks'][number])=>row.stage===body.stage&&row.state==='done'))
    throw Error('Reopen the assignment to confirm your result.');
  return task.feedback;
}
