import { pageTaskUrl, type PageLesson, type PageTask, type TaskList } from '../web/src/lib/learningCalendar';
import { personalSession, sessionOpen } from './offline';
import { request, type Session, type Space } from './session';

type Issue = NonNullable<TaskList['issues']>[number];
type Task = { kind: 'task' } & PageTask;
export type WorkItem = ({ kind: 'issue' } & Issue) | Task;

const id = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(value);
const label = (value: unknown, max: number) =>
  typeof value === 'string' && !!value.trim() && value.length <= max && !/[\r\n]/.test(value);
const dueDate = (date: string) => typeof date === 'string' && /^\d{4}-\d\d-\d\d$/.test(date) &&
  Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date;

function issueRow(row: Issue): WorkItem | undefined {
  if (!id(row?.id) || !Number.isSafeInteger(row.version) || row.version < 1 || row.version > 2147483646 ||
      !label(row.title, 180) || !['backlog', 'active', 'blocked', 'review'].includes(row.state) ||
      !['none', 'low', 'normal', 'high', 'urgent'].includes(row.priority) ||
      !(row.due === null || dueDate(row.due))) return;
  const { id: issueId, version, title, state, priority, due } = row;
  return { kind: 'issue', id: issueId, version, title, state, priority, due };
}

function reviewIds(review: PageTask['review']) {
  if (!review || typeof review !== 'object') return;
  if ('draftId' in review) {
    if (Object.keys(review).length === 1 && id(review.draftId)) return { draftId: review.draftId };
  } else if (Object.keys(review).length === 2 && id(review.pathId) && id(review.suggestionId)) {
    return { pathId: review.pathId, suggestionId: review.suggestionId };
  }
}

function taskRow(row: PageTask & { checked?: boolean }, reviews: boolean): Task | undefined {
  // The feed contains open boxes only. Older responses omit checked.
  if (!id(row?.pageId) || (row.checked !== undefined && row.checked !== false) ||
      !Number.isSafeInteger(row.index) || row.index < 0 || row.index > 999999999 ||
      typeof row.revision !== 'string' || !/^[a-f0-9]{32}$/.test(row.revision) ||
      typeof row.pageTitle !== 'string' || row.pageTitle.length > 1000 || !label(row.text, 140)) return;
  const { pageId, pageTitle, index, revision, text } = row;
  return { kind: 'task', pageId, pageTitle, index, revision, text,
    review: reviews ? reviewIds(row.review) : undefined };
}

export const workKey = (item: WorkItem) => item.kind === 'issue' ? item.id : item.pageId + '/' + item.index;

function rows<T>(input: T[], project: (row: T) => WorkItem | undefined, space: string) {
  const items = new Map<string, WorkItem | undefined>();
  if (Array.isArray(input)) for (const row of input) {
    const item = project(row);
    if (!item || !inSpace(row, space)) continue;
    const key = workKey(item);
    // Conflicting versions of a single identity cannot establish a target.
    items.set(key, items.has(key) ? undefined : item);
  }
  const result = [...items.values()].filter((row): row is WorkItem => !!row);
  return { items: result, incomplete: !Array.isArray(input) || result.length !== input.length };
}

export function inSpace(value: unknown, space: string) {
  return !!value && typeof value === 'object' &&
    (!('space_id' in value) || value.space_id === space) && (!('spaceId' in value) || value.spaceId === space);
}

export function homeScope(s: Session, space: string) {
  return {
    space, origin: s.origin, user: s.userId,
    paired: s.connection && { device: s.connection.device, remote: s.connection.remote, local: s.connection.local },
  };
}
export type HomeScope = ReturnType<typeof homeScope>;

export function lessonPosition(row: PageLesson): PageLesson | null {
  if (!id(row?.pathId) || typeof row.title !== 'string' || row.title.length > 1000 || !row.title.trim() ||
      !Number.isSafeInteger(row.total) || row.total < 1 || !Number.isSafeInteger(row.index) ||
      row.index < 0 || row.index >= row.total || row.index > 99_999_999 ||
      typeof row.assigned !== 'boolean' || typeof row.done !== 'boolean') return null;
  const { pathId, title, index, total, assigned, done } = row;
  return { pathId, title, index, total, assigned, done };
}

