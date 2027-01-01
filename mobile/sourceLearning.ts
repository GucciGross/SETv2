import { assignmentUrl, editionUrl, lessonUrl, procedureApi, type Assignment, type PageLesson, type ProcedureUses } from '../web/src/lib/learningCalendar';
import { browserTarget, type AgendaItem, type AssignedCourse, type AssignmentRecord, type AssignmentRow,
  type AssignmentWork, type loadLesson, type loadPreview } from './learning';
import { personalSession } from './offline';
import { request, type Session } from './session';
import { inSpace, lessonPosition as lesson } from './work';

const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const identifier = new RegExp('^' + uuid + '$');
const edition = new RegExp('^/app/space/(' + uuid + ')/paths\\?path=(' + uuid + ')&edition=(' + uuid + ')$');
const validId = (id: unknown) => typeof id === 'string' && identifier.test(id);
const positive = (n: number) => Number.isSafeInteger(n) && n > 0;
const validTitle = (value: unknown) => typeof value === 'string' && value.length <= 1000 && !!value.trim();
export const releaseLimit = 20;
export const lessonLimit = 40;

// This is guidance for the page itself, separate from approvals citing it.
// Accept only the exact relative route emitted by guidance_pages.
function guidance(space: string, value: unknown) {
  const match = typeof value === 'string' && edition.exec(value);
  if (match && match[1] === space) return editionUrl(space, match[2], match[3]);
}

function lessons(rows: unknown, space: string) {
  if (rows == null) return [];
  // A final extra position signals truncation. Keep invalid slots visible as
  // an incomplete result, including after re-projecting a saved page.
  return Array.isArray(rows) ? rows.slice(0, lessonLimit + 1).map(row => inSpace(row, space) ? lesson(row) : null) : [null];
}

// cached() applies this before writing and again on offline reads. Never merge
// the private backlinks response into the shared Library / Home page copy.
export function readerPage(data: any, space: string, id: string) {
  const page = data?.page;
  if (page?.space_id !== space || !inSpace(page, space) || page.id !== id) throw Error('Wrong workspace');
  const { space_id, title, markdown, content, revision, history_id, activeReleaseId, workingCopy, superseded } = page;
  return { page: {
    id, space_id, title, markdown, content, revision, history_id, activeReleaseId, workingCopy, superseded,
    lessons: page.is_template || page.deleted_at ? [] : lessons(page.lessons, space), editionUrl: guidance(space, page.editionUrl),
  } };
}

export type LearningSource = {
  id: string;
  space: string;
  savedAt?: number;
  lessons: (PageLesson | null)[];
  editionUrl?: string;
  superseded?: boolean;
};

type Release = ProcedureUses['releases'][number];
function citation(row: Release): Release | null {
  if (!validId(row?.releaseId) || !validId(row.editionId) || !validId(row.pathId) || !validId(row.observationId) ||
      !validTitle(row.title) || !positive(row.number) || !positive(row.observationVersion) ||
      typeof row.current !== 'boolean' || typeof row.changed !== 'boolean') return null;
  const { releaseId, editionId, pathId, title, number, observationId, observationVersion, current, changed } = row;
  return { releaseId, editionId, pathId, title, number, observationId, observationVersion, current, changed };
}

export type Relationships = {
  status: 'ready' | 'offline' | 'personal' | 'unavailable' | 'failed' | 'denied';
  releases?: (Release | null)[];
  more?: boolean;
  lessons: (PageLesson | null)[];
  editionUrl?: string;
};

function inWorkspace(session: Session, space: string, source: LearningSource) {
  return source.space === space && validId(space) && validId(source.id) && !!session.userId &&
    (!session.connection || session.connection.workspace === space);
}

