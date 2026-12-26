import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Plug } from 'lucide-react';
import { api, ApiError } from '../../lib/api';
import { useApp } from '../../stores/app';
import { AgentDesk } from '../scenery/AgentDesk';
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

export default function BackgroundSetup({ spaceId, background, connected, onExternal }: {
  spaceId: string; background: Background; connected: (id: string) => void; onExternal: () => void;
}) {
  const paths = useApp(s => s.surfaces.paths);
  const [choice, choose] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, warn] = useState('');
  const changed = !!choice && choice !== background.provider?.id;

  async function connect() {
    if (busy || changed || spaceId !== useApp.getState().currentSpaceId) return;
    setBusy(true);
    warn('');
    try {
      const { id } = await api.post<{ id: string }>('/spaces/' + spaceId + '/mcp/mine/background', { providerConfirmation: choice });
      if (spaceId === useApp.getState().currentSpaceId) connected(id);
    } catch (e) {
      warn(e instanceof ApiError && [403, 409].includes(e.status)
        ? 'Access or workspace AI changed. Refresh connections and try again.'
        : 'Couldn’t confirm the connection. Refresh or try again.');
      setBusy(false);
    }
  }

  return <section aria-label="SET agent" className="set-card min-w-0 p-4 text-sm leading-relaxed sm:p-6 [overflow-wrap:anywhere]">
    <AgentDesk signal="idle">
      <h3 className="set-display text-xl sm:text-2xl">Work in the background</h3>
      <p className="mt-1">Get replies in your Inbox, even after you close SET.</p>
    </AgentDesk>
    <div className="set-pickup-examples" aria-label="Built-in tasks">
      <span><GuideMark goal="tasks"/>Prioritize tasks</span>
      <span><GuideMark goal="read"/>Find pages</span>
      {paths && <span><GuideMark goal="study"/>Next lesson</span>}
      <span><GuideMark goal="access"/>Check access</span>
    </div>
    <p className="mt-2">The SET agent can read and reply. It can’t edit pages or approve requests.</p>
    <fieldset disabled={busy} className="min-w-0">
      <ProviderChoice spaceId={spaceId} {...background} selected={choice} choose={choose}/>
      <div className="mt-2 flex flex-wrap items-center gap-x-6 gap-y-1">
        <button type="button" onClick={connect} disabled={changed}
          className="set-btn-primary inline-flex min-h-11 items-center gap-2">
          {busy ? 'Connecting…' : 'Connect SET agent'}<ArrowRight size={16} aria-hidden/>
        </button>
        <button type="button" onClick={onExternal} className="inline-flex min-h-11 items-center gap-2 font-medium text-set-accent hover:underline">
          <Plug size={16} aria-hidden/>Connect an MCP app
        </button>
      </div>
    </fieldset>
    {(error || changed) && <p role="alert" className="mt-2 text-set-err">
      {changed ? 'Workspace AI changed. Choose the provider again or use only built-in tasks.' : error}
    </p>}
  </section>;
}
