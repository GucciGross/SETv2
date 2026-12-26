import { useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, Check, Plug } from 'lucide-react';
import { api, ApiError } from '../../lib/api';
import { useApp } from '../../stores/app';
import { AgentDesk } from '../scenery/AgentDesk';
import { canFind } from '../../lib/sourceQuestion';
import { uuid } from '../../lib/utils';
import { connectSetAgent, type FirstTask, type Work } from './useAssignments';
import type { Background } from './MyAccess';
import GuideMark from '../onboarding/GuideMark';
import './pickup.css';

export function ProviderLink({ spaceId, agentId }: { spaceId: string; agentId?: string }) {
  return <Link className="inline-flex min-h-11 items-center font-medium text-set-accent hover:underline"
    state={{ backgroundSetup: true, agentId }} to={'/app/space/' + spaceId + '/settings?tab=providers'}>
    Set up custom replies
  </Link>;
}

export function ProviderChoice({ spaceId, agentId, provider, canUseAI, selected, choose }: Background & {
  spaceId: string; agentId?: string; selected?: string; choose: (id?: string) => void;
}) {
  if (canUseAI === false) return <p className="py-2 text-set-dim">Custom replies need AI access. Ask a workspace owner.</p>;
  return provider ? <label className="flex min-h-11 cursor-pointer items-start gap-2 py-2">
    <input type="checkbox" className="mt-1 size-4 shrink-0 accent-set-accent"
      checked={selected === provider.id} onChange={e => choose(e.target.checked ? provider.id : undefined)}/>
    <span><span className="font-medium">Use {provider.label} for custom replies</span>
      <span className="mt-0.5 block text-set-dim">Sends instructions and selected sources to the workspace model. Charges may apply.</span>
    </span>
  </label> : <div><ProviderLink spaceId={spaceId} agentId={agentId}/></div>;
}

const starters = {
  list_my_tasks: { label: 'Prioritize my tasks', goal: 'tasks' },
  find_passages: { label: 'Find passages', goal: 'read' },
  get_next_learning_step: { label: 'Next lesson', goal: 'study' },
  list_pages: { label: 'Find pages', goal: 'read' },
  get_agent_permissions: { label: 'Check access', goal: 'access' },
} as const;

