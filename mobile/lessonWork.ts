import type { Assignment, PageLesson } from '../web/src/lib/learningCalendar';
import { personalSession } from './offline';
import { request, type Session, type Space } from './session';
import {
  checkedIssue, checkedTask, homeWork, inSpace, lessonSource, matchingTask, sameWorkspace, workError,
  type HomeWork, type LessonSource, type WorkItem, type WorkRead,
} from './work';

type Step = PageLesson & { completed: number };
export type LessonWork = { source: LessonSource; steps: Step[]; work: HomeWork };
type Failure = Exclude<WorkRead, { status: 'ready' }>;
const changed = { status: 'changed' } as const;
const denied = { status: 'denied' } as const;

export function nextSteps(source: LessonSource, paths: Assignment[]) {
  const steps: Step[] = [];
  for (const position of source.positions) {
    const matches = paths.filter(path => path?.id === position.pathId);
    const [path] = matches;
    if (matches.length !== 1 || !inSpace(path, source.scope.space) || path.nextPageId !== source.pageId ||
        path.nextPageTitle !== source.title || path.nextIndex !== position.index || path.title !== position.title ||
        path.total !== position.total || !Number.isSafeInteger(path.done) || path.done < 0 || path.done >= path.total) continue;
    steps.push({ ...position, completed: path.done });
  }
  return steps;
}

// A reference alone says nothing about assignment. Keep only the intersection
// with this member's open issues. Never retain names, other references or URLs.
function linkedIssues(work: HomeWork, pageId: string, connections: any) {
  const refs = connections?.references;
  if (!Array.isArray(refs) || refs.length > 100 || typeof connections.more !== 'boolean' ||
      !inSpace(connections, work.space)) return { items: [], incomplete: true };
  const items = work.issues.items.filter(issue => {
    if (issue.kind !== 'issue') return false;
    const matches = refs.filter(r => r?.kind === 'issue' && r.id === issue.id);
    const [ref] = matches;
    return matches.length === 1 && inSpace(ref, work.space) && ref.sourceKind === 'page' &&
      ref.sourceId === pageId && ref.assigned === 'person' && ref.version === issue.version && ref.title === issue.title;
  });
  return { items, incomplete: connections.more || work.issues.incomplete };
}

// Check the source, assignment and selected Work item in the same scope on
// every tap. No cache fallback, procedure enrollment or private review links.
async function inspect(s: Session, space: Space, source: LessonSource, current: () => boolean,
  { expectedDone, previous, item }: { expectedDone?: number; previous?: LessonWork; item?: WorkItem }) {
  const authorized = () => current() && sameWorkspace(s, space, source.scope) && (!!s.connection || personalSession(s));
  if (!authorized()) return denied;
  try {
    const list = await request(s, '/spaces/' + space.id + '/mytasks');
    if (!authorized()) return denied;
    if (!inSpace(list, space.id) || list.pathsEnabled !== true || !Array.isArray(list.paths)) return changed;
    const steps = nextSteps(source, list.paths);
    // The next page can stay the same while another step changes. Check
    // the count from the assignment preview before reading page details.
    if (expectedDone !== undefined && (steps.length !== 1 || steps[0].completed !== expectedDone)) return changed;
    if (!steps.length || previous && (steps.length !== previous.steps.length || steps.some((step, i) => {
      const old = previous.steps[i];
      return step.pathId !== old.pathId || step.index !== old.index || step.completed !== old.completed;
    }))) return changed;

    const work = homeWork(s, space.id, list, undefined, false);
    if (!work) return changed;
    work.tasks.items = work.tasks.items.filter(row => {
      if (row.kind !== 'task' || row.pageId !== source.pageId) return false;
      if (row.revision === source.revision && row.pageTitle === source.title) return true;
      work.tasks.incomplete = true;
      return false;
    });
    if (item?.kind === 'task' && !matchingTask(work, item)) return changed;
    if (item?.kind === 'issue' && checkedIssue(space.id, work, item).status !== 'ready') return changed;

    const path = '/pages/' + source.pageId;
    const page = (await request(s, path))?.page;
    if (!authorized()) return denied;
    const fresh = lessonSource(source.scope, page);
    if (!fresh || fresh.pageId !== source.pageId || fresh.historyId !== source.historyId ||
        fresh.revision !== source.revision || fresh.title !== source.title || steps.some(step =>
          !fresh.positions.some(p => p.pathId === step.pathId && p.index === step.index &&
            p.total === step.total && p.title === step.title))) return changed;

    if (!s.connection && item?.kind !== 'task' && work.issues.items.length) {
      const result = await request(s, path + '/backlinks?references=1');
      if (!authorized()) return denied;
      if (!inSpace(result, space.id) || result.trail?.workingCopy || result.trail?.superseded) return changed;
      work.issues = linkedIssues(work, source.pageId, result.connections);
    }
    return { status: 'ready', review: { work, steps, source }, page } as const;
  } catch (error) {
    return workError(error);
  }
}

export async function reviewLesson(s: Session, space: Space, source: LessonSource, current: () => boolean,
  expectedDone?: number):
  Promise<Failure | { status: 'ready'; review: LessonWork }> {
  const result = await inspect(s, space, source, current, { expectedDone });
  return result.status === 'ready' ? { status: 'ready', review: result.review } : result;
}

export async function readLessonItem(s: Session, space: Space, review: LessonWork, item: WorkItem,
  current: () => boolean): Promise<WorkRead> {
  const group = item.kind === 'task' ? review.work.tasks : review.work.issues;
  if (!group.items.includes(item) || (s.connection && item.kind === 'issue')) return denied;
  const result = await inspect(s, space, review.source, current, { previous: review, item });
  if (result.status !== 'ready') return result;
  return item.kind === 'issue' ? checkedIssue(space.id, result.review.work, item)
    : checkedTask(space.id, result.page, item);
}