export async function sourceLearning(session: Session, space: string, source: LearningSource): Promise<Relationships> {
  if (!inWorkspace(session, space, source)) return { status: 'denied', lessons: [] };
  if (source.savedAt != null) return { status: 'offline', lessons: source.lessons };
  const page = { lessons: source.lessons, editionUrl: source.superseded ? undefined : source.editionUrl };
  if (!personalSession(session)) return { ...page, status: 'personal' };

  // GET /api/pages/:id/backlinks?references=1 is personal and private, no-store.
  // Connect does not delegate this route. Keep only the fields we display.
  try {
    const trail = (await request(session, '/pages/' + source.id + '/backlinks?references=1'))?.trail;
    if (!personalSession(session)) return { status: 'denied', lessons: [] };
    if (!trail || typeof trail !== 'object' || Array.isArray(trail)) return { ...page, status: 'unavailable' };
    // Null is authoritative (e.g. Learning Paths was disabled after opening the page).
    const related = {
      lessons: trail.lessons === undefined ? page.lessons : lessons(trail.lessons, space),
      editionUrl: source.superseded || trail.superseded ? undefined :
        trail.editionUrl === undefined ? page.editionUrl : guidance(space, trail.editionUrl),
    };
    // pageTrail omits uses when there are no visible approvals. A missing
    // trail or an incomplete uses envelope cannot establish an empty list.
    const uses: ProcedureUses | undefined = trail.uses;
    if (uses === undefined && typeof trail.workingCopy === 'boolean' && typeof trail.superseded === 'boolean')
      return { ...related, status: 'ready' };
    if (!Array.isArray(uses?.releases) || typeof uses.more !== 'boolean')
      return { ...related, status: 'unavailable' };
    return {
      ...related, status: 'ready',
      releases: uses.releases.slice(0, releaseLimit).map(citation),
      more: uses.more || uses.releases.length > releaseLimit,
    };
  } catch (error) {
    if ([401, 402, 403, 404].includes((error as { status?: number })?.status ?? 0))
      return { status: 'denied', lessons: [] };
    return { status: 'failed', lessons: source.lessons };
  }
}

// The web reader checks edition access or the exact live path, page and
// zero-based position. Neither a memory ID nor a release ID is a lesson URL.
export type LearningLink = Release | PageLesson | string;
export function learningTarget(session: Session, space: string, source: LearningSource, row: LearningLink) {
  if (!inWorkspace(session, space, source) || source.savedAt != null ||
      (!session.connection && !personalSession(session))) return;
  const url = typeof row === 'string' ? guidance(space, row) :
    'editionId' in row ? citation(row) && editionUrl(space, row.pathId, row.editionId) :
    lesson(row) && lessonUrl(space, row.pathId, source.id, row.index);
  if (url) return browserTarget(session, space, { url });
}

// A saved preview is never proof of the next assigned position. Recheck
// without writing to the cache, listing procedures or requesting completion.
export async function checkSavedLesson(session: Session, space: string, { item, step }: AssignmentWork,
  preview: Awaited<ReturnType<typeof loadPreview>>, current: () => boolean):
  Promise<'ready' | 'changed' | 'denied' | 'ended' | 'failed'> {
  if (!current() || (session.connection ? session.connection.workspace !== space : !personalSession(session))) return 'denied';
  if (!step || ![space, step.pathId, step.pageId, preview.historyId].every(validId) ||
      !Number.isSafeInteger(step.index) || step.index < 0 || !item.progress ||
      (item.destination && item.destination.title !== preview.title) ||
      item.url !== lessonUrl(space, step.pathId, step.pageId, step.index)) return 'changed';
  try {
    const list = await request(session, '/spaces/' + space + '/mytasks');
    if (!current()) return 'denied';
    const paths: Assignment[] = Array.isArray(list?.paths) ? list.paths.filter((p: Assignment) => p?.id === step.pathId) : [];
    const [path] = paths;
    if (!inSpace(list, space) || list.pathsEnabled !== true || paths.length !== 1 || !inSpace(path, space) ||
        path.nextIndex !== step.index || path.nextPageId !== step.pageId || path.title !== item.title ||
        path.nextPageTitle !== preview.title || path.done !== item.progress[0] || path.total !== item.progress[1] ||
        path.done >= path.total) return 'changed';
    const page = (await request(session, '/pages/' + step.pageId))?.page;
    if (!current()) return 'denied';
    if (page?.space_id !== space || page.id !== step.pageId || page.history_id !== preview.historyId ||
        page.title !== preview.title || page.workingCopy || page.superseded || page.is_template || page.deleted_at ||
        !Array.isArray(page.lessons)) return 'changed';
    const positions = page.lessons.filter((l: PageLesson) => l?.pathId === step.pathId && l.index === step.index);
    const position = positions.length === 1 && lesson(positions[0]);
    return position && position.assigned && !position.done && position.title === path.title && position.total === path.total
      ? 'ready' : 'changed';
  } catch (error) {
    const status = (error as { status?: number })?.status;
    if (status === 401) return 'ended';
    if (status === 402 || status === 403) return 'denied';
    return status === 404 || status === 409 ? 'changed' : 'failed';
  }
}

