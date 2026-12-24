import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, RefreshCw, Unplug } from 'lucide-react';
import { api } from '../../lib/api';
import { useApiResource } from '../../lib/useApiResource';
import { useApp } from '../../stores/app';
import AskAgent from '../AskAgent';
import { confirmDialog } from '../Confirm';

export type Connection = {
  id: string; name: string; installedAt: string; policy: string;
  lastUsed: string | null; mcpScope: string | null;
  permissionCheck: { at: string; ok: boolean } | null;
  canCheck: boolean; canSuggest: boolean;
  apiScopes: string[] | null; apiTools: string[] | null; apiExpiresAt: string | null;
};
type List = { connections: Connection[]; mcpEnabled: boolean };

export function useConnections(spaceId: string | null) {
  const result = useApiResource<List>(spaceId ? '/spaces/' + spaceId + '/mcp/mine' : null);
  const { data, reload } = result;
  useEffect(() => {
    if (!spaceId) return;
    const ends = (data?.connections ?? []).flatMap(c => c.apiExpiresAt ? [Date.parse(c.apiExpiresAt)] : []);
    const wait = Math.min(...ends) - Date.now();
    const timer = Number.isFinite(wait) && wait > 0 ? window.setTimeout(reload, wait + 500) : undefined;
    window.addEventListener('focus', reload);
    return () => { window.removeEventListener('focus', reload); window.clearTimeout(timer); };
  }, [spaceId, data, reload]);
  return result;
}

const format = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

function CheckResult({ agent }: { agent: Connection }) {
  const check = agent.permissionCheck;
  if (agent.policy === 'paused') return <>Paused. Ask an owner to resume this agent.</>;
  if (agent.canCheck === false) return <>This agent can’t run the permission check. Ask an owner about its access.</>;
  if (!check) return <>Signed in. Waiting for the agent to run the permission check.</>;
  if (!check.ok) return <>Permission check failed at {format(check.at)}. Check the workspace in your app and repeat the prompt.</>;
  return <span className="inline-flex items-center gap-1.5 text-set-ok">
    <CheckCircle2 size={16} className="shrink-0" aria-hidden/>Permission check passed · {format(check.at)}
  </span>;
}

export function AgentCheck({ spaceId, list }: { spaceId: string; list: ReturnType<typeof useConnections> }) {
  const { data, error, loading, reload } = list;
  const paths = useApp(s => s.surfaces.paths);
  const [selected, select] = useState('');
  const agents = error ? [] : data?.connections?.filter(c => c.mcpScope) ?? [];
  const agent = selected ? agents.find(c => c.id === selected) : agents.length === 1 ? agents[0] : undefined;
  return <section aria-label="Agent check" className="mt-4 border-t border-set-border pt-2">
    <div className="flex flex-wrap items-center justify-between gap-x-4">
      <h4 className="font-semibold">Your agent in SET</h4>
      <button type="button" onClick={reload} disabled={loading} className="inline-flex min-h-11 items-center gap-2 font-medium text-set-accent hover:underline">
        <RefreshCw size={15} aria-hidden/>Refresh connections
      </button>
    </div>
    {(agents.length > 1 || (agents.length && selected && !agent)) ? <select aria-label="Check installation" className="set-input mb-2 min-h-11 max-w-full"
      value={agent?.id ?? ''} onChange={e => select(e.target.value)}>
      <option disabled value="">Choose an installation</option>
      {agents.map(c => <option key={c.id} value={c.id}>{c.name} · {c.id.slice(0, 8)}</option>)}
    </select> : null}
    <div role="status" className="text-set-dim">
      {error || (!loading && !data?.connections) ? 'Couldn’t check your agents. Refresh to try again.'
        : !agent && agents.length ? 'Choose an installation to see its permission check.'
        : !agent ? loading ? 'Checking connections…' : 'No agent signed in here yet. After sign-in, return here and refresh.'
        : <>
          <p className="mb-1 font-medium text-set-text">{agent.name} · {agent.mcpScope?.includes('mcp:write') ? 'Read and write' : 'Read only'}
            {agent.mcpScope?.includes('mcp:drafts') && ' · Includes private drafts and study notes'}</p>
          <CheckResult agent={agent}/>
          <p className="mt-2 text-xs">Match this installation ID to the one your agent reports.</p>
          <p className="select-text font-mono text-xs">{agent.id}</p>
        </>}
    </div>
    {agent && <div className="mt-1 flex flex-wrap items-center gap-x-6">
      {paths && agent.canSuggest && <AskAgent key={agent.id} spaceId={spaceId}/>}
      <Link className="inline-flex min-h-11 items-center font-semibold text-set-accent hover:underline" to="?tab=mcp&connect=access">My access</Link>
    </div>}
  </section>;
}

