import { AgentOperations, SlackSetup } from './AgentOperations';
import { useEffect, useState } from 'react';
import { confirmDialog } from './Confirm';
import { useParams, useSearchParams, Link } from 'react-router-dom';
import { api } from '../lib/api';
import { Activity, ScrollText, KeyRound, Ban, Copy } from 'lucide-react';
import { BarChart, Bar, XAxis, YAxis, Tooltip } from './DitherChart';
import { useApp, type Space } from '../stores/app';
import { useApiResource } from '../lib/useApiResource';
import MemoryLinks from './MemoryLinks';
import AgentMemorySetup from './AgentMemorySetup';
import AgentSetup from './connections/AgentSetup';
import AgentWizard from './connections/AgentWizard';
import ContentSetup from './connections/ContentSetup';
import MyAccess, { AgentCheck, useConnections } from './connections/MyAccess';

export default function McpSettings() {
  const { spaceId } = useParams();
  const userId = useApp(s => s.user?.id);
  const space = useApp(s => s.currentSpaceId === spaceId ? s.spaces.find(item => item.id === spaceId) : undefined);
  return space && userId ? <Connections key={userId + space.id} space={space}/> : null;
}

function Connections({ space }: { space: Space }) {
  const [search] = useSearchParams();
  const { id: spaceId, role, permissions: grants } = space;
  const owner = role === 'owner';
  const canEdit = owner || role === 'editor';
  const canManage = canEdit || grants?.includes('mcpAudit') || grants?.includes('slackWorkspace');
  const links = [['agents', 'Agents'], ['api', 'API'], ['access', 'My access'], ['sources', 'Sources'],
    ...(canManage ? [['manage', 'Manage']] : [])];
  const view = links.find(([id]) => id === search.get('connect'))?.[0] ?? 'agents';
  const mine = useConnections(view === 'access' || view === 'agents' ? spaceId : null);
  const [guided, setGuided] = useState(false);
  const mcp = owner || !grants || grants.includes('mcpUse');
  const content = owner || !grants || grants.includes('contentApi');

  return <div className="min-w-0">
    <nav aria-label="Connection options" className="mb-5 flex min-w-0 flex-wrap items-center justify-between gap-x-2 border-b border-set-border text-[.8125rem] sm:justify-start sm:gap-x-7 sm:text-sm">
      {links.map(([id, label]) => <Link key={id} to={id === 'agents' ? '?tab=mcp' : '?tab=mcp&connect=' + id}
        aria-current={view === id ? 'page' : undefined}
        className="-mb-px inline-flex min-h-11 min-w-11 items-center justify-center border-b-2 border-transparent font-semibold text-set-dim hover:text-set-text aria-[current=page]:border-set-accent aria-[current=page]:text-set-accent">
        {label}
      </Link>)}
    </nav>
    {view === 'agents' && <>
      {!mcp ? <p>Ask the workspace owner for permission to use MCP.</p> :
        mine.data?.mcpEnabled === false ? <p>MCP is off on this server. Ask the operator to enable MCP or use the Content API.</p> :
        guided ? <AgentWizard spaceId={spaceId} workspace={space.name} list={mine} close={() => setGuided(false)}/> :
        <AgentSetup workspace={space.name} guide={() => setGuided(true)}>
          <AgentCheck spaceId={spaceId} list={mine}/>
        </AgentSetup>}
      {mcp && !guided && mine.data?.mcpEnabled !== false && <AgentMemorySetup/>}
      <div className="mt-3 flex flex-wrap gap-x-5 text-sm text-set-accent">
        <a href="/agents" target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center underline underline-offset-4">Client guides</a>
        <a href="/api/mcp/docs.json" target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center underline underline-offset-4">MCP tool catalog</a>
        <Link className="inline-flex min-h-11 items-center underline underline-offset-4" to="?tab=providers">Connect an AI provider</Link>
      </div>
    </>}
    {view === 'api' && <ContentSetup spaceId={spaceId} workspace={space.name} allowed={content}/>}
    {view === 'access' && <MyAccess list={mine} spaceId={spaceId} workspace={space.name}/>}
    {view === 'manage' && <Manage space={space}/>}
      {view === 'sources' && <section className="set-card mb-4 space-y-2 p-4">
        <h3 className="font-semibold">Knowledge sources</h3>
        <p className="text-sm text-set-dim">Open Memory to connect Miyo, an Obsidian vault, Dropbox, Notion or a local folder.</p>
        <MemoryLinks key={spaceId} spaceId={spaceId} canEdit={canEdit || !!grants?.includes('memoryLinks')} />
        {canEdit && <p className="text-sm">Google Docs, Sheets and Slides support a one-time import into a private draft. To import, <Link className="text-set-accent underline"
          to={`/app/space/${spaceId}/pages?draft=new`}>open a private draft</Link> and choose a file in Sources. Requires Google Workspace setup.</p>}
      </section>}
  </div>;
}

