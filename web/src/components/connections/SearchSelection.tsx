import { useRef, useState } from 'react';
import { ArrowRight, Bell, BookOpenCheck, MessageCircle, Search } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useApp } from '../../stores/app';
import { type LocalSearch, type QuestionSource } from '../../lib/sourceQuestion';
import { connectSetAgent } from './useAssignments';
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
  options?: LocalSearch;
  loading: boolean;
  reload: () => void;
  onTracking?: (value: boolean) => void;
  preferred?: string;
};

export function ConnectForTask({ spaceId, loading, reload }: Pick<Props, 'spaceId' | 'loading' | 'reload'>) {
  const [busy, setBusy] = useState(false);
  const [error, warn] = useState('');
  // Connecting only creates the read-and-reply installation. Recheck the
  // permissions before enabling a task, including after a lost response.
  async function connect() {
    if (spaceId !== useApp.getState().currentSpaceId || busy || loading) return;
    setBusy(true);
    warn('');
    try {
      await connectSetAgent(spaceId);
    } catch {
      warn('Couldn’t confirm the connection. Check access or try again.');
    } finally {
      if (spaceId === useApp.getState().currentSpaceId) reload();
      setBusy(false);
    }
  }

  return <>
    <p className="my-3 text-set-dim">The SET agent can read and reply in this workspace. It can’t edit pages or approve requests.</p>
    <button type="button" className="set-btn-primary inline-flex min-h-11 items-center gap-2"
      disabled={loading || busy} onClick={connect}>
      {busy ? 'Connecting…' : 'Connect SET agent'} <ArrowRight size={16} aria-hidden/>
    </button>
    {error && <p role="alert" className="mt-2 text-set-err">{error}</p>}
  </>;
}

export default function SearchSelection({ spaceId, selected, options, loading, reload, onTracking, preferred }: Props) {
  const [query, setQuery] = useState('');
  const field = useRef<HTMLInputElement>(null);
  const source = selected.length === 1 ? selected[0] : undefined;
  const agents = options?.agents ?? [];
  const scope = selected.every(s => s.kind === 'page') ? 'pages'
    : selected.every(s => s.kind === 'notebook') ? 'notebooks' : 'workspace';

  if (!selected.length) return null;
  if (!agents.length && !options?.canConnect) return <p className="mt-4 text-set-dim" role="status">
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
    </QuestionAssignment> : <>
      {keywords}
      <ConnectForTask spaceId={spaceId} loading={loading} reload={reload}/>    </>}
  </div>;
}