export default function MyAccess({ spaceId, workspace, list }: {
  spaceId: string; workspace: string; list: ReturnType<typeof useConnections>;
}) {
  const { data, error, loading, reload } = list;
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  async function disconnect(c: Connection) {
    if (busy || !(await confirmDialog({
      title: 'Disconnect ' + c.name + '?', confirmLabel: 'Disconnect', danger: true,
      body: 'Installation ' + c.id.slice(0, 8) + ' will lose MCP, API and collection access to ' + workspace + '. You will need to authorize it again.',
    }))) return;
    setMessage('');
    setBusy(true);
    try {
      await api.post('/spaces/' + spaceId + '/mcp/mine/' + c.id + '/revoke', {});
      list.update(snapshot => ({ ...snapshot, connections: snapshot.connections.filter(row => row.id !== c.id) }));
      setMessage('Disconnected ' + c.name + '.');
    } catch {
      setMessage('Couldn’t confirm the disconnect. Refresh the list before trying again.');
    } finally { setBusy(false); reload(); }
  }
  return <section className="min-w-0 text-sm leading-relaxed [overflow-wrap:anywhere]" aria-labelledby="my-connection-heading">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 id="my-connection-heading" className="text-xl font-semibold">My access</h3>
      <button type="button" className="set-btn inline-flex min-h-11 items-center gap-2" disabled={busy || loading} onClick={reload}>
        <RefreshCw size={15} aria-hidden/>Refresh
      </button>
    </div>
    <p className="mt-1 text-set-dim">Apps and API keys you authorized in {workspace}. Each installation has its own access.</p>
    {message && <p role="status" className="mt-3">{message}</p>}
    {loading && !data && <p role="status" className="mt-4">Checking connections…</p>}
    {(error || (data && !data.connections)) && <p role="alert" className="mt-4 text-set-err">
      Couldn’t confirm your connections. Refresh to try again.
    </p>}
    {!error && data?.connections?.length === 0 && <div className="mt-5 border-t border-set-border pt-5">
      <h4 className="font-semibold">No current connections</h4>
      <Link className="mr-5 inline-flex min-h-11 items-center text-set-accent underline" to="?tab=mcp">Connect an agent</Link>
      <Link className="inline-flex min-h-11 items-center text-set-accent underline" to="?tab=mcp&connect=api">Use the Content API</Link>
    </div>}
    {!error && <ul className="mt-4 divide-y divide-set-border">
      {data?.connections?.map(c => <li key={c.id} className="flex min-w-0 flex-wrap items-start gap-x-5 gap-y-2 py-4">
        <div className="min-w-0 flex-1 basis-56">
          <h4 className="text-base font-semibold">{c.name}{c.policy === 'paused' && ' · Paused'}</h4>
          <p className="my-1 select-text font-mono text-xs text-set-dim">{c.id}</p>
          {c.mcpScope && <p>MCP · {c.mcpScope.includes('mcp:write') ? 'Read and write' : 'Read only'}
            {c.mcpScope.includes('mcp:drafts') && ' · Includes private drafts and study notes'}
          </p>}
          {c.apiExpiresAt && <p>API · {c.apiTools?.length === 1 && c.apiTools[0] === 'get_agent_permissions' &&
            c.apiScopes?.length === 1 ? 'Permissions check only'
            : c.apiTools?.length === 1 && c.apiTools[0] === 'get_next_learning_step' && c.apiScopes?.length === 1
              ? 'Read my next learning step' : c.apiScopes?.join(', ')} · Expires {format(c.apiExpiresAt)}</p>}
          <p className="mt-1 text-set-dim">Added {format(c.installedAt)}
            {c.mcpScope && (c.lastUsed ? ' · Last MCP use ' + format(c.lastUsed) : ' · Awaiting first MCP request')}
          </p>
        </div>
        <button type="button" className="set-btn inline-flex min-h-11 items-center gap-2"
          disabled={busy || loading} onClick={() => disconnect(c)}><Unplug size={15} aria-hidden/>Disconnect</button>
      </li>)}
    </ul>}
  </section>;
}
