import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ArrowLeft, ArrowRight, BookOpen, FileText } from 'lucide-react';
import { useApiResource } from '../../lib/useApiResource';
import { AgentDesk } from '../scenery/AgentDesk';
import { defaultApp, setupApp } from './AppForTask';
import { useConnections } from './MyAccess';
import { action, agentWatches } from './useAssignments';
import QuestionAssignment from './QuestionAssignment';
import { ConnectForTask } from './SearchSelection';

type Match = { kind: 'page' | 'notebook' } & ({ title: string; source?: string } | { unavailable: true });
type Preview = { hits: Match[]; latestRequest?: string };

function Matches({ hits }: Pick<Preview, 'hits'>) {
  if (!hits.length) return <p className="mt-3 text-set-dim" role="status">No passages yet. You can watch for the first match.</p>;
  return <details className="mt-3" open={hits.length <= 2}>
    <summary className="cursor-pointer py-2 font-medium">{hits.length === 1 ? '1 matching passage' : hits.length + ' matching passages'}</summary>
    <ol className="space-y-1.5 text-set-dim">
      {hits.map((item, i) => {
        const Icon = item.kind === 'page' ? FileText : BookOpen;
        return <li key={i} className="flex items-start gap-2">
          <Icon size={15} className="mt-1 shrink-0" aria-hidden/>
          {'unavailable' in item ? 'Source changed or unavailable' : <bdi className="line-clamp-2">{item.title}{item.source && ' · ' + item.source}</bdi>}
        </li>;
      })}
    </ol>
  </details>;
}

type Props = { spaceId: string; terms: string; back: () => void; dismiss: () => void };
const scope = { pages: 'pages', notebooks: 'notebooks', workspace: 'pages and notebooks' };