export default function BackgroundSetup({ spaceId, background, connected, onExternal }: {
  spaceId: string; background: Background; connected: (id: string) => void; onExternal?: () => void;
}) {
  const paths = useApp(s => s.surfaces.paths);
  const navigate = useNavigate();
  const [choice, choose] = useState<string>();
  const [task, select] = useState<FirstTask['tool']>();
  const [watch, follow] = useState(false);
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, warn] = useState('');
  const changed = !!choice && choice !== background.provider?.id;
  const options = ['list_my_tasks', 'find_passages', paths ? 'get_next_learning_step' : 'list_pages', 'get_agent_permissions'] as const;
  const tool = task && options.some(key => key === task) ? task : undefined;
  const canWatch = tool === 'list_my_tasks' || tool === 'get_next_learning_step' || tool === 'find_passages';
  const ready = tool !== 'find_passages' || canFind(search);
  const retry = useRef<{ key: string; requestId: string }>();
  const active = useRef(false);
  const panel = useRef<HTMLElement>(null);

  async function connect() {
    const user = useApp.getState().user?.id;
    if (active.current || !user || changed || !ready || spaceId !== useApp.getState().currentSpaceId) return;
    const current = () => panel.current?.isConnected && useApp.getState().user?.id === user &&
      useApp.getState().currentSpaceId === spaceId;
    const key = JSON.stringify([spaceId, user, choice, tool, canWatch && watch, tool === 'find_passages' && search.trim()]);
    if (tool && retry.current?.key !== key) retry.current = { key, requestId: uuid() };
    const requestId = retry.current?.requestId;
    const updates = canWatch && watch ? { watch: true as const } : {};
    const first = tool && requestId ? tool === 'find_passages'
      ? { tool, requestId, keywords: search.trim(), ...updates } : { tool, requestId, ...updates } : undefined;
    const open = () => navigate('/app/space/' + spaceId + '/inbox?view=agents&requestId=' + requestId);
    active.current = true;
    setBusy(true);
    warn('');
    try {
      const saved = await connectSetAgent(spaceId, choice, first);
      if (!current()) return;
      if (first && saved.requestId === first.requestId) open();
      else connected(saved.id);
    } catch (e) {
      if (!current()) return;
      const denied = e instanceof ApiError && [400, 403, 404, 409].includes(e.status);
      // Read only this request after an uncertain POST. Never repeat
      // connection consent or dispatch a second task to verify the first.
      if (first && !denied) {
        const receipt = await api.get<{ items: Work[] }>('/spaces/' + spaceId +
          '/mcp/mine/handoffs?requestId=' + first.requestId).catch(() => null);
        if (!current()) return;
        if (receipt?.items?.some(w => w.requestId === first.requestId && w.native)) return open();
      }
      warn(denied ? first ? e.message : 'Access or workspace AI changed. Refresh connections and try again.'
        : first ? 'Couldn’t confirm your task. Retry here or check Agent work.'
        : 'Couldn’t confirm the connection. Refresh or try again.');
    } finally {
      active.current = false;
      setBusy(false);
    }
  }

  return <section aria-label="SET agent" ref={panel} className="set-card min-w-0 p-4 text-sm leading-relaxed sm:p-6 [overflow-wrap:anywhere]">
    <AgentDesk signal="idle" preview={tool && starters[tool].goal}>
      <h3 className="set-display text-xl sm:text-2xl">SET agent</h3>
      <p className="mt-1">Get replies in your Inbox, even with your browser closed.</p>
    </AgentDesk>
    <form className="set-pickup-form" onSubmit={event => { event.preventDefault(); void connect(); }}>
      <fieldset className="min-w-0" disabled={busy}>
        <legend className="mb-2 font-semibold">First task <span className="font-normal text-set-dim">· Optional</span></legend>
        <div className="set-first-tasks">
          {options.map(key => <button key={key} type="button" className="set-pickup-task"
            aria-pressed={tool === key} onClick={() => {
              select(tool === key ? undefined : key);
              follow(false);
              warn('');
            }}>
            <GuideMark goal={starters[key].goal}/><span>{starters[key].label}</span>
            {tool === key && <Check size={17} aria-hidden/>}
          </button>)}
        </div>
        {tool === 'find_passages' && <label className="mt-3 block font-medium">Search pages and notebooks
          <input type="search" aria-invalid={!!search.trim() && !ready} maxLength={120}
            className="set-input mt-1 block min-h-11 w-full font-normal" value={search}
            onChange={e => { setSearch(e.target.value); warn(''); }}/>
          {search.trim() && !ready && <span className="font-normal text-set-warn" role="status">Use at least two characters, including a letter or number.</span>}
        </label>}
        {canWatch && <label className="mt-2 flex min-h-11 cursor-pointer items-center gap-2 font-medium">
          <input type="checkbox" className="size-4 shrink-0 accent-set-accent" checked={watch}
            onChange={e => follow(e.target.checked)}/>Send Inbox updates when the result changes
        </label>}
        <p className="mt-3 text-set-dim">SET can read and reply. It can’t edit pages or approve requests.</p>
        <ProviderChoice spaceId={spaceId} {...background} selected={choice} choose={choose}/>
        <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-1">
          <button type="submit" disabled={changed || !ready}
            className="set-btn-primary inline-flex min-h-11 items-center gap-2">
            {busy ? 'Connecting…' : !tool ? 'Connect SET agent' : canWatch && watch ? 'Connect and watch' : 'Connect and run'}
            <ArrowRight size={16} aria-hidden/>
          </button>
          {onExternal && <button type="button" onClick={onExternal} className="inline-flex min-h-11 items-center gap-2 font-medium text-set-accent hover:underline">
            <Plug size={16} aria-hidden/>Connect an MCP app
          </button>}
        </div>
      </fieldset>
    </form>
    {(error || changed) && <p role="alert" className="mt-2 text-set-err">
      {changed ? 'Workspace AI changed. Choose the provider again or use only built-in tasks.' : error}
    </p>}
  </section>;
}
