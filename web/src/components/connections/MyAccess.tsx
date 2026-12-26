import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { RefreshCw, Unplug } from 'lucide-react';
import { api } from '../../lib/api';
import { useApiResource } from '../../lib/useApiResource';
import { accessLabel, type AgentTask } from '../../lib/connectionSetup';
import { confirmDialog } from '../Confirm';
import type { BotLook } from '../../lib/botLooks';
import AgentPortrait from './AgentPortrait';
import { AgentMark, agentLabel } from './AgentMark';

export type Background = { canUseAI?: boolean; provider: { id: string; label: string } | null };
export type Pickup = {
  id: string; listening: boolean; mode?: 'set'; provider?: string | null; review?: boolean;
};
export type Connection = {
  id: string; name: string; installedAt: string; policy: string;
  lastUsed: string | null; mcpScope: string | null;
  portrait?: { revision: number; look: BotLook | null } | null;
  permissionCheck: { at: string; ok: boolean } | null;
  canPickUp?: boolean; pickup?: Pickup | null; native?: boolean;
  searchIn?: import('./useAssignments').SearchIn;
  setup?: { brief: boolean; searchIn?: import('./useAssignments').SearchIn };
  usage?: import('./useAssignments').WatchUsage;
  canAssign?: boolean; hasAssignments?: boolean; questionKinds?: ('page' | 'notebook')[];
  tasks?: AgentTask[]; lastTask?: { tool: string; at: string; ok: boolean } | null;
  canCheck: boolean; canSuggest: boolean; canBrief?: boolean;
  briefWatch?: string; priorityWatch?: string; lessonWatch?: string;
  apiScopes: string[] | null; apiTools: string[] | null; apiExpiresAt: string | null;
};
type List = { connections: Connection[]; mcpEnabled: boolean; background?: Background | null };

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

export default function MyAccess({ spaceId, workspace, list }: {
  spaceId: string; workspace: string; list: ReturnType<typeof useConnections>;
}) {
  const { data, error, loading, reload } = list;
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  async function disconnect(c: Connection) {
    if (busy || !(await confirmDialog({
      title: 'Disconnect ' + c.name + '?', confirmLabel: 'Disconnect', danger: true,
      body: c.native ? 'This stops background pickup and removes this agent’s assignments from your Inbox.' :
        'Installation ' + c.id.slice(0, 8) + ' will lose MCP, API and collection access to ' + workspace + '. You will need to authorize it again.',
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
    <p className="mt-1 text-set-dim">Apps and keys authorized in {workspace}.</p>
    {message && <p role="status" className="mt-3">{message}</p>}
    {loading && !data && <p role="status" className="mt-4">Checking connections…</p>}
    {(error || (data && !data.connections)) && <p role="alert" className="mt-4 text-set-err">
      Couldn’t confirm your connections. Refresh to try again.
    </p>}
    {!error && data?.connections?.length === 0 && <div className="mt-5 border-t border-set-border pt-5">
      <h4 className="font-semibold">No connected apps or keys</h4>
      <Link className="mr-5 inline-flex min-h-11 items-center text-set-accent underline" to="?tab=mcp">Connect an agent</Link>
      <Link className="inline-flex min-h-11 items-center text-set-accent underline" to="?tab=mcp&connect=api">Use the Content API</Link>
    </div>}
    {!error && <ul className="mt-4 divide-y divide-set-border">
      {data?.connections?.map(c => <li key={c.id} className="flex min-w-0 flex-wrap items-start gap-x-5 gap-y-2 py-4">
        <AgentMark look={c.portrait?.look}/>
        <div className="min-w-0 flex-1 basis-56">
          <h4 className="text-base font-semibold [overflow-wrap:anywhere]">{agentLabel(c.name, c.portrait?.look)}{c.policy === 'paused' && ' · Paused'}</h4>
          <p className="my-1 select-text font-mono text-xs text-set-dim [overflow-wrap:anywhere]">{c.id}</p>
          {c.native && <p>Runs in SET · Read and reply</p>}
          {c.mcpScope && <p>MCP · {accessLabel(c.mcpScope)}
            {c.mcpScope.includes('mcp:drafts') && ' · Includes private drafts and study notes'}
          </p>}
          {c.pickup && <Link className="inline-flex min-h-11 items-center gap-2 font-medium text-set-accent hover:underline"
            to={'?tab=mcp&connect=agents&assigned=' + c.id}>
            Automatic pickup · {!c.canPickUp || c.pickup.review ? 'Check access' :
              c.pickup.mode === 'set' ? 'Runs in SET' : c.pickup.listening ? 'Listening' : 'Waiting for listener'}
          </Link>}
          {c.apiExpiresAt && <p>API · {c.apiTools?.length === 1 && c.apiTools[0] === 'get_agent_permissions' &&
            c.apiScopes?.length === 1 ? 'Permissions check only'
            : c.apiTools?.length === 1 && c.apiTools[0] === 'get_next_learning_step' && c.apiScopes?.length === 1
              ? 'Read my next learning step' : c.apiScopes?.join(', ')} · Expires {format(c.apiExpiresAt)}</p>}
          <p className="mt-1 text-set-dim">Added {format(c.installedAt)}
            {c.mcpScope && (c.lastUsed ? ' · Last MCP use ' + format(c.lastUsed) : ' · Awaiting first MCP request')}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-x-4">
          <AgentPortrait spaceId={spaceId} agent={c} list={list}/>
          <button type="button" className="set-btn inline-flex min-h-11 items-center gap-2"
            disabled={busy || loading} onClick={() => disconnect(c)}><Unplug size={15} aria-hidden/>Disconnect</button>
        </div>
      </li>)}
    </ul>}
  </section>;
}