// Only an actual Required row can be a next step. A schedule, matching
// title or receipt for the same edition doesn't identify a new assignment.
export function currentWorkIndex(rows: AssignmentRow[], record: AssignmentRecord) {
  if (record.source !== 'procedure' || record.active !== false ||
      ![record.space, record.pathId, record.releaseId].every(validId)) return -1;
  return rows.findIndex(row => row.kind === 'work' && row.procedure?.active === true &&
    row.procedure.pathId === record.pathId && row.procedure.releaseId !== record.releaseId &&
    validId(row.procedure.releaseId) && validId(row.procedure.editionId) &&
    row.item.url === assignmentUrl(record.space, row.procedure));
}

const timestamp = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value));
const editionPath = (space: string, pathId: string, editionId: string) =>
  '/v1/spaces/' + space + '/courses/' + pathId + '/editions/' + editionId;

export function canReviewAssignment(session: Session, space: string, row: AssignedCourse | AssignmentRecord) {
  return personalSession(session) && row.space === space &&
    row.reviewer?.origin === session.origin && row.reviewer.userId === session.userId;
}

type Outline = {
  number: number; publishedAt: string; assignedAt: string;
  lessons: { title: string; completedAt?: string }[];
};

// A page can occur more than once. Keep only titles and the learner's
// receipt for each position, never the lesson body, recall or attachments.
function assignedOutline(edition: any, editionId: string, total: number): Outline | undefined {
  const snapshot = edition?.snapshot?.lessons;
  if (edition?.id !== editionId || !positive(edition.number) || !timestamp(edition.publishedAt) ||
      !timestamp(edition.assignment?.assignedAt) || !Array.isArray(snapshot) || snapshot.length !== total ||
      !Array.isArray(edition.receipts) || edition.receipts.length > total) return;
  const receipts = new Map<number, string>();
  for (const row of edition.receipts) {
    if (!Number.isInteger(row?.index) || row.index < 0 || row.index >= total ||
        receipts.has(row.index) || !timestamp(row.completedAt)) return;
    receipts.set(row.index, row.completedAt);
  }
  const lessons = [];
  for (const [index, lesson] of snapshot.entries()) {
    if (!validId(lesson?.pageId) || !validTitle(lesson.title) || typeof lesson.markdown !== 'string') return;
    lessons.push({ title: lesson.title as string, completedAt: receipts.get(index) });
  }
  return { number: edition.number, publishedAt: edition.publishedAt, assignedAt: edition.assignment.assignedAt, lessons };
}

type CourseOverview =
  | (Outline & { status: 'verified'; url: string; title: string; nextIndex: number })
  | { status: 'replaced' | 'unavailable' | 'denied' | 'offline' | 'failed' };

