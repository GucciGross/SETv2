import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowUpRight, CheckSquare, Loader2, RotateCcw, Search, Square } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import PracticeLink from '../components/PracticeLink';
import ProcedureTasks from '../components/ProcedureTasks';
import { editionUrl, partitionEditions, type PageTask, type TaskList } from '../lib/learningPaths';
import { useApiResource } from '../lib/useApiResource';
import AssignmentLink from '../components/AssignmentLink';
import { EditionAssignments } from '../components/EditionAssignmentLink';
import { StudyNotes } from '../components/StudyNotes';
import { useApp } from '../stores/app';

type Exam={rule:string;path_id:string;edition:string;quiz:string|null;title:string;cycle:number;pass:number;due:string;score:string|null;completed:boolean};
function TrainingExams({spaceId}:{spaceId:string}){
 const [items,set]=useState<Exam[]>([]);
 useEffect(()=>{
 let active=true;
 api.post('/v1/spaces/'+spaceId+'/tools/get_my_training',{arguments:{}}).then(r=>{
 if(active)set((r.result?.assignments??[]).filter((x:Exam)=>x.quiz&&!x.completed));
 }).catch(()=>{});
 return ()=>{active=false};
 },[spaceId]);
 if(!items.length)return null;
 return <section className="mb-5 space-y-3"><h2 className="font-semibold">Assigned exams</h2>{items.map(x=><div className="set-card flex flex-wrap items-center gap-3 p-4" key={x.rule}>
 <div className="flex-1"><Link className="font-medium underline" to={editionUrl(spaceId,x.path_id,x.edition)}>{x.title}</Link>
 <p className="text-sm text-set-dim">Cycle {x.cycle} · Due {new Date(x.due).toLocaleDateString()} · Pass at {x.pass}%{x.score!=null?' · Best '+x.score+'%':''}</p></div>
 <Link className="set-btn" to={'/app/space/'+spaceId+'/notebook/none/deck/'+x.quiz}>Open exam</Link>
 </div>)}</section>;
}

export default function MyTasksView() {
  const { spaceId } = useParams();
  const userId = useApp(s => s.user?.id);
  return spaceId && userId ? <Tasks key={spaceId + userId} spaceId={spaceId} /> : null;
}