// Capture only the identity of the shared copy, never local writing, lesson
// eligibility or the page body. A page can occur more than once in a course.
export function lessonSource(scope: HomeScope, page: any, step?: { pathId: string; index: number }) {
  if (page?.space_id !== scope.space || !inSpace(page, scope.space) || !id(scope.space) || !id(page.id) ||
      !id(page.history_id) || typeof page.revision !== 'string' || !/^[a-f0-9]{32}$/.test(page.revision) ||
      typeof page.title !== 'string' || page.title.length > 1000 || page.workingCopy || page.superseded ||
      page.is_template || page.deleted_at || !Array.isArray(page.lessons)) return;
  const positions: PageLesson[] = [];
  const seen = new Set<string>();
  for (const row of page.lessons) {
    const position = lessonPosition(row);
    if (!position || !inSpace(row, scope.space)) return;
    const key = position.pathId + '/' + position.index;
    if (seen.has(key)) return;
    seen.add(key);
    if (position.assigned && !position.done &&
        (!step || position.pathId === step.pathId && position.index === step.index)) positions.push(position);
  }
  if (!positions.length) return;
  return { scope, pageId: page.id, historyId: page.history_id, revision: page.revision as string,
    title: page.title as string, positions };
}
export type LessonSource = NonNullable<ReturnType<typeof lessonSource>>;

// Bind the scoped response to its reader after the Home cache boundary,
// without copying server-supplied URLs.
export function homeWork(s: Session, space: string, list: TaskList & { pathsEnabled?: boolean }, offlineAt?: number,
  allowReviews = true) {
  if (!id(space) || typeof s.userId !== 'string' || !s.userId || !inSpace(list, space) ||
      (s.connection && s.connection.workspace !== space) ||
      (list.tasks === undefined && list.issues === undefined)) return;
  const reviews = allowReviews && !s.connection && offlineAt == null && list.pathsEnabled !== false;
  return {
    ...homeScope(s, space), offlineAt,
    issues: rows(s.connection || list.issues === undefined ? [] : list.issues, issueRow, space),
    tasks: rows(list.tasks, row => taskRow(row, reviews), space),
  };
}
export type HomeWork = NonNullable<ReturnType<typeof homeWork>>;

export function sameWorkspace(s: Session, space: Space, work: HomeScope) {
  return sessionOpen(s) && space.cloud?.active !== false && work.space === space.id && work.user === s.userId &&
    work.origin === s.origin && (s.connection
      ? s.connection.workspace === space.id && !!work.paired && work.paired.device === s.connection.device &&
        work.paired.remote === s.connection.remote && work.paired.local === s.connection.local
      : !work.paired);
}

// Mirror parsePageTasks: code samples and empty checkboxes occupy positions,
// even though they cannot be opened. Scan once for a whole saved task list.
function* openTaskLines(markdown: string) {
  let ordinal = 0, fence = '';
  for (const line of markdown.matchAll(/[^\r\n]+/g)) {
    const delimiter = /^[ \t]*(`{3,}|~{3,})(.*)$/.exec(line[0]);
    if (delimiter) {
      const [, run, info] = delimiter;
      if (fence) {
        if (run.startsWith(fence) && !info.trim()) fence = '';
      } else if (run[0] === '~' || !info.includes('`')) fence = run;
      continue;
    }
    const box = /^[ \t]*[-*][ \t]+\[([ xX])\](.*)$/.exec(line[0]);
    if (!box) continue;
    const index = ordinal++;
    const text = box[2].trim();
    if (!fence && box[1] === ' ' && text)
      yield { index, text, start: line.index, end: line.index + line[0].length };
  }
}

function sourceLine(markdown: string, task: PageTask) {
  for (const { index, text, start, end } of openTaskLines(markdown)) {
    if (index < task.index) continue;
    if (index !== task.index || text.slice(0, 140) !== task.text) return;
    const before = markdown.slice(0, start).trimEnd();
    const after = markdown.slice(end).trimStart();
    return {
      text: text.length > 2000 ? text.slice(0, 2000) + '…' : text,
      before: before.length > 240 ? '…' + before.slice(-240) : before,
      after: after.length > 240 ? after.slice(0, 240) + '…' : after,
    };
  }
}

// Only an exact shared checkbox in both copies is reviewable. A repeated
// ordinal is ambiguous even if only one of the two rows is well formed.
export function savedPageTasks(page: { space_id: string; id: string; title: string; revision: string; markdown: string },
  tasks: PageTask[]) {
  const candidates = new Map<number, Task | undefined>();
  let incomplete = false;
  for (const row of tasks) {
    if (!id(row?.pageId)) incomplete = true;
    if (row?.pageId !== page.id) continue;
    const task = taskRow(row, false);
    candidates.set(row.index, !candidates.has(row.index) && task && inSpace(row, page.space_id) &&
      task.pageTitle === page.title && task.revision === page.revision ? task : undefined);
  }
  const items: (Task & { start: number; end: number })[] = [];
  for (const { index, text, start, end } of openTaskLines(page.markdown)) {
    const task = candidates.get(index);
    if (task && task.text === text.slice(0, 140)) items.push({ ...task, start, end });
    else incomplete = true;
  }
  return { items, incomplete: incomplete || items.length !== candidates.size };
}

