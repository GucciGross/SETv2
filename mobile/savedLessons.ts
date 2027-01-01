import { nextSteps } from './lessonWork';
import { personalSession, savedCopies } from './offline';
import type { Session, Space } from './session';
import type { Assignment, PageTask } from '../web/src/lib/learningCalendar';
import { checkedTask, homeScope, inSpace, lessonSource, sameWorkspace, savedPageTasks,
  type HomeScope, type HomeWork, type LessonSource, type WorkItem } from './work';

export const lessonPreviewLimit = 6;
export type SavedLesson = {
  key: string;
  scope: HomeScope;
  pageId: string;
  title: string;
  text: string;
  savedAt: number;
  expiresAt: number;
  stale: () => boolean;
  step: ReturnType<typeof nextSteps>[number];
};

function lessonKey(source: LessonSource, step: SavedLesson['step']) {
  // A saved position must also survive the same assignment checks as Work.
  const { origin, user, space } = source.scope;
  return JSON.stringify([origin, user, space, step.pathId, step.index, source.pageId, source.historyId, source.revision,
    step.completed, step.total, step.title, source.title]);
}

// Match the same path, page and position as a Work review. This is a
// snapshot for reading only. A note title or link never selects a lesson.
export async function savedLessons(session: Session, space: Space, current = () => true, firstOnly = false): Promise<SavedLesson[]> {
  const scope = homeScope(session, space.id);
  const copies = savedCopies(session);
  const active = () => current() && !copies.stale() && personalSession(session) && sameWorkspace(session, space, scope);
  if (!active()) return [];
  const home = await copies.read('/spaces/' + space.id + '/mytasks');
  const list = home?.data;
  if (!active() || !home || !inSpace(list, space.id) || list.pathsEnabled !== true || !Array.isArray(list.paths)) return [];

  // Bound the text held while writing. Repeated pages only need one lookup.
  // Missing or stale copies don't displace a readable lesson.
  const lessons: SavedLesson[] = [];
  const paths: Assignment[] = list.paths;
  const ids = new Set(paths.flatMap(path => path?.nextPageId ? [path.nextPageId] : []));
  for (const id of await copies.recentPages(ids)) {
    if (!active()) return [];
    const copy = await copies.read('/pages/' + id);
    if (!active()) return [];
    const page = copy?.data?.page;
    const source = lessonSource(scope, page);
    if (!copy || !source || source.pageId !== id || typeof page.markdown !== 'string' || !page.markdown.trim()) continue;
    const now = Date.now();
    if ([home, copy].some(row => !Number.isSafeInteger(row.savedAt) || row.savedAt > now || row.expiresAt <= now)) continue;
    for (const step of nextSteps(source, paths)) {
      lessons.push({ key: lessonKey(source, step), scope, pageId: id, stale: copies.stale,
        expiresAt: Math.min(home.expiresAt, copy.expiresAt),
        title: source.title, step, text: page.markdown, savedAt: copy.savedAt });
      if (firstOnly || lessons.length === lessonPreviewLimit) return lessons;
    }
  }
  return lessons;
}

export type SavedCheckbox = Pick<PageTask, 'index' | 'text'>;
const stale = { status: 'stale' } as const;
const unknown = { status: 'unknown' } as const;

