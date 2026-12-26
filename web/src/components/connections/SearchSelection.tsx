import AppForTask, { type AppOptions } from './AppForTask';
import { PinChoice, initialPin } from './WatchPin';
import { useRef, useState, type ReactNode } from 'react';
import { ArrowRight, Bell, BookOpenCheck, MessageCircle, Search } from 'lucide-react';
import { Link } from 'react-router-dom';
import { canFind, type LocalSearch, type QuestionSource } from '../../lib/sourceQuestion';
import { listRefs } from '../../lib/readingList';
import type { Starter } from './useAssignments';
import { useFirstTask } from './useFirstTask';
import BriefChoice from './BriefChoice';
import TaskFrequency, { useTaskFrequency } from './TaskFrequency';
import QuestionAssignment from './QuestionAssignment';
import GuideMark from '../onboarding/GuideMark';

export type SourceAction = 'ask' | 'search' | 'quiz' | 'watch';
export function SourceMode({ mode, change, search, practice }: {
  mode: SourceAction; change: (value: SourceAction) => void; search: boolean; practice: boolean;
}) {
  const style = 'inline-flex min-h-11 min-w-0 flex-1 flex-col sm:flex-row items-center justify-center gap-1 sm:gap-1.5 rounded-lg px-1 font-medium text-set-dim ' +
    'hover:text-set-text aria-pressed:bg-set-panel aria-pressed:text-set-accent aria-pressed:shadow-sm';
  return <div role="group" aria-label="Source action" className="mt-4 flex rounded-xl border border-set-border bg-set-bg p-1">
    {search && <button type="button" aria-label="Search text" className={style} aria-pressed={mode === 'search'} onClick={() => change('search')}>
      <Search size={15} aria-hidden/>Search
    </button>}
    <button type="button" aria-label="Ask a question" className={style} aria-pressed={mode === 'ask'} onClick={() => change('ask')}>
      <MessageCircle size={15} aria-hidden/>{search && practice ? 'Ask' : 'Ask a question'}
    </button>
    {practice && <button type="button" className={style} aria-pressed={mode === 'quiz'} onClick={() => change('quiz')}>
      <BookOpenCheck size={15} aria-hidden/>Quiz me
    </button>}
    {search && <button type="button" aria-label="Watch changes" className={style} aria-pressed={mode === 'watch'} onClick={() => change('watch')}>
      <Bell size={15} aria-hidden/>Watch
    </button>}
  </div>;
}

type Props = {
  spaceId: string;
  selected: QuestionSource[];
  query: string;
  setQuery: (value: string) => void;
  options?: LocalSearch;
  loading: boolean;
  reload: () => void;
  onTracking?: (value: boolean) => void;
  preferred?: string;
};

type ConnectProps = Pick<Props, 'spaceId' | 'loading' | 'reload'> & { task: Starter; children?: ReactNode };