export type TaskSource = NonNullable<ReturnType<typeof sourceLine>>;
export type WorkRead =
  | { status: 'ready'; url: string; review?: string; source?: TaskSource; rich?: boolean }
  | { status: 'offline' | 'changed' | 'ended' | 'denied' | 'failed' };

function reviewPath(space: string, review: PageTask['review']) {
  if (!review) return;
  const base = '/app/space/' + space + '/paths?';
  return 'draftId' in review ? base + 'draft=' + review.draftId
    : base + 'procedure=' + review.pathId + '#suggestion-' + review.suggestionId;
}

export function matchingTask(work: HomeWork | undefined, item: Task) {
  const fresh = work?.tasks.items.find(row => workKey(row) === workKey(item));
  if (fresh?.kind === 'task' && fresh.revision === item.revision && fresh.text === item.text &&
      fresh.pageTitle === item.pageTitle) return fresh;
}

export function checkedIssue(space: string, work: HomeWork | undefined, item: Extract<WorkItem, { kind: 'issue' }>): WorkRead {
  const fresh = work?.issues.items.find(row => row.kind === 'issue' && row.id === item.id);
  if (fresh?.kind !== 'issue' || fresh.version !== item.version || fresh.title !== item.title ||
      fresh.state !== item.state || fresh.due !== item.due || fresh.priority !== item.priority) return { status: 'changed' };
  return { status: 'ready', url: '/app/space/' + space + '/work/' + fresh.id };
}

export function checkedTask(space: string, page: any, item: Task): WorkRead {
  if (page?.space_id !== space || page.id !== item.pageId || page.revision !== item.revision ||
      page.title !== item.pageTitle || typeof page.markdown !== 'string' || page.is_template ||
      page.deleted_at || page.workingCopy || page.superseded) return { status: 'changed' };
  const source = sourceLine(page.markdown, item);
  // The web editor cannot focus a Markdown checkbox in a rich lesson.
  return source ? { status: 'ready', source, url: pageTaskUrl(space, item), rich: !!page.richLesson }
    : { status: 'changed' };
}

export function workError(error: unknown): Exclude<WorkRead, { status: 'ready' }> {
  const status = (error as { status?: number })?.status;
  if (status === 401) return { status: 'ended' };
  if (status === 402 || status === 403) return { status: 'denied' };
  if (status === 404 || status === 409) return { status: 'changed' };
  if (error instanceof TypeError || (error instanceof Error && error.name === 'AbortError')) return { status: 'offline' };
  return { status: 'failed' };
}

// No cached detail reads, edits or procedure-list refreshes. Only the
// member's own /mytasks response can attest assignment or a private review.
export async function readWork(s: Session, space: Space, work: HomeWork, item: WorkItem,
  current: () => boolean): Promise<WorkRead> {
  const denied = { status: 'denied' } as const, changed = { status: 'changed' } as const;
  const authorized = () => current() && sameWorkspace(s, space, work) && (!!s.connection || personalSession(s));
  if (!authorized() || !id(space.id)) return denied;
  const mine = '/spaces/' + space.id + '/mytasks';
  try {
    if (item.kind === 'issue') {
      if (s.connection || !work.issues.items.includes(item) || !issueRow(item)) return denied;
      const list = await request(s, mine);
      if (!authorized()) return denied;
      return checkedIssue(space.id, homeWork(s, space.id, list), item);
    }
    if (!work.tasks.items.includes(item) || !taskRow(item, false)) return denied;
    // A saved row identifies the selection only. Check that it is still
    // listed before reading its page, including on every browser handoff.
    if (work.offlineAt != null) {
      const list = await request(s, mine);
      if (!authorized()) return denied;
      if (!matchingTask(homeWork(s, space.id, list), item)) return changed;
    }
    const page = (await request(s, '/pages/' + item.pageId))?.page;
    if (!authorized()) return denied;
    const result = checkedTask(space.id, page, item);
    if (result.status !== 'ready') return result;
    if (work.offlineAt == null && item.review && !s.connection && (space.role === 'owner' || space.role === 'editor')) {
      const list = await request(s, mine);
      if (!authorized()) return denied;
      const fresh = matchingTask(homeWork(s, space.id, list), item);
      const target = reviewPath(space.id, fresh?.review);
      if (!target || target !== reviewPath(space.id, item.review)) return changed;
      result.review = target;
    }
    return result;
  } catch (error) {
    return workError(error);
  }
}