// Resolve both copies again on entry and on selection. Home may have
// advanced to another occurrence, or a queued edit may have evicted the page.
async function savedPageWork(session: Session, space: Space, scope: HomeScope, pageId: string,
  current: () => boolean) {
  const copies = savedCopies(session);
  const active = () => current() && !copies.stale() && personalSession(session) &&
    sameWorkspace(session, space, scope);
  if (!active()) return unknown;
  const [home, copy, edit] = await Promise.all([
    copies.read('/spaces/' + space.id + '/mytasks'),
    copies.read('/pages/' + pageId),
    copies.queuedEdit(space.id, pageId),
  ]);
  if (!active()) return unknown;
  if (!home || !copy) return stale;
  const now = Date.now();
  if ([home, copy].some(row => !Number.isSafeInteger(row.savedAt) || row.savedAt > now)) return unknown;
  const expiresAt = Math.min(home.expiresAt, copy.expiresAt);
  if (expiresAt <= now) return stale;
  const list = home.data, page = copy.data?.page;
  const source = lessonSource(scope, page);
  if (!inSpace(list, space.id) || list.pathsEnabled !== true || !Array.isArray(list.paths) ||
      !source || source.pageId !== pageId || typeof page.markdown !== 'string') return stale;
  if (!Array.isArray(list.tasks)) return unknown;

  const { items, incomplete } = savedPageTasks(page, list.tasks);
  const saved = { status: 'saved', tasksAt: home.savedAt, pageAt: copy.savedAt, edit, expiresAt, stale: copies.stale } as const;
  return { status: 'ready', saved, page, source, steps: nextSteps(source, list.paths), items, incomplete } as const;
}

export async function savedLessonWork(session: Session, space: Space, lesson: SavedLesson,
  selected?: SavedCheckbox, current = () => true) {
  const result = await savedPageWork(session, space, lesson.scope, lesson.pageId, current);
  if (result.status !== 'ready') return result;
  const { page, source, steps, items, incomplete } = result;
  const step = steps.find(s => s.pathId === lesson.step.pathId && s.index === lesson.step.index);
  if (lesson.stale() || lesson.expiresAt <= Date.now() || page.markdown !== lesson.text || source.title !== lesson.title ||
      !step || lessonKey(source, step) !== lesson.key || step.title !== lesson.step.title ||
      step.total !== lesson.step.total || step.completed !== lesson.step.completed) return stale;
  // Refreshing the cache must not extend an already open reader's lifetime.
  const saved = { ...result.saved, expiresAt: Math.min(lesson.expiresAt, result.saved.expiresAt) };
  if (!selected) return { ...saved, incomplete, items: items.map(({ index, text }) => ({ index, text })) };
  const item = items.find(row => row.index === selected.index && row.text === selected.text);
  if (!item) return stale;
  const check = checkedTask(space.id, page, item);
  if (check.status !== 'ready' || !check.source) return stale;
  return { ...saved, excerpt: check.source, target: { start: item.start, end: item.end } };
}

// Start at the selected shared checkbox, independent of the six recent
// lessons. Only the assignment positions are needed until the learner taps.
export type TaskLesson = Pick<SavedLesson, 'key' | 'step' | 'savedAt' | 'expiresAt' | 'stale'>;
export async function savedTaskLessons(session: Session, space: Space, work: HomeWork, item: WorkItem,
  selected?: TaskLesson, current = () => true) {
  if (item.kind !== 'task' || !work.tasks.items.includes(item) || work.offlineAt == null) return unknown;
  const scope = homeScope(session, space.id);
  const result = await savedPageWork(session, space, work, item.pageId, current);
  if (result.status !== 'ready') return result;
  const { saved, steps, source, page, items } = result;
  const match = items.find(row => row.index === item.index && row.text === item.text);
  if (!match || saved.tasksAt !== work.offlineAt || source.title !== item.pageTitle ||
      source.revision !== item.revision || !steps.length) return stale;
  const choices = steps.map(step => ({
    key: lessonKey(source, step), step, savedAt: saved.pageAt, expiresAt: saved.expiresAt, stale: saved.stale,
  }));
  if (!selected) return { ...saved, choices };
  const exact = choices.find(row => row.key === selected.key);
  if (!exact || selected.stale() || selected.expiresAt <= Date.now() || selected.savedAt !== saved.pageAt) return stale;
  const lesson: SavedLesson = { ...exact, scope, pageId: source.pageId, title: source.title, text: page.markdown };
  return { ...saved, lesson, target: { start: match.start, end: match.end } };
}
