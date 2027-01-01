import { useState } from 'react';
import { ArrowUpRight, ChevronDown } from 'lucide-react';
import { Link } from 'react-router-dom';
import { ApiError } from '../lib/api';
import { editionUrl, lessonUrl, type Assignment, type PathSummary, type ProcedureTask, type TaskList } from '../lib/learningCalendar';
import { useOperation, useRefresh } from '../lib/operation';
import { approvedUrl, type SourceReturn } from '../lib/sourceReturn';
import { useApiResource } from '../lib/useApiResource';
import { useApp } from '../stores/app';
import type { Detail } from '../work/model';
import type { Connections, Trail } from './Connections';

type Scope = { space: string; user: string };
type Course = {
  pathId: string; title: string; total?: number;
  editionId?: string; number?: number; releaseId?: string; live?: Assignment;
};
type Lesson = { pageId: string; title: string };
type EditionRead = {
  edition: { id: string; number: number; snapshot: { lessons: Lesson[] };
    assignment?: { assignedAt: string } | null; procedureState?: 'current' | 'superseded' };
  currentAssignment?: { releaseId: string };
};
const link = 'inline-flex min-h-11 max-w-full items-center gap-1.5 font-medium text-set-accent underline-offset-4 hover:underline';
const validId = (value: string) => /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(value);
const courseKey = (c: Course) => [c.pathId, c.editionId, c.releaseId].join(':');

function ReadError({ error, what, retry }: { error: Error; what: string; retry: () => void }) {
  const denied = error instanceof ApiError && [401, 402, 403, 404].includes(error.status);
  return <p role="alert">{denied ? what[0].toUpperCase() + what.slice(1) + ' unavailable.' :
    error instanceof TypeError && !navigator.onLine ? 'You’re offline. Reconnect and try again.' :
    'Couldn’t check ' + what + '.'}{' '}
    <button className={link} type="button" onClick={retry}>Retry</button>
  </p>;
}

export default function LearningReview({ space, user, list, procedures = [], refreshing }: Scope & {
  list: TaskList; procedures: ProcedureTask[]; refreshing: boolean;
}) {
  const local = useApp(s => s.spaces.some(item => item.id === space && !item.cloud));
  const [selected, select] = useState('');
  if (!local) return null;
  // Use the member's assignments, including completed editions. A started
  // path, a page topic or a citation doesn't establish an assignment.
  const courses: Course[] = [
    ...procedures.filter(t => t.active && t.releaseId && t.editionId).map(t => ({ ...t, total: t.lessonCount })),
    ...(list.editionAssignments ?? []),
    ...(list.paths ?? []).map(p => ({ pathId: p.id, title: p.title, total: p.total, live: p })),
  ];
  if (!courses.length && !selected) return null;
  const course = courses.find(c => courseKey(c) === selected);
  const valid = course && validId(course.pathId) && (course.live || (course.editionId && validId(course.editionId))) &&
    (course.releaseId === undefined || validId(course.releaseId));
  return <section aria-labelledby="lesson-sources" className="mt-6 border-b border-set-border pb-3 text-sm [overflow-wrap:anywhere]">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 id="lesson-sources" className="text-xl font-semibold">Lesson sources</h2>
      <select className="set-input min-h-11 min-w-0 max-w-full sm:!w-auto sm:max-w-md" aria-label="Assignment"
        value={course ? selected : ''} onChange={e => select(e.target.value)}>
        <option value="">Choose an assignment</option>
        {courses.map(c => <option key={courseKey(c)} value={courseKey(c)}>
          {c.title} · {c.releaseId ? 'Approved procedure' : c.editionId ? 'Edition ' + c.number : 'Live path'}
        </option>)}
      </select>
    </div>
    {selected && (refreshing ? <p role="status">Checking assignment…</p> :
      !valid ? <p role="status">Assignment unavailable.</p> :
      <LessonIndex key={selected} space={space} user={user} course={course}/>)}
  </section>;
}