function Tasks({ spaceId }: { spaceId: string }) {
  const granted = useApp(s => s.spaces.find(item => item.id === spaceId)?.permissions?.includes('tasks'));
  const role = useApp(s => s.spaces.find(space => space.id === spaceId)?.role);
  const pathsEnabled = useApp(s => s.surfaces.paths);
  const canEdit = role === 'editor' || role === 'owner' || !!granted;
  const url = `/spaces/${spaceId}/mytasks`;
  const { data, error, loading, reload, update } = useApiResource<TaskList>(url);
  const [query, setQuery] = useState('');
  const [pending, setPending] = useState<PageTask>();
  const [undo, setUndo] = useState<PageTask>();
  const [problem, setProblem] = useState('');
  const undoButton = useRef<HTMLButtonElement>(null);
  const nextFocus = useRef<string | null>(null);
  const filter = useRef<HTMLInputElement>(null);
  const term = query.trim().toLowerCase();
  const tasks = data?.tasks.filter(task => [task.text, task.pageTitle].some(value => value.toLowerCase().includes(term))) ?? [];
  const editions = partitionEditions(pathsEnabled ? data?.editionAssignments : undefined);
  const hasLearning = !!(data?.paths.length || data?.started?.length || editions.pending.length || editions.completed.length);

  useLayoutEffect(() => {
    if (pending || !nextFocus.current) return;
    // Wait for React to mount and enable the new control. A user may have
    // moved to another control while the request was in flight.
    const id = nextFocus.current;
    nextFocus.current = null;
    if (document.activeElement !== document.body) return;
    const target = id === 'undo' ? undoButton.current : document.getElementById(id);
    (target ?? filter.current)?.focus();
  }, [pending]);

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
      setProblem(reason instanceof ApiError && [404, 409].includes(reason.status)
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
        {pathsEnabled && <StudyNotes spaceId={spaceId} />}
      </header>
      {pathsEnabled && <ProcedureTasks spaceId={spaceId} />}
      {pathsEnabled && <TrainingExams spaceId={spaceId} />}
      {loading && !data && <p role="status" className="mt-4 text-sm text-set-dim">Loading tasks…</p>}
      {error && <p role="alert" className="mt-4 text-sm">Could not load tasks.
        <button className="set-btn-ghost underline ml-1" disabled={loading} onClick={reload}>Retry</button>
      </p>}
      {data && <>
        {data.practice && <PracticeLink spaceId={spaceId} practice={data.practice} />}
        {!hasLearning && canEdit && (pathsEnabled || role === 'owner') &&
          <p className="flex flex-wrap items-center gap-x-3 border-y border-set-border py-2 text-sm text-set-dim">
            {pathsEnabled ? 'Turn your notes or slides into lessons. ' : 'To import materials and assign lessons, turn on Learning Paths in '}
            <Link className="inline-flex min-h-11 items-center gap-1 font-semibold text-set-text underline-offset-4 hover:underline"
              to={`/app/space/${spaceId}/` + (pathsEnabled ? 'paths?import' : 'settings?tab=surfaces')}>
              {pathsEnabled ? 'Import training' : 'Work surfaces'} <ArrowUpRight size={15} aria-hidden />
            </Link>
          </p>}
        <div className="mt-7 grid grid-cols-[repeat(auto-fit,minmax(min(100%,22rem),1fr))] gap-8 sm:gap-12">
          {hasLearning && <div className="min-w-0 space-y-8">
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
          <section className="min-w-0" aria-labelledby="open-tasks">
            <div className="flex flex-wrap items-baseline justify-between gap-1 border-b border-set-border pb-3">
              <h2 className="text-lg font-semibold" id="open-tasks">Page tasks</h2>
              <span className="text-xs text-set-dim tabular-nums" role="status">{data.tasks.length} open · {data.completedToday} completed</span>
            </div>
            {(data.tasks.length > 0 || query) && (
              <div className="relative mt-4">
                <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-set-dim" aria-hidden />
                <input type="search" ref={filter} className="set-input min-h-11 !pl-10 max-md:text-base" aria-label="Filter by task or page"
                  placeholder="Filter by task or page" value={query} onChange={e => setQuery(e.target.value)} />
              </div>
            )}
            {problem && <p role="alert" className="mt-3 text-sm">{problem}
              <button className="set-btn-ghost underline ml-1" disabled={loading}
                onClick={() => { setProblem(''); setUndo(undefined); reload(); }}>Refresh</button>
            </p>}
            {undo && canEdit && <div className="flex gap-2 items-center justify-between text-sm py-1">
              <span className="truncate" role="status">Completed “{undo.text}”</span>
              <button className="set-btn-ghost shrink-0 flex items-center gap-1.5 min-h-11" disabled={!!pending || loading}
                ref={undoButton} onClick={() => void setChecked(undo, false)}><RotateCcw size={14} />Undo</button>
            </div>}
            {!tasks.length ? <p className="flex items-start gap-2 py-5 text-sm text-set-dim">
              {!term && <CheckSquare size={17} className="mt-0.5 shrink-0" aria-hidden />}
              {term ? 'No tasks match this filter.' : 'No open page tasks in this workspace.'}
            </p> : <ul className="mt-2 divide-y divide-set-border">
              {tasks.map(task => (
                <li key={`${task.pageId}-${task.index}`} className="flex items-start gap-1 py-2">
                  {canEdit && <button className="grid place-items-center -ml-2 shrink-0 size-11 rounded-lg text-set-dim hover:bg-set-panel2 hover:text-set-accent motion-safe:active:scale-95"
                    id={`task-${task.pageId}-${task.index}`} aria-label={`Complete ${task.text} on ${task.pageTitle}`}
                    disabled={!!pending || loading} aria-busy={pending === task} onClick={() => void setChecked(task, true)}>
                    {pending === task ? <Loader2 size={17} className="motion-safe:animate-spin" /> : <Square size={17} />}
                  </button>}
                  <Link className="group min-w-0 flex-1 py-1.5" to={`/app/space/${spaceId}/page/${task.pageId}`}>
                    <span className="block break-words text-[0.9375rem] font-medium">{task.text}</span>
                    <span className="mt-1 block break-words text-xs text-set-dim underline-offset-4 group-hover:underline">{task.pageTitle || 'Untitled'}</span>
                  </Link>
                </li>
              ))}
            </ul>}
          </section>
        </div>
      </>}
    </div>
  );
}
