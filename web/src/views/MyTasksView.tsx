import { useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { ArrowUpRight, Bot, Columns3, CheckSquare, GraduationCap, Loader2, RotateCcw, Search, Square } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useRefresh } from '../lib/operation';
import StarterTaskLink from '../components/onboarding/StarterTaskLink';
import PracticeLink from '../components/PracticeLink';
import SavedPractice from '../components/SavedPractice';
import { useProcedureSchedule, useScheduleRefresh, localTime, requestedAssignment } from '../lib/procedureSchedule';
import { ProcedureAssignment, ProcedureTaskList } from '../components/ProcedureTasks';
import { canImportTraining, editionUrl, pageTaskUrl, partitionEditions, type PageTask, type TaskList, type TrainingCycle } from '../lib/learningPaths';
import { useApiResource } from '../lib/useApiResource';
import AssignmentLink from '../components/AssignmentLink';
import { EditionAssignments } from '../components/EditionAssignmentLink';
import { StudyNotes } from '../components/StudyNotes';
import AskAgent from '../components/AskAgent';
import MyTaskBrief from '../components/connections/MyTaskBrief';
import TaskHelp from '../components/connections/TaskHelp';
import { PrivateChecklists } from '../components/connections/ReplyChecklist';
import { hasAgentWork } from '../lib/inbox';
import { useApp } from '../stores/app';

function RequiredTraining({ spaceId, items }: { spaceId: string; items: TrainingCycle[] }) {
  if (!items.length) return null;
  return <section className="mb-5 divide-y divide-set-border" aria-label="Required training">
    <h2 className="pb-2 text-lg font-semibold">Required training</h2>
    {items.map(x => <div className="flex flex-wrap items-center gap-3 py-4" key={x.rule}>
      <div className="min-w-0 flex-1 basis-48 [overflow-wrap:anywhere]">
        <Link className="font-semibold underline underline-offset-4" to={editionUrl(spaceId,x.pathId,x.editionId)}>{x.title}</Link>
        <p className="mt-1 text-sm text-set-dim">Cycle {x.cycle} · {x.lessonsDone}/{x.lessonCount} lessons ·{' '}
          <time dateTime={x.due} className={Date.parse(x.due) < Date.now() ? 'text-set-err' : ''}>
            {Date.parse(x.due) < Date.now() ? 'Overdue' : 'Due'} {localTime(x.due)}
          </time>
        </p>
        {x.quiz && <p className="text-sm text-set-dim">Pass at {x.pass}%{x.score != null && ' · Best ' + x.score + '%'}
          {x.passed && ' · Exam passed'}</p>}
      </div>
      {x.quiz && !x.passed && <Link className="set-btn min-h-11" to={'/app/space/' + spaceId + '/notebook/none/deck/' + x.quiz}>Open exam</Link>}
    </div>)}
  </section>;
}

export default function MyTasksView() {
  const { spaceId } = useParams();
  const userId = useApp(s => s.user?.id);
  const paths = useApp(s => s.surfaces.paths);
  const requested = requestedAssignment(useLocation().search);
  if (paths && userId && spaceId && requested)
    return <ProcedureAssignment key={spaceId + userId + requested} spaceId={spaceId} releaseId={requested}/>;
  return spaceId && userId ? <Tasks key={spaceId + userId} spaceId={spaceId} /> : null;
}