// Only the selected private edition read can verify this row. Listing
// procedures again can enroll a learner, even though it's a GET.
export async function courseOverview(session: Session, space: string, course: AssignedCourse,
  item: AgendaItem): Promise<CourseOverview> {
  const authorized = () => canReviewAssignment(session, space, course);
  if (!authorized()) return { status: 'denied' };
  const unavailable = { status: 'unavailable' } as const;
  const { pathId, editionId, number, assignment, cycle } = course;
  if (![space, pathId, editionId].every(validId) || !positive(number) || !validTitle(item.title) ||
      !item.progress || item.url !== editionUrl(space, pathId, editionId)) return unavailable;
  const [done, total] = item.progress;
  const url = browserTarget(session, space, item);
  if (!url || !positive(total) || total > lessonLimit || !Number.isInteger(done) || done < 0 || done >= total ||
      (cycle === undefined ? !assignment || item.id !== editionId : !positive(cycle) || !validId(item.id) || !timestamp(item.when)))
    return unavailable;
  if (assignment && (assignment.pathId !== pathId || assignment.editionId !== editionId ||
      assignment.number !== number || assignment.title !== item.title || !timestamp(assignment.assignedAt) ||
      assignment.total !== total || assignment.done !== done)) return unavailable;
  try {
    const result = await request(session, editionPath(space, pathId, editionId));
    if (!authorized()) return { status: 'denied' };
    const edition = result?.edition;
    if (edition?.id !== editionId || edition.number !== number) return unavailable;
    // A procedure can take over even this exact edition. Its assignment
    // and release progress must be opened separately from Required.
    if (edition.procedureState === 'superseded' || edition.procedureState === 'current' || validId(result.currentAssignment?.releaseId))
      return { status: 'replaced' };
    if (edition.procedureState !== undefined || result.currentAssignment !== undefined) return unavailable;
    const outline = assignedOutline(edition, editionId, total);
    if (!outline || edition.snapshot.title !== item.title || edition.receipts.length !== done ||
        (assignment && Date.parse(assignment.assignedAt) !== Date.parse(outline.assignedAt)))
      return unavailable;
    // Match assignedEditions: the first position without a receipt, not
    // the number of receipts. Training rows may omit the edition list.
    const nextIndex = outline.lessons.findIndex(lesson => !lesson.completedAt);
    if (nextIndex < 0 || (assignment?.nextIndex != null && assignment.nextIndex !== nextIndex) ||
        (assignment?.nextPageTitle != null && assignment.nextPageTitle !== outline.lessons[nextIndex].title)) return unavailable;
    return { ...outline, status: 'verified', title: edition.snapshot.title, nextIndex, url };
  } catch (error) {
    const status = (error as { status?: number })?.status;
    if (status === 401 || status === 402 || status === 403) return { status: 'denied' };
    if (error instanceof TypeError || (error instanceof Error && error.name === 'AbortError')) return { status: 'offline' };
    return status === 404 ? unavailable : { status: 'failed' };
  }
}

type EditionReview =
  | (Outline & { status: 'ready'; url: string })
  | { status: 'unavailable' | 'denied' | 'failed' };

// A workspace member can fetch editions they were never assigned. Check
// personal enrollment as well as the immutable snapshot. Neither read goes
// through cached(), the live page reader or the assignment list endpoint.
export async function reviewEdition(session: Session, space: string, record: AssignmentRecord): Promise<EditionReview> {
  const authorized = () => canReviewAssignment(session, space, record);
  if (!authorized()) return { status: 'denied' };
  const unavailable = { status: 'unavailable' } as const;
  if (record.source === 'path' || ![space, record.pathId, record.editionId].every(validId) ||
      !timestamp(record.assignedAt)) return unavailable;
  const { pathId, editionId } = record;
  const url = browserTarget(session, space, { url: editionUrl(space, pathId, editionId) });
  const total = record.source === 'procedure' ? record.lessonCount : record.total;
  if (!url || total == null || !positive(total) || total > lessonLimit) return unavailable;
  try {
    if (record.source === 'procedure') {
      if (!validId(record.releaseId) || typeof record.active !== 'boolean') return unavailable;
      const { task } = await request(session, procedureApi(space) + '/' + record.releaseId);
      if (!authorized()) return { status: 'denied' };
      if (task?.releaseId !== record.releaseId || task.pathId !== pathId || task.editionId !== editionId ||
          task.active !== record.active || task.assignedAt !== record.assignedAt || task.lessonCount !== total ||
          task.lessonsDone !== record.lessonsDone || task.acknowledgedAt !== record.acknowledgedAt) return unavailable;
    }
    const { edition, currentAssignment } = await request(session, editionPath(space, pathId, editionId));
    if (!authorized()) return { status: 'denied' };
    const outline = assignedOutline(edition, editionId, total);
    if (!outline) return unavailable;

    // Managed editions never offer receipt controls. An ordinary edition
    // only opens read-only when every position already has its own receipt.
    if (record.source === 'edition') {
      if (edition.procedureState !== undefined || currentAssignment || edition.number !== record.number ||
          Date.parse(edition.assignment.assignedAt) !== Date.parse(record.assignedAt) ||
          edition.receipts.length !== total) return unavailable;
    } else if (record.active) {
      if (!timestamp(record.acknowledgedAt) || edition.procedureState !== 'current' ||
          currentAssignment?.releaseId !== record.releaseId || !timestamp(currentAssignment.assignedAt) ||
          Date.parse(currentAssignment.assignedAt) !== Date.parse(record.assignedAt)) return unavailable;
    } else if (edition.procedureState !== 'superseded' || currentAssignment) return unavailable;

    // Receipts can predate a reissue. Never count them as release progress.
    return { ...outline, status: 'ready', url };
  } catch (error) {
    const status = (error as { status?: number })?.status;
    if (status === 401 || status === 402 || status === 403) return { status: 'denied' };
    return status === 404 ? unavailable : { status: 'failed' };
  }
}

