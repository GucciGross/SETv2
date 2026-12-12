import { useLayoutEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { BookOpen, CalendarClock, CheckSquare, Loader2, RotateCcw, Square } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import PracticeLink from '../components/PracticeLink';
import type { Assignment, PracticeSummary } from '../lib/learningPaths';
import { useApiResource } from '../lib/useApiResource';
import AssignmentLink from '../components/AssignmentLink';
import { useApp } from '../stores/app';

interface PageTask { pageId: string; pageTitle: string; index: number; text: string; revision: string }
interface TaskList { practice?: PracticeSummary; paths: Assignment[]; started?: Assignment[]; tasks: PageTask[]; completedToday: number }

export default function MyTasksView() {
  const { spaceId } = useParams();
  const userId = useApp(s => s.user?.id);
  return spaceId && userId ? <Tasks key={spaceId + userId} spaceId={spaceId} /> : null;
}

function Tasks({ spaceId }: { spaceId: string }) {
  const role = useApp(s => s.spaces.find(space => space.id === spaceId)?.role);
  const pathsEnabled = useApp(s => s.surfaces.paths);
  const canEdit = role === 'editor' || role === 'owner';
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
    <div className="mx-auto w-full max-w-3xl p-4 sm:p-6">
      <h1 className="text-2xl font-bold text-set-text">My Tasks</h1>
      {loading && !data && <p role="status" className="mt-4 text-sm text-set-dim">Loading tasks…</p>}
      {error && <p role="alert" className="mt-4 text-sm">Could not load tasks.
        <button className="set-btn-ghost underline ml-1" disabled={loading} onClick={reload}>Retry</button>
      </p>}
      {data && <>
        {data.practice && <PracticeLink spaceId={spaceId} practice={data.practice} />}
        {!data.paths.length && !data.started?.length && canEdit && (pathsEnabled || role === 'owner') &&
          <p className="mt-3 text-sm text-set-dim">
            {pathsEnabled ? 'Turn an SOP into lessons for your team. ' : 'To import SOPs and assign lessons, turn on Learning Paths in '}
            <Link className="inline-flex min-h-11 items-center font-medium text-set-text underline underline-offset-4"
              to={`/app/space/${spaceId}/` + (pathsEnabled ? 'paths?import' : 'settings?tab=surfaces')}>
              {pathsEnabled ? 'Import SOP' : 'Work surfaces'}
            </Link>
          </p>}
        {!!data.paths.length && (
          <section className="mt-6" aria-labelledby="assignments">
            <h2 className="font-semibold flex gap-2 items-center" id="assignments"><CalendarClock size={16} aria-hidden="true" /> Assignments</h2>
            <div className="mt-2 set-card px-4 divide-y divide-set-border">
              {data.paths.map(path => <AssignmentLink key={path.id} path={path} spaceId={spaceId} />)}
            </div>
          </section>
        )}
        {!!data.started?.length && (
          <section className="mt-6" aria-labelledby="continue-learning">
            <h2 className="font-semibold flex gap-2 items-center" id="continue-learning"><BookOpen size={16} aria-hidden /> Continue learning</h2>
            <div className="mt-2 border-y border-set-border divide-y divide-set-border">
              {data.started.map(path => <AssignmentLink key={path.id} path={path} spaceId={spaceId} />)}
            </div>
          </section>
        )}
        <section className="mt-6" aria-labelledby="open-tasks">
          <div className="flex flex-wrap items-baseline justify-between gap-1">
            <h2 className="font-semibold flex gap-2 items-center" id="open-tasks"><CheckSquare size={16} aria-hidden="true" /> Page tasks</h2>
            <span className="text-xs text-set-dim tabular-nums" role="status">{data.tasks.length} open · {data.completedToday} completed</span>
          </div>
          {(data.tasks.length > 0 || query) && (
            <input type="search" ref={filter} className="set-input min-h-10 mt-3" aria-label="Filter by task or page"
              placeholder="Filter by task or page" value={query} onChange={e => setQuery(e.target.value)} />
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
          {!tasks.length ? <p className="mt-4 text-sm text-set-dim">
            {term ? 'No tasks match this filter.' : 'No open page tasks in this workspace.'}
          </p> : <ul className="mt-3 set-card divide-y divide-set-border">
            {tasks.map(task => (
              <li key={`${task.pageId}-${task.index}`} className="flex items-start gap-1 px-3 py-1.5">
                {canEdit && <button className="grid place-items-center -ml-2 shrink-0 size-11 rounded-lg text-set-dim hover:bg-set-panel2 hover:text-set-accent"
                  id={`task-${task.pageId}-${task.index}`} aria-label={`Complete ${task.text} on ${task.pageTitle}`}
                  disabled={!!pending || loading} aria-busy={pending === task} onClick={() => void setChecked(task, true)}>
                  {pending === task ? <Loader2 size={17} className="motion-safe:animate-spin" /> : <Square size={17} />}
                </button>}
                <Link className="min-w-0 py-1.5 flex-1 group" to={`/app/space/${spaceId}/page/${task.pageId}`}>
                  <span className="block text-sm break-words">{task.text}</span>
                  <span className="block mt-0.5 text-xs text-set-dim break-words group-hover:underline">{task.pageTitle || 'Untitled'}</span>
                </Link>
              </li>
            ))}
          </ul>}
        </section>
      </>}
    </div>
  );
}
