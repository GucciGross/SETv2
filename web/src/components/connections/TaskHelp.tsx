import { useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, ListChecks, Search, X } from 'lucide-react';
import { pageTaskUrl, type PageTask } from '../../lib/learningPaths';
import { canFind, type Assignee } from '../../lib/sourceQuestion';
import { taskKeywords, taskPlan } from '../../lib/taskHelp';
import { AgentDesk } from '../scenery/AgentDesk';
import { useConnections, type Connection } from './MyAccess';
import { action } from './useAssignments';
import { useFirstTask } from './useFirstTask';
import QuestionAssignment from './QuestionAssignment';

function destination(c: Connection): Assignee {
  const automatic = c.canPickUp && c.pickup && !c.pickup.review ? c.pickup : undefined;
  return { id: c.id, name: c.name, native: c.native, pickup: automatic };
}

type Props = { spaceId: string; task: PageTask; close: () => void; refresh: () => void };

export default function TaskHelp({ spaceId, task, close, refresh }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const connections = useConnections(spaceId);
  const { loading, data, reload, error } = connections;
  const first = useFirstTask(spaceId, reload);
  const [mode, choose] = useState<'search' | 'plan'>();
  const [query, write] = useState(() => taskKeywords(task.text));
  const [focus, specify] = useState('');
  const [tracking, track] = useState(false);
  const { pageId, pageTitle, index, revision } = task;
  const expected = { pageId, index, revision };
  const list = data?.mcpEnabled ? data.connections.filter(c => c.canAssign) : [];
  const searches = list.filter(c => c.pickup?.mode === 'set' && c.canPickUp && !c.pickup.review &&
    (c.searchIn === 'pages' || c.searchIn === 'workspace'));
  const scope = searches.some(c => c.searchIn === 'workspace') || !searches.length ? 'workspace' : 'pages';
  const local = searches.filter(c => c.searchIn === scope).map(destination);
  const plans = list.filter(c => c.questionKinds?.includes('page') && (!c.native ||
    (c.canPickUp && c.pickup?.provider && !c.pickup.review))).map(c => {
    const agent = destination(c);
    // A desktop installation can still take manual handoffs when SET's
    // provider isn't enabled. Never silently submit a custom model request.
    if (agent.pickup?.mode === 'set' && !agent.pickup.provider) agent.pickup = undefined;
    return agent;
  });
  const canConnect = data?.mcpEnabled && data.background && !data.connections.some(c => c.native);
  const search = mode ? mode === 'search' : !!local.length || !plans.length;
  const agents = search ? local : plans;
  const ready = !loading && !first.busy && canFind(query);

  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    el.querySelector('h2')?.focus({ preventScroll: true });
    return () => el.close();
  }, []);

  const keywords = <label className="mt-3 block font-medium">
    {scope === 'workspace' ? 'Search pages and notebooks' : 'Search pages'}
    <input type="search" className="set-input mt-1 block min-h-11 w-full text-base font-normal"
      required autoComplete="off" ref={field} disabled={first.busy} minLength={2} maxLength={120}
      value={query} onChange={e => { write(e.target.value); first.warn(''); }}/>
    {query.trim() && !canFind(query) && <span role="status" className="text-set-dim">Use at least two characters, including a letter or number.</span>}
  </label>;

  const assignment = <QuestionAssignment key={search ? 'search' : 'plan'} agents={agents} spaceId={spaceId}
    preferred={agents.find(a => a.native)?.id} task={{ expected, refresh }} loading={loading} reload={reload}
    sources={search ? [] : [{ kind: 'page', id: pageId, title: pageTitle }]} searchIn={search ? scope : undefined}
    instructions={search ? query.trim() : taskPlan(task, focus)}
    summary={search ? 'Search for “' + query.trim() + '”' : 'Plan · ' + task.text}
    onTracking={track} onRefine={() => requestAnimationFrame(() => field.current?.focus())}>
    {search ? keywords : <label className="mt-3 block font-medium">Focus on <span className="font-normal text-set-dim">· Optional</span>
      <input type="text" value={focus} maxLength={180} className="set-input mt-1 block min-h-11 w-full text-base font-normal"
        onChange={e => specify(e.currentTarget.value)} placeholder="Equipment, order of steps, exceptions"/>
    </label>}
  </QuestionAssignment>;

  return <dialog ref={dialog} aria-labelledby="task-help-title" onKeyDown={e => e.stopPropagation()} onCancel={close}
    className="set-onboarding set-card m-auto max-h-[calc(100dvh-1.5rem)] w-[min(34rem,calc(100%-1.5rem))] max-w-none overflow-y-auto overscroll-contain p-0 text-left text-set-text backdrop:bg-black/60"
    onClick={e => {
      if (e.target === e.currentTarget || (e.target instanceof Element && e.target.closest('a[href]:not([target])'))) close();
    }}>
    <section ref={first.panel} className="min-w-0 p-4 text-sm leading-relaxed [overflow-wrap:anywhere] sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <h2 id="task-help-title" tabIndex={-1} className="set-display text-2xl focus:outline-none">Ask about this task</h2>
        <button type="button" className="set-btn-ghost -mr-2 -mt-2 grid size-11 shrink-0 place-items-center p-0"
          aria-label="Close task help" onClick={close}><X size={18}/></button>
      </div>
      <div className="mt-3">
        <AgentDesk signal={loading && !data ? 'waiting' : error ? 'issue' : 'idle'} preview={search ? 'read' : 'tasks'}>
          <p className="text-base font-semibold">{task.text}</p>
          <Link className={action} to={pageTaskUrl(spaceId, task)}>{pageTitle || 'Open page'} <ArrowUpRight size={14} aria-hidden/></Link>
        </AgentDesk>
      </div>
      {!tracking && (local.length > 0 || canConnect) && plans.length > 0 &&
        <div className="mt-4 flex gap-1 rounded-lg border border-set-border bg-set-bg p-1" role="group" aria-label="Task help">
          {(['search', 'plan'] as const).map(value => <button key={value} type="button" disabled={first.busy}
            aria-pressed={search === (value === 'search')} onClick={() => choose(value)}
            className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-md font-medium aria-pressed:bg-set-panel aria-pressed:text-set-accent">
            {value === 'search' ? <><Search size={16} aria-hidden/>Find guidance</> : <><ListChecks size={16} aria-hidden/>Request a plan</>}
          </button>)}
        </div>}
      {tracking ? assignment : error ? <p role="alert" className="mt-3">Couldn’t check your connections.{' '}
        <button type="button" className={action} onClick={reload}>Retry</button>
      </p> : !data ? <p role="status" className="mt-3">Checking connections…</p>
        : agents.length ? assignment
        : search && canConnect ? <form onSubmit={e => {
          e.preventDefault();
          if (ready) void first.start(undefined, { tool: 'find_passages', keywords: query.trim(), expectedTask: expected });
        }}>
          {keywords}
          <p className="my-3 text-set-dim">The SET agent can read and reply. It searches without AI and leaves the task open.</p>
          <button className="set-btn-primary inline-flex min-h-11 items-center gap-2" type="submit" disabled={!ready}>
            <Search size={16} aria-hidden/>{first.busy ? 'Connecting…' : 'Connect and find'}
          </button>
          {first.error && <p className="mt-2" role="alert">{first.error}{' '}
            <button type="button" className={action} onClick={refresh}>Refresh My Tasks</button></p>}
        </form>
        : <p className="mt-4" role="status">No agent can help with this task.{' '}
          <Link className={action} to={'/app/space/' + spaceId + '/settings?tab=mcp'}>Check agent access</Link>
        </p>}
    </section>
  </dialog>;
}