function LessonIndex({ course, space, user }: Scope & { course: Course }) {
  const { pathId, editionId, releaseId } = course;
  const pages = useApp(s => s.pages);
  const ready = useApp(s => s.pagesReady);
  const problem = useApp(s => s.pageListError);
  const refresh = useApp(s => s.refreshPages);
  const [open, toggle] = useState<string>();
  const live = useApiResource<{ path: Pick<PathSummary, 'id' | 'space_id' | 'assignees' | 'procedure' | 'items'> }>(
    editionId ? null : '/paths/' + pathId);
  const frozen = useApiResource<EditionRead>(editionId ? '/v1/spaces/' + space + '/courses/' + pathId + '/editions/' + editionId : null);
  const read = editionId ? frozen : live;
  if (read.loading) return <p role="status" className="py-3">Checking lessons…</p>;
  if (read.error) return <ReadError error={read.error} what="lessons" retry={read.reload}/>;

  const path = live.data?.path;
  const edition = frozen.data?.edition;
  const titles = new Map(pages.map(p => [p.id, p.title]));
  const next = course.live?.nextIndex;
  let lessons: Lesson[] | undefined;
  if (edition && edition.id === editionId && (releaseId
    ? edition.procedureState === 'current' && frozen.data?.currentAssignment?.releaseId === releaseId
    : !edition.procedureState && edition.number === course.number && edition.assignment?.assignedAt)) {
    lessons = edition.snapshot.lessons;
  } else if (path && path.id === pathId && path.space_id === space && !path.procedure && path.assignees?.includes(user) &&
    (next == null || path.items[next]?.pageId === course.live?.nextPageId)) {
    lessons = path.items.map(({ pageId }) => ({ pageId, title: titles.get(pageId) || 'Untitled page' }));
  }
  if (!lessons || (course.total !== undefined && lessons.length !== course.total))
    return <p role="status" className="py-3">This assignment changed. <Link className={link} to={'/app/space/' + space + '/tasks'}>Check My Tasks</Link></p>;
  if (!lessons.length) return <p role="status" className="py-3">No lessons in this assignment.</p>;
  if (problem) return <p role="alert">Couldn’t check source pages.{' '}
    <button type="button" className={link} onClick={() => void refresh(space)}>Retry</button></p>;
  if (!ready) return <p role="status">Checking source pages…</p>;
  return (
    <ol className="mt-2 divide-y divide-set-border">
      {lessons.map(({ pageId, title }, index) => {
        const id = index + ':' + pageId;
        const hasPage = validId(pageId) && titles.has(pageId);
        const available = !!edition || hasPage;
        const expanded = available && open === id;
        return <li key={id}>
          <button type="button" disabled={!available} aria-expanded={expanded} onClick={() => toggle(expanded ? undefined : id)}
            className="group flex min-h-12 w-full items-center gap-3 py-2 text-left">
            <span className="shrink-0 tabular-nums text-set-dim">Lesson {index + 1}</span>
            <span className="min-w-0 flex-1 font-medium group-hover:underline">{available ? title : 'Page unavailable'}</span>
            {available && <ChevronDown size={16} aria-hidden className={expanded ? 'rotate-180' : ''}/>}
          </button>
          {expanded && <LessonSource space={space} user={user} course={course} pageId={pageId}
            index={index} hasPage={hasPage} number={edition?.number}/>}
        </li>;
      })}
    </ol>
  );
}

function matchesLesson(trail: Trail, source: SourceReturn, total?: number) {
  if (trail.superseded !== false) return false;
  if (source.approved) return trail.editionUrl === approvedUrl(source);
  if (trail.workingCopy || trail.editionUrl !== null) return false;
  // A text edition freezes its own positions. Work can only refer to the
  // underlying live page, never to that edition's wording.
  if (!source.lesson) return true;
  const { pathId, index } = source.lesson;
  return trail.lessons?.some(step => step.assigned && step.pathId === pathId &&
    step.index === index && step.total === total);
}