function Manage({ space }: { space: Space }) {
  const { id: spaceId, role, permissions: grants } = space;
  const owner = role === 'owner';
  const inspect = owner || !!grants?.includes('mcpAudit');
  const canEdit = owner || role === 'editor';
  const [tab, setTab] = useState<'analytics' | 'logs' | 'tokens'>('analytics');
  const [failed, setFailed] = useState(false);
  const root = '/spaces/' + spaceId + '/mcp/';
  const statsResult = useApiResource<any>(inspect ? root + 'stats' : null);
  const calls = useApiResource<{logs: any[]}>(inspect ? root + 'logs' : null);
  const access = useApiResource<{tokens: any[]}>(inspect ? root + 'tokens' : null);
  const stats = statsResult.data, logs = calls.data?.logs ?? [], tokens = access.data?.tokens ?? [];
  const error = statsResult.error || calls.error || access.error;
  const loading = statsResult.loading || calls.loading || access.loading;
  function load() {
    setFailed(false);
    statsResult.reload();
    calls.reload();
    access.reload();
  }

  return <>
      {canEdit && spaceId && <AgentOperations key={'ops'+spaceId} spaceId={spaceId} />}
      {spaceId && (owner || grants?.includes('slackWorkspace')) &&
        <SlackSetup key={'slack'+spaceId} spaceId={spaceId} owner={owner} />}
      {inspect && spaceId && (owner || grants?.includes('mcpAgents') || grants?.includes('mcpRevoke')) &&
        <AgentControls key={spaceId} spaceId={spaceId} edit={owner || !!grants?.includes('mcpAgents')}
          revoke={owner || !!grants?.includes('mcpRevoke')} refresh={async () => { load(); }} />}
      {inspect && (error || failed ? <p role="alert" className="text-sm">
        {failed ? 'Couldn’t confirm revocation.' : 'Couldn’t load access and activity.'}{' '}
        <button type="button" className="set-btn min-h-11" onClick={load}>Refresh</button>
      </p> : loading ? <p role="status">Loading access and activity…</p> : <>
      {/* Summary */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-4">
        <div className="set-card p-3 text-center">
          <div className="text-xl font-bold text-set-text">{stats?.totals?.calls_7d ?? 0}</div>
          <div className="text-[10px] text-set-dim uppercase">calls (7d)</div>
        </div>
        <div className="set-card p-3 text-center">
          <div className="text-xl font-bold text-set-text">{stats?.totals?.calls_7d > 0 ? stats.totals.success_rate + '%' : '—'}</div>
          <div className="text-[10px] text-set-dim uppercase">success</div>
        </div>
        <div className="set-card p-3 text-center">
          <div className="text-xl font-bold text-set-text">{stats?.clients?.length ?? 0}</div>
          <div className="text-[10px] text-set-dim uppercase">clients</div>
        </div>
        <div className="set-card p-3 text-center">
          <div className="text-xl font-bold text-set-text">{tokens.length}</div>
          <div className="text-[10px] text-set-dim uppercase">active tokens</div>
        </div>
      </div>

      <div className="flex gap-1 mb-3">
        {([['analytics', 'Analytics', <Activity key="a" size={13} />], ['logs', 'Logs', <ScrollText key="b" size={13} />], ['tokens', 'Access', <KeyRound key="c" size={13} />]] as const).map(([id, label, icon]) => (
          <button key={id} className={`flex min-h-11 items-center gap-1.5 px-2 py-1.5 rounded-lg text-sm ${tab === id ? 'bg-set-accent/10 text-set-accent' : 'text-set-dim hover:text-set-text'}`} onClick={() => setTab(id as any)}>
            {icon} {label}
          </button>
        ))}
      </div>

      {tab === 'analytics' && (
        <div className="set-card p-4">
          {(stats?.perTool ?? []).length === 0 && <p className="text-sm text-set-dim">No tool calls in the last 7 days. Connect a client at <a className="text-set-accent" href="/agents" target="_blank">/agents</a> to begin.</p>}
          {(stats?.perTool ?? []).length > 0 && (() => {
            const data = (stats?.perTool ?? []).slice(0, 12).map((t: any) => ({
              tool: t.tool.replace(/_/g, ' ').replace(/\w/g, (c: string) => c.toUpperCase()).slice(0, 14),
              calls: t.calls,
              ok: t.success_rate,
            }));
            const config = {
              calls: { label: 'Calls', color: 'blue' },
              ok: { label: 'Success %', color: 'green' },
            };
            return (
              <div className="rounded-xl border border-set-border overflow-hidden h-60">
                <BarChart data={data} config={config as any} bloom="low">
                  <XAxis dataKey="tool" />
                  <YAxis />
                  <Tooltip />
                  <Bar dataKey="calls" variant="gradient" />
                  <Bar dataKey="ok" variant="dotted" />
                </BarChart>
              </div>
            );
          })()}
          {(stats?.perTool ?? []).map((t: any) => (
            <div key={t.tool} className="mt-1 flex items-center justify-between text-[11px] border-t border-set-border/30 pt-1">
              <span className="font-mono text-set-dim">{t.tool}</span>
              <span className="text-set-dim">{t.calls} calls · {t.success_rate}% ok · p50 {t.p50}ms · p95 {t.p95}ms</span>
            </div>
          ))}
          {(stats?.clients ?? []).length > 0 && (
            <div className="mt-4">
              <div className="text-xs uppercase text-set-dim mb-2">Connected clients</div>
              {stats.clients.map((c: any) => (
                <div key={c.client_id} className="flex items-center justify-between text-sm py-1 border-t border-set-border/40">
                  <span className="text-set-text">{c.client_name}</span>
                  <span className="text-xs text-set-dim">{c.active_tokens} token(s) · last seen {c.last_seen_at ? new Date(c.last_seen_at).toLocaleDateString() : 'never'}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'logs' && (
        <div className="set-card divide-y divide-set-border/50 max-h-96 overflow-y-auto">
          {logs.length === 0 && <div className="p-4 text-sm text-set-dim">No calls logged yet.</div>}
          {logs.map((l, i) => (
            <div key={i} className="px-3 py-2 flex items-start gap-2 text-xs">
              <span className={`w-1.5 h-1.5 rounded-full mt-1.5 shrink-0 ${l.ok ? 'bg-green-400' : 'bg-red-400'}`} />
              <div className="flex-1 min-w-0">
                <div>
                  <span className="font-mono text-set-text">{l.tool}</span>
                  <span className="text-set-dim"> · {l.client_name ?? l.user_name ?? 'unknown'} {l.agent_id?.slice(0,8)} · {l.duration_ms}ms · {new Date(l.created_at).toLocaleString()}</span>
                </div>
                {l.error && <div className="text-red-400/80 break-words">{l.error}</div>}
              </div>
            </div>
          ))}
        </div>
      )}

      {tab === 'tokens' && (
        <div className="set-card divide-y divide-set-border/50">
          {tokens.length === 0 && <div className="p-4 text-sm text-set-dim">No active access tokens. Tokens appear here after a client completes OAuth consent.</div>}
          {tokens.map((t) => (
            <div key={t.id} className="px-3 py-2.5 flex items-center gap-2 text-sm">
              <div className="flex-1 min-w-0">
                <div className="text-set-text truncate">{t.client_name ?? t.client_id.slice(0, 12)} · {t.agent_id?.slice(0,8)}</div>
                <div className="text-[11px] text-set-dim">
                  {t.scope.split(' ').includes('mcp:write') ? 'Read and write' : 'Read only'}
                  {t.scope.split(' ').includes('mcp:drafts') && <strong className="text-set-text"> · Includes private drafts and study notes</strong>} ·
                  granted {new Date(t.created_at).toLocaleDateString()} ·
                  last used {t.last_used_at ? new Date(t.last_used_at).toLocaleString() : 'never'}
                </div>
              </div>
              <button disabled={!owner && !grants?.includes("mcpRevoke")}
                className="set-btn text-xs flex items-center gap-1 text-red-300 shrink-0"
                onClick={async () => {
                  if (!(await confirmDialog({ title: `Revoke access for ${t.client_name ?? 'this client'}?`, body: 'Connected agents stop working immediately.', confirmLabel: 'Revoke', danger: true }))) return;
                  try { await api.post(root + 'tokens/' + t.id + '/revoke'); load(); }
                  catch { setFailed(true); }
                }}
              >
                <Ban size={12} /> Revoke
              </button>
            </div>
          ))}
        </div>
      )}
      </>)}
  </>;
}

type Agent = {
  id: string; label: string | null; client_name: string; sponsor: string;
  revoked_at: string|null; installed_at:string; synced_at?:string|null; conflicts:number;
  allowed_tools?:string[]|null;review_tools?:string[];
  grants: string; policy: 'granted' | 'observe' | 'pages' | 'paused';
};

function AgentControls({ spaceId, edit, revoke, refresh }: {
  spaceId: string; edit: boolean; revoke: boolean; refresh: () => Promise<void>;
}) {
  const [agents, setAgents] = useState<Agent[]>([]);
  const [reviewable,setReviewable]=useState<string[]>([]),[names,setNames]=useState<string[]>([]);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const url = `/spaces/${spaceId}/mcp/agents`;
  useEffect(() => {
    let active = true;
    api.get(url).then(r => { if (active) {setAgents(r.agents??[]);setReviewable(r.reviewable??[]);setNames(r.tools??[]);} })
      .catch(() => { if (active) setMessage('Could not load agents.'); });
    return () => { active = false; };
  }, [url]);
  async function disconnect(a: Agent) {
    if (!await confirmDialog({ title: 'Revoke ' + (a.label || a.client_name) + '?',
      body: 'Installation ' + a.id.slice(0,8) + ' will lose OAuth, API and collection access permanently. Its past activity stays in the history.',
      confirmLabel:'Revoke installation', danger:true })) return;
    setBusy(true);
    try {
      await api.post(url + '/' + a.id + '/revoke',{});
      setAgents(list=>list.map(item=>item.id===a.id?{...item,revoked_at:new Date().toISOString()}:item));
      setMessage('Revoked ' + (a.label || a.client_name) + '.');
      await refresh();
    } catch { setMessage('Could not confirm revocation. Refresh the list and try again.'); }
    finally { setBusy(false); }
  }
  const past = agents.filter(a=>a.revoked_at);
  return <section className="set-card mb-4 p-4">
    <h3 className="font-semibold">Workspace agents</h3>
    <p className="mb-3 text-sm text-set-dim">Each installation has its own access. Pausing one stops its tools and subscriptions until you restore access.</p>
    {agents.length === past.length && !message && <p className="text-sm">No current installations.</p>}
    {agents.filter(a=>!a.revoked_at).map(a => <form key={a.id} className="grid gap-2 border-t border-set-border py-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end"
      onSubmit={async e => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        setBusy(true); setMessage('');
        try {
          const allowedTools=data.has('restrict')?String(data.get('allowed')||'').split(/[\s,]+/).filter(Boolean):null;
          if(allowedTools?.some(name=>!names.includes(name))){setMessage('Check the tool names in the catalog.');return;}
          const reviewTools=data.getAll('review');
          if(reviewTools.length&&allowedTools&&(!allowedTools.includes('request_approval')||reviewTools.some(name=>!allowedTools.includes(String(name))))){setMessage('Allow request_approval and each tool that requires approval.');return;}
          await api.patch(url + '/' + a.id, { label: data.get('label'), policy: data.get('policy'),allowedTools,reviewTools });
          setMessage('Saved access for ' + (data.get('label') || a.client_name) + '.');
        } catch { setMessage('Could not save permissions. Try again.'); }
        finally { setBusy(false); }
      }}>
      <div className="flex flex-wrap items-center gap-2 text-xs text-set-dim sm:col-span-3">
        <strong className="text-sm text-set-text">{a.client_name}</strong>
        <span>{a.sponsor} · {a.grants} {Number(a.grants)===1?'grant':'grants'}</span>
        <button type="button" title="Copy installation ID" className="inline-flex items-center gap-1 font-mono hover:underline"
          onClick={async()=>{try{await navigator.clipboard.writeText(a.id);setMessage('Copied the installation ID.');}catch{setMessage(a.id);}}}>
          {a.id.slice(0,8)} <Copy size={12}/>
        </button>
        <span>Added {new Date(a.installed_at).toLocaleString()}</span>
        {revoke && <button className="ml-auto text-red-400 hover:underline" type="button" disabled={busy} onClick={()=>disconnect(a)}>Revoke installation</button>}
      </div>
      <p className="text-xs text-set-dim sm:col-span-3">
        Change replay · {a.synced_at?'Last successful sync '+new Date(a.synced_at).toLocaleString():'No sync confirmed'}
        {' · '}{a.conflicts??0} {a.conflicts===1?'conflict':'conflicts'}
      </p>
      {edit ? <>
      <label className="text-sm">Display name<input className="set-input mt-1 w-full" name="label" maxLength={80}
        defaultValue={a.label ?? ''} placeholder={a.client_name} disabled={busy} /></label>
      <label className="text-sm">Access<select name="policy" defaultValue={a.policy} className="set-input mt-1 w-full" disabled={busy}>
        <option value="granted">As authorized</option><option value="pages">Read + page edits and merge proposals</option><option value="observe">Read only</option><option value="paused">Paused</option>
      </select></label>
      <button className="set-btn" disabled={busy}>Save</button>
      <details className="sm:col-span-3 text-sm"><summary className="cursor-pointer">Tool permissions and approvals</summary>
        <label className="mt-3 block"><input type="checkbox" name="restrict" defaultChecked={a.allowed_tools!=null}/> Allow only these tools</label>
        <textarea className="set-input my-2 w-full font-mono text-xs" aria-label="Allowed tool names" name="allowed" rows={3} defaultValue={a.allowed_tools?.join(', ')} placeholder="read_document, update_document, request_approval"/>
        <p className="text-xs text-set-dim">Use comma-separated names from the catalog. An empty list with the box checked blocks every tool.</p>
        <p className="mt-3 font-medium">Require my approval for these operations</p>
        <p className="text-xs text-set-dim">Approval applies to the selected tool names. Use the allowlist to exclude other ways of editing the same content.</p>
        <div className="mt-2 grid gap-2 sm:grid-cols-2">{reviewable.map(n=><label key={n}><input type="checkbox" name="review" value={n} defaultChecked={a.review_tools?.includes(n)}/> {n.replaceAll('_',' ')}</label>)}</div>
      </details>
      </> : <p>{a.label || a.client_name} · {a.policy}</p>}
    </form>)}
    {past.length>0 && <details className="border-t border-set-border py-2 text-sm">
      <summary className="cursor-pointer">Revoked installations ({past.length})</summary>
      {past.map(a=><p className="my-2 text-set-dim" key={a.id}>{a.label || a.client_name} · {a.sponsor} · {a.id.slice(0,8)} · {new Date(a.revoked_at!).toLocaleString()}</p>)}
    </details>}
    <p role="status" className="text-sm">{message}</p>
  </section>;
}
