// Shared by web and mobile. Keep network and UI dependencies out of this module.
export interface Recall {
  question: string;
  answer: string;
}

export type StudyKind = 'studyguide'|'audio'|'flashcards'|'quiz';
export type StudyLink = {id:string;kind:StudyKind};

export interface PracticeSummary {
  due: number;
  upcoming: number;
  nextDueAt: string | null;
}

/** One occurrence of a page, scoped to the signed-in learner. */
export interface PageLesson {
  pathId: string;
  title: string;
  index: number;
  total: number;
  assigned: boolean;
  done: boolean;
}

/** Approved releases citing workspace memory. Independent of the reader's assignments. */
export type ProcedureUses = {
  releases: {
    releaseId: string;
    editionId: string;
    pathId: string;
    title: string;
    number: number;
    observationId: string;
    observationVersion: number;
    current: boolean;
    changed: boolean;
  }[];
  more: boolean;
};

export interface PathStep {
  pageId: string;
  note?: string;
  recall?: Recall;
}

export interface LearningPath {
  id: string;
  space_id: string;
  title: string;
  description: string | null;
  items: PathStep[];
  assignees: string[];
  due_date: string | null;
}

export interface PathSummary extends LearningPath {
  done_indices: number[];
  can_edit_steps: boolean;
  has_activities?: boolean;
  has_editions?: boolean;
  has_suggestions?: boolean;
  procedure?: { editionId: string | null; releaseId?: string; study?:StudyLink[] };
}

export interface PageTask {
  pageId: string; pageTitle: string; index: number; text: string; revision: string;
  review?: { draftId: string } | { pathId: string; suggestionId: string };
}
export interface TaskList {
  issues?: { id:string; version:number; title:string; state:string; due:string|null; priority:string }[];
  pinnedPlan?: true;
  training?: TrainingCycle[];
  practice?: PracticeSummary;
  paths: Assignment[];
  started?: Assignment[];
  editionAssignments?: EditionAssignment[];
  tasks: PageTask[];
  completedToday: number;
}

export interface TrainingCycle {
  rule: string; cycle: number; due: string; title: string; pathId: string; editionId: string; number: number;
  quiz: string | null; pass: number; score: string | null; passed: boolean; lessonsDone: number; lessonCount: number;
}

export interface EditionAssignment {
  pathId: string;
  editionId: string;
  number: number;
  title: string;
  total: number;
  done: number;
  assignedAt: string;
  nextIndex: number | null;
  nextPageTitle: string | null;
}

export function partitionEditions(assignments: EditionAssignment[] = []) {
  return {
    pending: assignments.filter(a => a.done < a.total),
    completed: assignments.filter(a => a.done >= a.total),
  };
}

export interface Assignment {
  id: string;
  title: string;
  due_date: string | null;
  done: number;
  total: number;
  nextPageId: string | null;
  nextPageTitle: string | null;
  nextIndex: number | null;
}

export function practiceTime(value: string) {
  return new Date(value).toLocaleString(undefined, {
    month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  });
}

// Use only a checkbox ordinal and saved revision in the fragment. Task text
// never enters a URL and old responses still link to the page.
export function pageTaskUrl(spaceId: string, task: { pageId: string; index: number; revision?: string }) {
  const path = '/app/space/' + encodeURIComponent(spaceId) + '/page/' + encodeURIComponent(task.pageId);
  return task.revision && /^[a-f0-9]{32}$/.test(task.revision) && Number.isSafeInteger(task.index) && task.index >= 0
    ? path + '#task-' + task.index + '-' + task.revision : path;
}

export function pathUrl(spaceId: string, pathId?: string) {
  return `/app/space/${spaceId}/paths${pathId ? '#' + pathId : ''}`;
}

export function editionUrl(spaceId: string, pathId: string, editionId: string) {
  return '/app/space/' + encodeURIComponent(spaceId) + '/paths?path=' + encodeURIComponent(pathId)
    + '&edition=' + encodeURIComponent(editionId);
}

// Preserve the same assignment target as My Tasks, even after another release.
export function assignmentUrl(spaceId: string, notice: { pathId?: string; editionId?: string; releaseId?: string }) {
  if (notice.releaseId !== undefined) {
    return '/app/space/' + encodeURIComponent(spaceId) + '/tasks?release=' + encodeURIComponent(notice.releaseId);
  }
  if (notice.editionId !== undefined) return editionUrl(spaceId, notice.pathId ?? '', notice.editionId);
  return pathUrl(spaceId, notice.pathId);
}

export function practiceUrl(spaceId: string, pathId?: string) {
  const base = '/app/space/' + encodeURIComponent(spaceId) + '/practice';
  return pathId ? base + '?path=' + encodeURIComponent(pathId) : base;
}

export function reviewPlanUrl(spaceId: string, pathId?: string, again = false) {
  return practiceUrl(spaceId, pathId) + (pathId ? '&' : '?') + 'view=plan' + (again ? '&filter=again' : '');
}

export function lessonUrl(spaceId: string, pathId: string, pageId: string, index: number) {
  return `/app/space/${spaceId}/page/${pageId}?path=${pathId}&step=${index}`;
}

// A due date is a local calendar day. It stays current until midnight, even
// west of UTC where new Date('YYYY-MM-DD') displays the previous day.
export function dueInfo(value: string, outstanding: boolean, now = new Date()) {
  const day = new Date(value.slice(0, 10) + 'T00:00:00');
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const overdue = outstanding && day < today;
  const label = outstanding && day.getTime() === today.getTime()
    ? 'Due today'
    : `${overdue ? 'Overdue' : 'Due'} ${day.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}`;
  return { label, overdue };
}

export function nextLesson(items: PathStep[], done: Set<number>, available: Map<string, string>) {
  return items.findIndex((step, i) => !done.has(i) && available.has(step.pageId));
}

export const checkLabels = { immediate: 'First decisions', practice: 'Day two practice', delayed: 'Day seven check' };
export type Stage = keyof typeof checkLabels;
export type ProcedureCheck = {
  stage: Stage; opensAt: string; closesAt: string; submittedAt?: string;
  state: 'done' | 'open' | 'upcoming' | 'missed' | 'closed'; correct?: number; total?: number;
};
export type ProcedureTask = {
  releaseId: string; title: string; pathId: string; editionId: string;
  assignedAt: string; acknowledgedAt?: string; active: boolean; checks: ProcedureCheck[];
  lessonCount?: number; lessonsDone?: number;
};
export const procedureApi = (spaceId: string) => '/spaces/' + spaceId + '/procedure-tasks';
export const localTime = (iso: string) => new Date(iso).toLocaleString(undefined, {
  dateStyle: 'medium', timeStyle: 'short',
});

// Compute schedule transitions against the server clock. Never open a form
// locally. The server determines whether the next window is actually open.
export function nextTransition(rows: { checks: ProcedureCheck[] }[], serverTime?: string) {
  const now = serverTime ? Date.parse(serverTime) : Date.now();
  let wait = Infinity;
  for (const row of rows) for (const c of row.checks ?? []) {
    if (c.state !== 'upcoming' && c.state !== 'open') continue;
    const at = Date.parse(c.state === 'open' ? c.closesAt : c.opensAt);
    if (at >= now) wait = Math.min(wait, at - now);
  }
  return wait;
}