export function ConnectForTask({ task, children, ...options }: ConnectProps & AppOptions) {
  const { spaceId, loading, reload } = options;
  const { start, panel, busy, error, warn } = useFirstTask(spaceId, reload, reload);
  const [references, include] = useState(false);
  const prepare = task.tool === 'list_my_tasks' && references;
  const find = task.tool === 'find_passages';
  const fixedWatch = task.tool === 'watch_sources' || ('watch' in task && task.watch);
  const ready = !loading && !busy && (!find || canFind(task.keywords));
  const offer = !fixedWatch && (task.tool === 'list_my_tasks' || (find && !!task.keywords && !!task.questionSources?.length));
  const { watching, change } = useTaskFrequency(offer
    ? JSON.stringify([spaceId, task.tool, find && task.questionSources]) : undefined);
  return <AppForTask {...options} loading={loading || busy} intro={children}><section ref={panel}>
    <form onSubmit={e => {
      e.preventDefault();
      if (!ready) return;
      const pin = fixedWatch || watching ? initialPin(e.currentTarget) : {};
      if (prepare) return void start(undefined, { tool: 'prepare_my_tasks', ...(watching && { watch: true, ...pin }) });
      void start(undefined, watching && (find || task.tool === 'list_my_tasks')
        ? { ...task, watch: true, ...pin } : { ...task, ...pin });
    }}
      onChange={() => warn('')}>
      <fieldset disabled={busy} className="min-w-0">
        {children}
        {find && task.keywords && !canFind(task.keywords) &&
          <p role="status" className="mt-1 text-set-dim">Use at least two characters, including a letter or number.</p>}
        {task.tool === 'list_my_tasks' && <BriefChoice enabled={references} change={include} disabled={loading}/>}
        {offer && <div className="mt-3">
          <TaskFrequency watching={watching} disabled={loading} matches={find} change={updates => { warn(''); change(updates); }}/>
        </div>}
        {(fixedWatch || watching) && <PinChoice disabled={loading}/>}
        <p className="my-3 text-set-dim">The SET agent can read and reply in this workspace. It can’t edit pages or approve requests.</p>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
          <button type="submit" disabled={!ready} className="set-btn-primary inline-flex min-h-11 items-center gap-2">
            {busy ? 'Connecting…' : watching || fixedWatch ? 'Connect and watch' : find ? 'Connect and find' : prepare ? 'Connect and prepare' : 'Connect and prioritize'}
            <ArrowRight size={16} aria-hidden/>
          </button>
          <button type="button" className="min-h-11 font-medium underline underline-offset-4"
            disabled={loading} onClick={() => void start()}>Connect only</button>
        </div>
      </fieldset>
    </form>
    {error && <p role="alert" className="mt-2">{error}{' '}
      <button type="button" className="min-h-11 font-medium underline" onClick={() => { warn(''); reload(); }}>Recheck access</button>
    </p>}
  </section></AppForTask>;
}

export default function SearchSelection({ spaceId, selected, query, setQuery, options, loading, reload, onTracking, preferred }: Props) {
  const field = useRef<HTMLInputElement>(null);
  const source = selected.length === 1 ? selected[0] : undefined;
  const agents = options?.agents ?? [];
  const scope = selected.every(s => s.kind === 'page') ? 'pages'
    : selected.every(s => s.kind === 'notebook') ? 'notebooks' : 'workspace';

  if (!selected.length) return null;
  if (!agents.length && !options?.canConnect && !options?.setup?.length) return <p className="mt-4 text-set-dim" role="status">
    No SET agent can search this selection.{' '}
    <Link to={'/app/space/' + spaceId + '/settings?tab=mcp'} className="text-set-accent underline">Check agent access</Link>
  </p>;
  const keywords = <>
    {source && <h3 className="flex items-center gap-2 font-semibold">
      <GuideMark goal="read"/>{source.title || 'Untitled'}
    </h3>}
    <label className="mt-4 block font-medium">
    {source ? 'Search this ' + source.kind : 'Search selected sources'}
    <input type="search" className="set-input mt-1.5 block min-h-11 w-full text-base font-normal"
      placeholder="Enter keywords" autoComplete="off" ref={field} maxLength={120} minLength={2}
      required value={query} onChange={e => setQuery(e.currentTarget.value)}/>
    </label>
  </>;
  return <div className="mt-4 min-w-0">
    {agents.length ? <QuestionAssignment agents={agents} spaceId={spaceId} sources={selected}
      preferred={agents.find(a => a.id === preferred)?.id ?? agents.find(a => a.native)?.id} searchIn={scope}
      instructions={query.trim()} summary={'Search for “' + query.trim() + '”'} loading={loading}
      reload={reload} onTracking={onTracking} onRefine={() => requestAnimationFrame(() => field.current?.focus())}>
      {keywords}
    </QuestionAssignment> : <ConnectForTask spaceId={spaceId} loading={loading} reload={reload}
      setup={options?.setup} canConnect={options?.canConnect}
      task={{ tool: 'find_passages', keywords: query.trim(), questionSources: listRefs(selected) }}>
      {keywords}
    </ConnectForTask>}
  </div>;
}