export default function WatchSearch({ spaceId, terms, back, dismiss }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const location = useLocation();
  const opened = useRef(location.key);
  const [tracking, track] = useState(false);
  const [selected, select] = useState<string>();
  const { data, loading, error, reload } = useConnections(spaceId);
  const connections = data?.mcpEnabled ? data.connections : [];
  const current = connections.filter(c => c.canAssign && c.canPickUp && c.searchIn && c.pickup?.mode === 'set' && !c.pickup.review);
  const available = current.filter(c => !c.usage || c.usage.queued + c.usage.watching < c.usage.limit);
  const preferred = current.find(c => c.native) ?? (current.length === 1 ? current[0] : undefined);
  // Keep an explicit selection bound to its pickup. Never silently change
  // the search scope or use an external client to handle a local request.
  const agent = selected ? current.find(c => c.pickup?.id === selected) : preferred;
  const destinations = agent ? [{ id: agent.id, name: agent.name, native: agent.native, pickup: agent.pickup! }] : [];
  const canConnect = !connections.some(c => c.native) && !current.length && !selected;
  const apps = !current.length && !selected ? connections.filter(c => c.setup?.searchIn) : [];
  const [choice, choose] = useState<string>();
  const selection = choice ?? defaultApp(apps);
  const setupChoice = apps.find(c => c.id === selection);
  const searchIn = agent?.searchIn ?? setupChoice?.setup?.searchIn ?? 'workspace';

  const eligible = data?.mcpEnabled && !error && (agent || canConnect || apps.length > 0);
  const preview = useApiResource<Preview>(eligible ? `/spaces/${spaceId}/mcp/preview-search` : null,
    { keywords: terms, searchIn, setupId: setupChoice?.id, ...(agent && { agentId: agent.id, pickupId: agent.pickup!.id }) });
  const latest = !preview.error && !preview.loading && preview.data?.latestRequest;
  const refresh = () => { reload(); preview.reload(); };

  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    el.querySelector('h2')?.focus({ preventScroll: true });
    return () => el.close();
  }, []);
  useEffect(() => {
    // First connection opens the receipt in Inbox. Close both layers when
    // navigating there or following a result from an existing connection.
    if (location.key !== opened.current) dismiss();
  }, [location.key, dismiss]);

  function options() {
    const send = <QuestionAssignment key={selected ?? 'initial'} watchSearch agents={destinations}
      spaceId={spaceId} searchIn={searchIn} sources={[]} instructions={terms} summary={'Search for “' + terms + '”'}
      loading={loading} reload={refresh} onTracking={track} onRefine={back}/>;
    if (tracking) return send;
    if (error) return <div role="alert">Couldn’t check agent access.{' '}
      <button type="button" className={action} onClick={reload}>Retry connections</button></div>;
    if (!data && loading) return <p role="status">Checking connections…</p>;
    if (!data?.mcpEnabled) return <p role="status">Agent connections are off on this server.</p>;
    if (eligible && preview.error) return <p role="alert">Couldn’t check matching passages.{' '}
      <button type="button" className={action} onClick={refresh}>Retry preview</button></p>;
    if (eligible && !apps.length && preview.loading) return <p role="status">Checking passages…</p>;
    if (latest && agent) return <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="text-set-dim">Watching with {agent.portrait?.look?.name || agent.name}</span>
      <Link className="set-btn-primary inline-flex min-h-11 items-center gap-2"
        to={`/app/space/${spaceId}/inbox?view=agents&requestId=${latest}`}>Open latest reply <ArrowRight size={16} aria-hidden/></Link>
    </div>;
    if (canConnect || apps.length) return <ConnectForTask spaceId={spaceId} loading={loading || preview.loading} reload={reload}
      canConnect={canConnect} setup={apps.map(setupApp)} selection={selection} onSelect={choose}
      task={{ tool: 'find_passages', keywords: terms, watch: true }}/>;
    if (agent && available.includes(agent)) return send;
    if (!agent && current.length) return selected ? <p role="status">This connection changed. Choose an agent again.</p> : null;
    if (current.length) return <p>No watch slots available.{' '}
      <Link className={action} to={agentWatches(spaceId, agent?.id)}>Manage watches</Link></p>;
    return <Link to={`/app/space/${spaceId}/settings?tab=mcp&connect=agents`} className={action}>
      Check agent access <ArrowRight size={15} aria-hidden/>
    </Link>;
  }

  return <dialog ref={dialog} aria-labelledby="watch-search-title" onKeyDown={e => e.stopPropagation()}
    onCancel={e => { e.preventDefault(); e.stopPropagation(); back(); }}
    onClick={e => { e.stopPropagation(); if (e.target === e.currentTarget) back(); }}
    className="set-onboarding set-card m-auto max-h-[calc(100dvh-1.5rem)] w-[min(32rem,calc(100%-1.5rem))] max-w-none overflow-y-auto overscroll-contain p-0 text-left text-set-text backdrop:bg-black/60">
    <div className="min-w-0 p-4 text-sm leading-relaxed [overflow-wrap:anywhere] sm:p-6">
      <button type="button" className="-mt-2 mb-1 inline-flex min-h-11 items-center gap-2 text-set-dim hover:text-set-text" onClick={back}>
        <ArrowLeft size={16} aria-hidden/>Back to search
      </button>
      <h2 id="watch-search-title" tabIndex={-1} className="set-display mb-3 text-2xl focus:outline-none">
        {tracking ? 'Agent work' : 'Watch search'}
      </h2>
      {!tracking && <>
        {current.length > 0 && (current.length > 1 || selected) && <label className="mb-3 block font-medium">Agent
          <select className="set-input mt-1 block min-h-11 w-full text-base" disabled={loading}
            value={agent?.pickup?.id ?? ''} onChange={e => select(e.currentTarget.value)}>
            <option disabled value="">Choose an agent</option>
            {current.map(c => <option key={c.id} value={c.pickup!.id}>
              {c.portrait?.look?.name || c.name} · {c.id.slice(0, 8)}
            </option>)}
          </select>
        </label>}
        {eligible && <AgentDesk signal={latest ? 'watching' : 'idle'} preview="read" look={agent?.portrait?.look}>
          <h3 className="text-base font-semibold"><bdi>{terms}</bdi></h3>
          <p className="mt-1 text-[13px]">SET checks {scope[searchIn]} about once a minute. Changes to the top five passages go to Inbox.</p>
        </AgentDesk>}
        {eligible && apps.length > 0 && preview.loading && <p role="status" className="mt-3">Checking passages…</p>}
        {eligible && !preview.error && !preview.loading && preview.data && <Matches hits={preview.data.hits}/>}
      </>}
      <div className="mt-3">{options()}</div>
    </div>
  </dialog>;
}