type Reading = Awaited<ReturnType<typeof loadLesson>>;

// The task identifies an edition position, not a memory citation. Only
// personal sessions can read the Content API. Never open a live page here.
export function procedureTarget(session: Session, space: string, reading: Reading) {
  const { assignment, lesson, index, offlineAt } = reading;
  if (!assignment || offlineAt != null || !personalSession(session) || assignment.space !== space ||
      assignment.origin !== session.origin || assignment.userId !== session.userId ||
      ![space, assignment.pathId, assignment.releaseId, assignment.editionId, lesson.pageId].every(validId) ||
      !positive(assignment.lessonCount) || assignment.lessonCount > lessonLimit ||
      !Number.isSafeInteger(index) || index < 0 || index >= assignment.lessonCount ||
      !validTitle(lesson.title) || typeof lesson.markdown !== 'string') return;
  return browserTarget(session, space, { url: editionUrl(space, assignment.pathId, assignment.editionId) });
}

type ApprovedSource =
  | { status: 'current'; url: string; number: number; publishedAt: string; procedure: string; title: string; text?: string }
  | { status: 'replaced' | 'unavailable' | 'denied' | 'failed' };

// Both endpoints are private, no-store. The edition supplies the number and
// enrollment. The current procedure also checks every source for withdrawal.
export async function approvedSource(session: Session, space: string, reading: Reading): Promise<ApprovedSource> {
  const { assignment, lesson, index } = reading;
  const target = procedureTarget(session, space, reading);
  if (!assignment || !target) return { status: 'denied' };
  const { pathId, releaseId, editionId, lessonCount } = assignment;
  const course = '/v1/spaces/' + space + '/courses/' + pathId;
  try {
    const [{ edition, currentAssignment }, { procedure }] = await Promise.all([
      request(session, course + '/editions/' + editionId),
      request(session, course + '/procedure'),
    ]);
    if (target !== procedureTarget(session, space, reading)) return { status: 'denied' };
    if (edition?.id !== editionId) return { status: 'unavailable' };
    if (edition.procedureState === 'superseded' ||
        (validId(procedure?.releaseId) && procedure.releaseId !== releaseId) ||
        (validId(currentAssignment?.releaseId) && currentAssignment.releaseId !== releaseId))
      return { status: 'replaced' };
    if (edition.procedureState !== 'current' || currentAssignment?.releaseId !== releaseId ||
        !positive(edition.number) || typeof edition.publishedAt !== 'string' || !Number.isFinite(Date.parse(edition.publishedAt)) ||
        procedure?.releaseId !== releaseId || procedure.editionId !== editionId ||
        !validTitle(procedure.title) || !validId(procedure.pageId) ||
        procedure.url !== editionUrl(space, pathId, editionId)) return { status: 'unavailable' };

    // The top-level pageId is the first page only. A single plain lesson
    // omits the array, while repeated pages retain their separate positions.
    const pages = procedure.lessons === undefined && lessonCount === 1 && !lesson.content
      ? [procedure] : procedure.lessons;
    const snapshot = edition.snapshot?.lessons;
    if (!Array.isArray(pages) || pages.length !== lessonCount || pages[0]?.pageId !== procedure.pageId ||
        !Array.isArray(snapshot) || snapshot.length !== lessonCount || snapshot[0]?.pageId !== procedure.pageId ||
        ![snapshot[index], pages[index]].every(page => page?.pageId === lesson.pageId &&
          page.title === lesson.title && page.markdown === lesson.markdown && !!page.content === !!lesson.content))
      return { status: 'unavailable' };
    return {
      status: 'current', url: target, number: edition.number, publishedAt: edition.publishedAt,
      procedure: procedure.title, title: pages[index].title, text: reading.plain ? pages[index].markdown : undefined,
    };
  } catch (error) {
    const status = (error as { status?: number })?.status;
    if (status === 401 || status === 402 || status === 403) return { status: 'denied' };
    return { status: status === 404 ? 'unavailable' : 'failed' };
  }
}
