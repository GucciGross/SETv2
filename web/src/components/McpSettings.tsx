import { AgentOperations, SlackSetup } from './AgentOperations';
import { useState } from 'react';
import { confirmDialog } from './Confirm';
import { useParams, useSearchParams, Link } from 'react-router-dom';
import { api } from '../lib/api';
import { Activity, ScrollText, KeyRound, Ban } from 'lucide-react';
import { BarChart, Bar, XAxis, YAxis, Tooltip } from './DitherChart';
import { useApp, type Space } from '../stores/app';
import { accessLabel } from '../lib/connectionSetup';
import { canUseMcp, connectionNavigation } from '../lib/workspaceNavigation';
import { useApiResource } from '../lib/useApiResource';
import MemoryLinks from './MemoryLinks';
import AgentMemorySetup from './AgentMemorySetup';
import AgentControls from './connections/AgentControls';
import AgentWizard from './connections/AgentWizard';
import ContentSetup from './connections/ContentSetup';
import MyAccess, { useConnections } from './connections/MyAccess';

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
  const { links, current: [view] } = connectionNavigation(space, search.get('connect'));
  const mine = useConnections(view === 'access' || view === 'agents' ? spaceId : null);
  const mcp = canUseMcp(space);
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
        <AgentWizard canEdit={canEdit} spaceId={spaceId} workspace={space.name} list={mine}/>}
      {mcp && mine.data?.mcpEnabled !== false && <AgentMemorySetup showSources/>}
      <div className="mt-3 flex flex-wrap gap-x-5 text-sm text-set-accent">
        <Link to={`/app/space/${spaceId}/docs?section=mcp`} className="inline-flex min-h-11 items-center underline underline-offset-4">Agent setup and tasks</Link>
        <a href="/api/mcp/docs.json" target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center underline underline-offset-4">MCP tool catalog</a>
        <Link className="inline-flex min-h-11 items-center underline underline-offset-4" to="?tab=providers">Connect an AI provider</Link>
      </div>
    </>}
    {view === 'api' && <ContentSetup key={spaceId} spaceId={spaceId} workspace={space.name} allowed={content} canEdit={canEdit}/>}
    {view === 'access' && <MyAccess list={mine} spaceId={spaceId} workspace={space.name}/>}
    {view === 'manage' && <Manage space={space}/>}
    {view === 'sources' && <div className="min-w-0 space-y-5">
      {canEdit && <section className="text-sm">
        <h3 className="font-semibold">PLAUD and voice memos</h3>
        <p className="mt-1 text-set-dim">Record a clip or import audio and transcripts in a notebook.</p>
        <div className="flex flex-wrap gap-x-5">
          <Link className="inline-flex min-h-11 items-center text-set-accent underline underline-offset-4"
            to={`/app/space/${spaceId}/notebooks`}>Open notebooks</Link>
          {content && <Link className="inline-flex min-h-11 items-center text-set-accent underline underline-offset-4"
            to="?tab=mcp&connect=api&import=plaud">Use the PLAUD CLI</Link>}
        </div>
      </section>}
      <MemoryLinks inline key={spaceId} spaceId={spaceId} canEdit={canEdit || !!grants?.includes('memoryLinks')} />
      {canEdit && <section className="border-t border-set-border pt-3 text-sm">
        <h3 className="font-semibold">Google Docs, Sheets and Slides</h3>
        <p className="mt-1 text-set-dim">For a one-time import, choose a file under Sources in a private draft. Requires Google Workspace setup.</p>
        <Link className="inline-flex min-h-11 items-center text-set-accent underline underline-offset-4"
          to={`/app/space/${spaceId}/pages?draft=new`}>Open a private draft</Link>
      </section>}
    </div>}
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
          revoke={owner || !!grants?.includes('mcpRevoke')} refresh={load} />}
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

      <div className="mb-3 flex flex-wrap gap-1" role="group" aria-label="Connection activity">
        {([['analytics', 'Analytics', <Activity key="a" size={13} />], ['logs', 'Logs', <ScrollText key="b" size={13} />], ['tokens', 'Access', <KeyRound key="c" size={13} />]] as const).map(([id, label, icon]) => (
          <button key={id} aria-pressed={tab === id} className={`flex min-h-11 items-center gap-1.5 px-2 py-1.5 rounded-lg text-sm ${tab === id ? 'bg-set-accent/10 text-set-accent' : 'text-set-dim hover:text-set-text'}`} onClick={() => setTab(id as any)}>
            {icon} {label}
          </button>
        ))}
      </div>

      {tab === 'analytics' && (
        <div className="set-card p-4">
          {(stats?.perTool ?? []).length === 0 && <p className="text-sm text-set-dim">No tool calls in the last 7 days. <Link className="inline-flex min-h-11 items-center text-set-accent underline" to="?tab=mcp">Connect an agent</Link></p>}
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
                  <span className="text-xs text-set-dim">{c.active_tokens} {Number(c.active_tokens) === 1 ? 'token' : 'tokens'} · last seen {c.last_seen_at ? new Date(c.last_seen_at).toLocaleDateString() : 'never'}</span>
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
          {tokens.length === 0 && <div className="p-4 text-sm text-set-dim">No active OAuth tokens.</div>}
          {tokens.map((t) => (
            <div key={t.id} className="px-3 py-2.5 flex items-center gap-2 text-sm">
              <div className="flex-1 min-w-0">
                <div className="text-set-text truncate">{t.client_name ?? t.client_id.slice(0, 12)} · {t.agent_id?.slice(0,8)}</div>
                <div className="text-[11px] text-set-dim">
                  {accessLabel(t.scope)}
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
