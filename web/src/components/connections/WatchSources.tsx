import { PinChoice } from './WatchPin';
import { useRef, useState } from 'react';
import { ArrowRight, Bell } from 'lucide-react';
import { Link } from 'react-router-dom';
import { api, ApiError } from '../../lib/api';
import type { LocalSearch, QuestionSource } from '../../lib/sourceQuestion';
import { uuid } from '../../lib/utils';
import { listRefs } from '../../lib/readingList';
import { useApp } from '../../stores/app';
import { AgentDesk } from '../scenery/AgentDesk';
import { ConnectForTask } from './SearchSelection';
import { action, agentWatches } from './useAssignments';

type Props = {
  spaceId: string; selected: QuestionSource[]; options?: LocalSearch; loading: boolean; reload: () => void;
};

// A link to the latest update also opens the existing check and stop controls.
// The preview contains neither the original instructions nor any reply text.
export default function WatchSources({ spaceId, selected, options, loading, reload }: Props) {
  const [choice, choose] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, warn] = useState('');
  const pin = useRef<HTMLInputElement>(null);
  const attempt = useRef<{ key: string; requestId: string }>();
  const agents = options?.agents ?? [];
  const watching = options?.watch;
  const agent = watching ? agents.find(a => a.id === watching.agentId)
    : choice ? agents.find(a => a.id === choice) : agents.find(a => a.native) ?? (agents.length === 1 ? agents[0] : undefined);
  const name = selected.length === 1 ? selected[0].title : selected.length + ' selected sources';
  const inbox = '/app/space/' + spaceId + '/inbox?view=agents';

  async function start() {
    if (!agent || busy || loading || watching || !selected.length || useApp.getState().currentSpaceId !== spaceId) return;
    const pinHome = !!pin.current?.checked;
    const sources = listRefs(selected);
    const key = JSON.stringify([agent.pickup.id, sources, pinHome]);
    if (attempt.current?.key !== key) attempt.current = { key, requestId: uuid() };
    setBusy(true);
    warn('');
    try {
      const response = await api.post<{ enabled: boolean }>('/spaces/' + spaceId + '/mcp/mine/source-watch', {
        agentId: agent.id, pickupId: agent.pickup.id, requestId: attempt.current.requestId,
        sources, ...(pinHome && { pinHome: true }),
      });
      attempt.current = undefined;
      if (!response.enabled) warn('This watch was stopped. Start a new watch to resume.');
    } catch (e) {
      warn(e instanceof ApiError && [400,403,404,409].includes(e.status) ? e.message
        : 'Couldn’t confirm this watch. Check Agent work or retry.');
    } finally {
      if (spaceId === useApp.getState().currentSpaceId) reload();
      setBusy(false);
    }
  }

  if (!agent && !agents.length && !options?.canConnect && !options?.setup?.length) return <p role="status" className="mt-4">
    No SET agent can watch this selection.{' '}
    <Link to={'/app/space/' + spaceId + '/settings?tab=mcp'} className={action}>Check access</Link>
  </p>;
  return <section aria-label="Source watch" className="mt-4 text-sm [overflow-wrap:anywhere]">
    <AgentDesk signal={watching ? 'watching' : busy ? 'waiting' : 'idle'} preview={watching ? undefined : 'read'}>
      <h3 className="font-semibold">{name || 'Untitled'}</h3>
      {watching ? <p role="status" className="mt-1">Watching with {agent?.name ?? 'SET'}</p> :
        <p className="mt-1">Get Inbox updates when saved content changes. No AI needed.</p>}
    </AgentDesk>
    {watching ? <Link className={action} to={inbox + '&requestId=' + watching.requestId + '&filter=watching'}>
      Open watch <ArrowRight size={16} aria-hidden/>
    </Link> : !agents.length ? <ConnectForTask spaceId={spaceId} loading={loading} reload={reload}
      setup={options?.setup} canConnect={options?.canConnect}
      task={{ tool: 'watch_sources', sources: listRefs(selected) }}/> : <>
      {agents.length > 1 && <label className="mt-3 block font-medium">Agent
        <select className="set-input mt-1 min-h-11 w-full text-base" disabled={busy || loading}
          value={agent?.id ?? ''} onChange={e => { choose(e.currentTarget.value); warn(''); }}>
          <option value="" disabled>Choose an agent</option>
          {agents.map(a => <option key={a.id} value={a.id}>{a.name} · {a.id.slice(0, 8)}{a.nickname && ' · ' + a.nickname}</option>)}
        </select>
      </label>}
      {agent && !agent.native && <p className="mt-3 text-set-dim">
        {agent.name} runs in SET. Slack gets a card if you subscribed to handoffs.
      </p>}
      {agent && <PinChoice key={agent.pickup.id} inputRef={pin} disabled={busy || loading}/>}
      <button type="button" className="set-btn-primary mt-3 inline-flex min-h-11 items-center gap-2" onClick={start}
        disabled={!agent || busy || loading}>
        <Bell size={16} aria-hidden/>{busy || loading ? 'Checking…' : selected.length === 1 ? 'Watch ' + selected[0].kind : 'Watch sources'}
      </button>
      {error && <p role="alert" className="mt-2">{error}{' '}
        <Link className={action} to={agentWatches(spaceId, agent?.id)}>Open Watching</Link>
      </p>}
    </>}
  </section>;
}