function Tasks({ spaceId }: { spaceId: string }) {
  const space = useApp(s => s.spaces.find(item => item.id === spaceId));
  const granted = space?.permissions?.includes('tasks');
  const role = space?.role;
  const canAsk = hasAgentWork(space);
  const [practiceKey, refreshPractice] = useState(0);
  const [help, ask] = useState<PageTask>();
  const pathsEnabled = useApp(s => s.surfaces.paths);
  const canEdit = role === 'editor' || role === 'owner' || !!granted;
  const url = `/spaces/${spaceId}/mytasks`;
  const { data, error, loading, reload, update } = useApiResource<TaskList>(url);
  const [query, setQuery] = useState('');
  const [pending, setPending] = useState<PageTask>();
  const [undo, setUndo] = useState<PageTask>();
  const [problem, setProblem] = useState<string | PageTask>('');
  const undoButton = useRef<HTMLButtonElement>(null);
  const nextFocus = useRef<string | null>(null);
  const filter = useRef<HTMLInputElement>(null);
  const term = query.trim().toLowerCase();
  const tasks = data?.tasks.filter(task => [task.text, task.pageTitle].some(value => value.toLowerCase().includes(term))) ?? [];
  const schedule = useProcedureSchedule(pathsEnabled ? spaceId : null);
  useScheduleRefresh(reload);
  useRefresh(['set:issue-updated'],reload);
  const training = pathsEnabled ? data?.training ?? [] : [];
  const editions = partitionEditions(pathsEnabled ? data?.editionAssignments?.filter(item =>
    !training.some(cycle => cycle.editionId === item.editionId && item.done < item.total)) : undefined);
  const hasAssignments = !!(data?.paths.length || data?.started?.length || editions.pending.length || editions.completed.length);
  const hasLearning = hasAssignments || training.length > 0 || schedule.data?.tasks?.some(t => t.active);

  useLayoutEffect(() => {
    if (pending || loading || !nextFocus.current) return;
    // Wait for React to mount and enable the new control. A user may have
    // moved to another control while the request was in flight.
    const id = nextFocus.current;
    nextFocus.current = null;
    if (document.activeElement !== document.body) return;
    const target = id === 'undo' ? undoButton.current : document.getElementById(id);
    (target ?? filter.current ?? document.getElementById('open-tasks'))?.focus();
  }, [pending, loading]);

  async function setChecked(task: PageTask, checked: boolean) {
    if (pending || loading || !canEdit) return;
    setPending(task);
    setProblem('');
    const { pageId, index, revision } = task;
    try {
      const result = await api.post<{ revision: string }>(url + '/toggle', { pageId, index, checked, revision });
      const changed = { ...task, revision: result.revision };
      update(list => {
        // Every task on this page now belongs to its newly confirmed revision.
        const remaining = list.tasks.filter(t => t.pageId !== pageId || t.index !== index)
          .map(t => t.pageId === pageId ? { ...t, revision: result.revision } : t);
        if (!checked) {
          const next = remaining.findIndex(t => t.pageId === pageId && t.index > index);
          remaining.splice(next < 0 ? remaining.length : next, 0, changed);
        }
        return { ...list, tasks: remaining, completedToday: list.completedToday + (checked ? 1 : -1) };
      });
      setUndo(checked ? changed : undefined);
      nextFocus.current = checked ? 'undo' : `task-${pageId}-${index}`;
    } catch (reason) {
      nextFocus.current = checked ? `task-${pageId}-${index}` : 'undo';
      setProblem(reason instanceof ApiError && reason.status === 422 ? task
        : reason instanceof ApiError && [404, 409].includes(reason.status)
        ? 'The page changed. Refresh the list before checking this task.'
        : 'Could not confirm this change. Try again or refresh the list.');
    } finally {
      setPending(undefined);
    }
  }

  return (
    <div className="set-view">
      <header className="mb-5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 sm:mb-7">
        <h1 className="set-display text-4xl sm:text-[2.625rem]">My Tasks</h1>
        <div className="grid w-full grid-cols-2 items-center justify-items-start gap-x-2 sm:flex sm:w-auto sm:flex-wrap sm:gap-x-4">
          <MyTaskBrief spaceId={spaceId} canWatch={canAsk} refreshPractice={() => refreshPractice(n => n + 1)}/>
          {pathsEnabled && <>
            <Link className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium hover:underline" to={'/app/space/' + spaceId + '/learning'}>
              <GraduationCap size={17} aria-hidden /> My learning
            </Link>
            <AskAgent spaceId={spaceId} />
            <StudyNotes spaceId={spaceId} />
          </>}
        </div>
      </header>
      {pathsEnabled && <ProcedureTaskList spaceId={spaceId} schedule={schedule} />}
      {pathsEnabled && <RequiredTraining spaceId={spaceId} items={training} />}
      {loading && !data && <p role="status" className="mt-4 text-sm text-set-dim">Loading tasks…</p>}
      {error && <p role="alert" className="mt-4 text-sm">Could not load tasks.
        <button className="set-btn-ghost underline ml-1" disabled={loading} onClick={reload}>Retry</button>
      </p>}
      {data && <>
        {!!data.issues?.length && <section className="mb-6">
          <h2 className="mb-2 text-lg font-semibold">Assigned issues</h2>
          {data.issues.map(item => <Link key={item.id} className="flex min-h-11 items-center gap-2 border-b border-set-border text-sm"
            to={'/app/space/'+spaceId+'/work/'+item.id}>
            <Columns3 size={16}/><strong className="min-w-0 flex-1 truncate">{item.title}</strong>
            <span className="text-set-dim">{item.state==='active'?'In progress':item.state==='review'?'In review':item.state}</span>
            {item.due && <time>{item.due}</time>}
          </Link>)}
        </section>}
        {data.practice && <PracticeLink spaceId={spaceId} practice={data.practice} />}
        {!hasLearning && !schedule.loading && !schedule.error && !error && (pathsEnabled ? canImportTraining(space) : role === 'owner') &&
          <p className="flex flex-wrap items-center gap-x-3 border-y border-set-border py-2 text-sm text-set-dim">
            {pathsEnabled ? 'Turn your notes or slides into lessons. ' : 'To import materials and assign lessons, turn on Learning Paths in '}
            <Link className="inline-flex min-h-11 items-center gap-1 font-semibold text-set-text underline-offset-4 hover:underline"
              to={`/app/space/${spaceId}/` + (pathsEnabled ? 'paths?import' : 'settings?tab=surfaces')}>
              {pathsEnabled ? 'Import training' : 'Work surfaces'} <ArrowUpRight size={15} aria-hidden />
            </Link>
          </p>}
        <div className="mt-7 grid grid-cols-[repeat(auto-fit,minmax(min(100%,22rem),1fr))] gap-8 sm:gap-12">
          {hasAssignments && <div className="min-w-0 space-y-8">
            <EditionAssignments spaceId={spaceId} assignments={editions.pending} />
            {[
              { id: 'assignments', title: data.editionAssignments?.length ? 'Live assignments' : 'Assignments', paths: data.paths },
              { id: 'continue-learning', title: 'Continue learning', paths: data.started },
            ].map(({ id, title, paths }) => !!paths?.length && (
              <section key={id} aria-labelledby={id}>
                <h2 className="border-b border-set-border pb-3 text-lg font-semibold" id={id}>{title}</h2>
                <div className="divide-y divide-set-border">
                  {paths.map(path => <AssignmentLink key={path.id} path={path} spaceId={spaceId} />)}
                </div>
              </section>
            ))}
            <EditionAssignments spaceId={spaceId} assignments={editions.completed} completed />
          </div>}
          <div className="min-w-0">
            <SavedPractice key={spaceId + practiceKey} spaceId={spaceId}/>
            <PrivateChecklists key={spaceId} spaceId={spaceId}/>
            <section aria-labelledby="open-tasks">
            <div className="flex flex-wrap items-baseline justify-between gap-1 border-b border-set-border pb-3">
              <h2 className="text-lg font-semibold" id="open-tasks" tabIndex={-1}>Shared page tasks</h2>
              {(data.tasks.length > 0 || data.completedToday > 0) &&
                <span className="text-xs text-set-dim tabular-nums" role="status">{data.tasks.length} open · {data.completedToday} completed</span>}
            </div>
            {(data.tasks.length > 0 || query) && (
              <div className="relative mt-4">
                <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-set-dim" aria-hidden />
                <input type="search" ref={filter} className="set-input min-h-11 !pl-10 max-md:text-base" aria-label="Filter by task or page"
                  placeholder="Filter by task or page" value={query} onChange={e => setQuery(e.target.value)} />
              </div>
            )}
            {problem && <p role="alert" className="mt-3 text-sm">
              {typeof problem !== 'string' ? <>To keep the formatting, change this task on the page.{' '}
                <Link className="inline-flex min-h-11 items-center font-medium underline" to={pageTaskUrl(spaceId, problem)}>Open page</Link>
              </> : <>{problem}
                <button className="set-btn-ghost underline ml-1" disabled={loading}
                  onClick={() => { setProblem(''); setUndo(undefined); reload(); }}>Refresh</button>
              </>}
            </p>}
            {undo && canEdit && <div className="flex gap-2 items-center justify-between text-sm py-1">
              <span className="truncate" role="status">Completed “{undo.text}”</span>
              <button className="set-btn-ghost shrink-0 flex items-center gap-1.5 min-h-11" disabled={!!pending || loading}
                ref={undoButton} onClick={() => void setChecked(undo, false)}><RotateCcw size={14} />Undo</button>
            </div>}
            {!tasks.length ? <div className="flex flex-wrap items-center gap-x-3 py-4 text-sm">
              <p role="status" className="flex items-center gap-2 text-set-dim">
                {!term && <CheckSquare size={17} className="shrink-0" aria-hidden />}
                {term ? 'No tasks match this filter.' : 'No open page tasks in this workspace.'}
              </p>
              {!term && !undo && !loading && <StarterTaskLink spaceId={spaceId}/>}
              {term && <button type="button" className="min-h-11 font-medium text-set-accent underline"
                onClick={() => { setQuery(''); filter.current?.focus(); }}>Clear filter</button>}
            </div> : <ul className="mt-2 divide-y divide-set-border">
              {tasks.map(task => (
                <li key={`${task.pageId}-${task.index}`} className="flex items-start gap-1 py-2">
                  {canEdit && <button className="grid place-items-center -ml-2 shrink-0 size-11 rounded-lg text-set-dim hover:bg-set-panel2 hover:text-set-accent motion-safe:active:scale-95"
                    id={`task-${task.pageId}-${task.index}`} aria-label={`Complete ${task.text} on ${task.pageTitle}`}
                    disabled={!!pending || loading} aria-busy={pending === task} onClick={() => void setChecked(task, true)}>
                    {pending === task ? <Loader2 size={17} className="motion-safe:animate-spin" /> : <Square size={17} />}
                  </button>}
                  {task.review ? <div className="min-w-0 flex-1">
                    <Link className="block break-words py-1.5 text-[0.9375rem] font-medium hover:underline"
                      to={'/app/space/' + spaceId + '/paths?' + ('draftId' in task.review
                        ? 'draft=' + task.review.draftId
                        : 'procedure=' + task.review.pathId + '#suggestion-' + task.review.suggestionId)}>{task.text}</Link>
                    <Link className="block w-fit break-words pb-1 text-xs text-set-dim underline underline-offset-4 hover:text-set-text"
                      to={pageTaskUrl(spaceId, task)}>{task.pageTitle || 'Untitled'}</Link>
                  </div> : <Link className="group min-w-0 flex-1 py-1.5" to={pageTaskUrl(spaceId, task)}>
                    <span className="block break-words text-[0.9375rem] font-medium">{task.text}</span>
                    <span className="mt-1 block break-words text-xs text-set-dim underline-offset-4 group-hover:underline">{task.pageTitle || 'Untitled'}</span>
                  </Link>}
                  {(role==='owner' || role==='editor') && !task.review && <Link className="set-btn-ghost grid size-11 shrink-0 place-items-center"
                    aria-label={'Track in Work · ' + task.text} title="Track in Work" to={'/app/space/'+spaceId+'/work/new'}
                    state={{sourceId:task.pageId, task:task.index, revision:task.revision, title:task.text}}>
                    <Columns3 size={16}/></Link>}
                  {canAsk && <button type="button" aria-label={'Ask about ' + task.text} title="Ask about this task"
                    className="set-btn-ghost inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-2 p-2 text-sm"
                    id={`ask-${task.pageId}-${task.index}`} disabled={!!pending || loading} aria-haspopup="dialog" onClick={() => ask(task)}>
                    <Bot size={18} aria-hidden/><span className="hidden sm:inline">Ask</span>
                  </button>}
                </li>
              ))}
            </ul>}
            </section>
          </div>
        </div>
      </>}
      {help && canAsk && <TaskHelp spaceId={spaceId} task={help} close={() => ask(undefined)}
        refresh={() => {
          nextFocus.current = `ask-${help.pageId}-${help.index}`;
          ask(undefined);
          reload();
        }}/>}
    </div>
  );
}