function LessonSource({ space, user, course, pageId, index, hasPage, number }: Scope & {
  course: Course; pageId: string; index: number; hasPage: boolean; number?: number;
}) {
  const { pathId, editionId, releaseId } = course;
  const { data, loading, error, reload } = useApiResource<{ connections?: Connections; trail?: Trail }>(
    hasPage ? '/pages/' + pageId + '/backlinks?references=1' : null);
  useRefresh(['set:issue-updated', 'set:remote-page-update', 'set:memory-updated'], reload);
  const trail = data?.trail;
  const edition = editionId && editionUrl(space, pathId, editionId);
  const source: SourceReturn = { space, user, pageId };
  if (releaseId && editionId) source.approved = { pathId, editionId, releaseId, index };
  if (!editionId) source.lesson = { pathId, index };
  const matches = !loading && !error && trail && matchesLesson(trail, source, course.total);
  const fixed = !!edition && !releaseId;
  return <div className="mb-3 flex flex-wrap items-center gap-x-6 border-l-2 border-set-accent pl-4">
    {(fixed || matches) &&
      <Link className={link} to={edition || lessonUrl(space, pathId, pageId, index)}
        state={releaseId ? { fromSource: source } : undefined}>
        {fixed ? 'Open edition ' + number : 'Open lesson ' + (index + 1) + (edition ? ' · Edition ' + number : '')}
        <ArrowUpRight size={15} aria-hidden/>
      </Link>}
    {loading ? <p role="status">Checking source and Work…</p> :
      error ? <ReadError what="page links" error={error} retry={reload}/> :
      !trail ? <p role="status">Source page unavailable.</p> :
      !matches ? <p role="status" className="text-set-warn">{trail.superseded ? 'Source page superseded.' :
        'The source page no longer matches this lesson.'}</p> :
      <WorkReferences source={source} connections={data.connections}/>}
    {matches && trail.workingCopy && <span className="text-set-warn">The working copy has changes.</span>}
  </div>;
}

// Backlinks include checkboxes and outcome evidence. Only read_issue can
// confirm a current reference. Resolve one candidate at a time.
function WorkReferences({ source, connections }: { source: SourceReturn; connections?: Connections }) {
  const [selected, select] = useState('');
  if (!connections) return <p role="status">Work links unavailable.</p>;
  const issues = connections.references.filter(r => r.kind === 'issue' && r.sourceKind === 'page' &&
    r.sourceId === source.pageId && validId(r.id));
  const choose = issues.length > 1 || connections.more;
  const issue = choose ? issues.find(r => r.id === selected) : issues[0];
  return <div className="flex min-w-0 flex-wrap items-center gap-x-3 text-set-dim">
    {connections.more && <span>Work results may be incomplete.</span>}
    {!issues.length && !connections.more && <span role="status">No linked Work issues.</span>}
    {choose && issues.length > 0 && <select className="set-input min-h-11 min-w-0 max-w-full sm:!w-auto sm:max-w-md" aria-label="Work issue"
      value={selected} onChange={e => select(e.target.value)}>
      <option value="">Choose an issue to check</option>
      {issues.map(r => <option key={r.id} value={r.id}>{r.title}</option>)}
    </select>}
    {issue && <IssueReference key={issue.id} source={source} issueId={issue.id} version={issue.version}/>}
  </div>;
}

function IssueReference({ source, issueId, version }: { source: SourceReturn; issueId: string; version: number }) {
  const { space, pageId, approved } = source;
  const { data, loading, error, reload } = useOperation<Detail>(space, 'read_issue', { issueId });
  if (loading) return <span role="status">Checking Work…</span>;
  if (error) return <ReadError what="Work reference" error={error} retry={reload}/>;
  if (data?.issue.id !== issueId || !(data.issue.version >= version)) return <span role="status">Work reference unavailable.</span>;
  const url = approvedUrl(source) ?? '/app/space/' + space + '/page/' + pageId;
  const refs = [...data.sources, ...data.evidence].filter(s => s.ref.kind === 'page' && s.ref.id === pageId && s.ref.task === undefined);
  const current = refs.find(s => s.status === 'current' && s.url === url && s.ref.releaseId === (approved?.releaseId ?? null));
  if (!current) return <span role="status" className="text-set-warn">
    {refs.some(s => s.status === 'changed') ? 'Work reference changed.' :
      refs.some(s => s.status === 'unavailable') ? 'Work reference unavailable.' : 'No matching Work reference.'}
  </span>;
  const fromSource = approved ? { ...source, approved: { ...approved, issueId } } : source;
  return <span role="status" className="flex min-w-0 flex-wrap items-center gap-x-2">
    <span>{data.sources.includes(current) ? 'Current Work source' : 'Current Work evidence'}
      {!approved && !source.lesson && ' (live page only)'}</span>
    <Link to={'/app/space/' + space + '/work/' + issueId} state={approved || source.lesson ? { fromSource } : undefined} className={link}>
      <span>{data.issue.title} · v{data.issue.version}</span><ArrowUpRight size={15} aria-hidden className="shrink-0"/>
    </Link>
  </span>;
}
