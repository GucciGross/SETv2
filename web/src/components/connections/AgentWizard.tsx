import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { CheckCircle2, Plus, RefreshCw } from 'lucide-react';
import { accessLabel, permissionPrompt, taskRequest } from '../../lib/connectionSetup';
import { useApp } from '../../stores/app';
import { assignmentConnection, assignmentTask, pickupReview, type SetTask } from '../../lib/workspaceLink';
import AgentSetup from './AgentSetup';
import AgentPortrait from './AgentPortrait';
import { agentLabel } from './AgentMark';
import AutomaticPickup from './AutomaticPickup';
import BackgroundSetup from './BackgroundSetup';
import type { Background, Connection, Pickup, useConnections } from './MyAccess';
import Snippet from './Snippet';
import AskAgent from '../AskAgent';
import AssignedWork, { SourceTaskLink } from './AssignedWork';
import { AgentDesk } from '../scenery/AgentDesk';

type Props = { startAssignment?: boolean; canEdit: boolean; spaceId: string; workspace: string; list: ReturnType<typeof useConnections> };
const secondary = 'inline-flex min-h-11 items-center gap-1.5 font-medium text-set-accent hover:underline';
const format = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

// A guide opens only the kind of connection the member chose. The usual
// assignment and settings screens still list every eligible installation.
export default function AgentWizard(props: Props) {
  const [params] = useSearchParams();
  const setup = params.get('setup');
  const connection = props.startAssignment ? assignmentConnection(params) : null;
  const target = connection !== null ? 'connection' : props.startAssignment && setup === 'set' ? 'set'
    : !props.startAssignment && !params.has('assigned') && setup === 'app' ? 'app' : undefined;
  const review = connection ? assignmentTask(params) : undefined;
  const key = (connection ?? target ?? 'all') + (review ?? (pickupReview(params) ? 'pickup' : ''));
  return <Wizard key={key} {...props} target={target} connection={connection} review={review}/>;
}

function Wizard({ canEdit, spaceId, workspace, list, startAssignment = false, target, connection, review }: Props & {
  target?: 'set' | 'app' | 'connection'; connection: string | null; review?: SetTask;
}) {
  const { data, error, loading, reload } = list;
  const paths = useApp(s => s.surfaces.paths);
  const [params] = useSearchParams();
  const { state } = useLocation();
  const returning = useRef(startAssignment && state?.reviewPickup === true);
  const assigned = startAssignment ? null : params.get('assigned');
  const searchAgent = startAssignment && state?.refine?.spaceId === spaceId && typeof state.refine.agentId === 'string'
    ? state.refine.agentId : '';
  const [selected, select] = useState(assigned ?? searchAgent);
  const [adding, setAdding] = useState<{ ids: string[]; replies?: boolean }>();
  const [watchUntil, watch] = useState(0);
  const [expired, setExpired] = useState(false);
  const unavailable = !!error || (!loading && !data?.connections);
  const installations = data?.connections?.filter(c => c.mcpScope || c.native) ?? [];
  const linked = target === 'connection';
  const agents = linked ? installations.filter(c => c.id === connection && c.canAssign)
    : target ? installations.filter(c => !!c.native === (target === 'set')) : installations;
  const [external, useExternal] = useState(target === 'app');
  const background = canEdit ? data?.background : null;
  // Never infer identity from an app name. After “Connect another”, only a
  // single new installation can become the selection without user input.
  const choices = adding ? agents.filter(a => !adding.ids.includes(a.id)) : agents;
  const receivers = choices.filter(a => a.canAssign);
  const onlySet = startAssignment && receivers.length === 1 && receivers[0].pickup?.mode === 'set';
  const id = !adding && selected ? selected : choices.length === 1 ? choices[0].id : onlySet ? receivers[0].id : '';
  const agent = choices.find(a => a.id === id);
  const setup = !!data?.connections && !choices.length;
  const offerSet = setup && !unavailable && !external && background && !agents.some(a => a.native);
  const noSet = target === 'set' && setup && !background;
  const waiting = watchUntil > 0 && !expired;

  // Coming back from workspace AI setup must not send someone who already
  // has a read-only installation back to its desktop connection instructions.
  useEffect(() => {
    if (target || !returning.current || !data?.connections) return;
    returning.current = false;
    const existing = data.connections.filter(c => c.mcpScope || c.native);
    if (existing.length && data.background && !existing.some(a => a.native)) {
      setAdding({ ids: existing.map(a => a.id) });
    }
  }, [data, target]);

  function follow() {
    setExpired(false);
    watch(Date.now() + 120_000);
    reload();
  }
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setTimeout(() => setExpired(true), Math.max(0, watchUntil - Date.now()));
    return () => window.clearTimeout(timer);
  }, [waiting, watchUntil]);

  // Passive observation only. The connecting app must run the actual check
  // and task. useConnections also refreshes when this tab regains focus.
  useEffect(() => {
    if (agent?.pickup?.mode === 'set' || (!waiting && !agent?.pickup) || unavailable || loading || document.hidden || agent?.policy === 'paused') return;
    const timer = window.setTimeout(reload, waiting && !agent?.pickup?.listening ? 4000 : 15000);
    return () => window.clearTimeout(timer);
  }, [waiting, unavailable, loading, reload, data, agent?.policy, agent?.pickup]);

  function reset(id: string, start?: typeof adding) {
    select(id);
    useExternal(target === 'app');
    setAdding(start);
    watch(0);
    setExpired(false);
  }

  const single = agent && choices.length === 1;
  const refresh = <button type="button" disabled={loading} className={secondary} onClick={reload}>
    <RefreshCw size={15} aria-hidden/>Refresh connections
  </button>;

  // Never silently substitute a different installation, even if it has the
  // same name or is the only one left after sign-in or an access change.
  const otherAgents = <Link className={secondary} to={'/app/space/' + spaceId + '/inbox?view=agents&new=1'}>
    Choose another agent
  </Link>;
  if (linked && (!agent || unavailable)) return <div className="text-sm">
    {loading ? <p role="status">Checking connection…</p> : <>
      <p role="alert">{unavailable ? 'Couldn’t check this connection.' : 'This connection can’t receive assignments.'}</p>
      <div className="flex flex-wrap gap-x-5">{refresh}{otherAgents}</div>
    </>}
  </div>;

  // A setup link is a review, never an assignment. The member may already
  // have enabled pickup on another device. Then show the live task choices.
  if (linked && agent && pickupReview(params) && (!agent.canPickUp || agent.pickup?.mode !== 'set')) {
    const route = '/app/space/' + spaceId + '/inbox?view=agents&new=1&connection=' + agent.id;
    return <section className="set-card min-w-0 p-4 text-sm leading-relaxed sm:p-6 [overflow-wrap:anywhere]" aria-label="Review agent">
      <AgentDesk look={agent.portrait?.look} signal={agent.pickup?.listening ? 'listening' : 'idle'}>
        <h3 className="set-display text-xl sm:text-2xl">{agentLabel(agent.name, agent.portrait?.look)}</h3>
        <p className="text-set-dim">{workspace} · {accessLabel(agent.mcpScope)}
          {agent.mcpScope?.includes('mcp:drafts') && ' · Includes private drafts and study notes'}</p>
      </AgentDesk>
      <p className="mt-3 text-set-dim">Installation <code className="select-text text-xs">{agent.id}</code></p>
      {background && agent.canPickUp && !agent.native
        ? <fieldset disabled={loading} className="min-w-0"><AutomaticPickup key={agent.id} agent={agent} spaceId={spaceId}
          background={background} reviewOnly saved={reload}/></fieldset>
        : <p role="alert" className="mt-3">Background replies aren’t available for this connection. Check access with a workspace owner.</p>}
      <div className="mt-3 flex flex-wrap items-center gap-x-5">
        <Link className={secondary} to={route}>Back to assignments</Link>{refresh}
      </div>
      {otherAgents}
    </section>;
  }

  return <>
    {offerSet && background && <BackgroundSetup key={background.provider?.id} spaceId={spaceId} background={background} onExternal={target ? undefined : () => useExternal(true)}
      connected={id => { reset(id); reload(); }}/>}
    {!target && setup && external && background && !agents.some(a => a.native) && <button type="button" className={secondary}
      onClick={() => useExternal(false)}>Back to SET agent</button>}
    {setup && !noSet && !offerSet && <AgentSetup workspace={workspace} spaceId={spaceId} paths={paths} onCopy={follow}
      canEdit={canEdit} replies={adding?.replies} waiting={waiting} startAssignment={startAssignment}/>}
    <section aria-label="Agent check" className={(setup ? 'mt-2' : 'set-card p-4 sm:p-6') +
      ' min-w-0 text-sm leading-relaxed [overflow-wrap:anywhere]'}>
      {(!single || unavailable) && <div className="flex flex-wrap items-center justify-between gap-x-3">
        {unavailable ? <p role="alert" className="text-set-err">Couldn’t confirm your connections.</p>
          : !data ? <p role="status">Checking connections…</p>
          : noSet ? <p role="status">The SET agent is unavailable in this workspace.</p>
          : offerSet ? null : setup ? <p role="status" className="text-set-dim">{waiting ? 'Waiting for sign-in…'
            : expired ? 'Still waiting? Check your account and workspace, then refresh.'
            : adding ? 'Waiting for another agent.' : 'No agent signed in here yet.'}</p>
          : <h3 className="min-w-0 text-xl font-semibold">{choices.length > 1 ? 'Connected agents' : agent?.name ?? 'Choose an agent'}</h3>}
        {refresh}
      </div>}
      {!setup && data && <div hidden={unavailable} className={single ? 'set-agent-check' : undefined}>
        {(choices.length > 1 || (id && !agent)) && <select aria-label="Check installation"
          className="set-input my-2 min-h-11 w-full text-base" value={agent?.id ?? ''}
          onChange={e => reset(e.target.value)}>
          <option disabled value="">Choose an installation</option>
          {choices.map(a => <option key={a.id} value={a.id}>{a.name} · {a.id.slice(0, 8)}{a.portrait?.look && ' · ' + a.portrait.look.name}{a.policy === 'paused' && ' · Paused'}</option>)}
        </select>}
        {!agent && <p role="status" className="text-set-dim">{id ? 'This agent is no longer connected. Choose another installation.'
          : 'Choose an installation to see its permission check.'}</p>}
        {agent && <Connected key={agent.id} agent={agent} spaceId={spaceId} background={background} paths={paths} follow={follow}
          saved={pickup => {
            list.update(snapshot => ({ ...snapshot, connections: snapshot.connections.map(c => c.id === agent.id ? { ...c, pickup } : c) }));
            if (pickup && !pickup.mode) follow();
            else { watch(0); reload(); }
          }}
          portrait={<AgentPortrait agent={agent} spaceId={spaceId} list={list}/>}
          refresh={single ? refresh : undefined} showWork={agent.id === assigned} startAssignment={startAssignment} linked={linked} review={review}/>}
      </div>}
      {!linked && target !== 'set' && data && !unavailable && (adding || agents.length > 0) && <div className="mt-2 flex flex-wrap items-center gap-x-6 border-t border-set-border pt-2">
        {!target && canEdit && !adding && agent && !agents.some(a => a.native) && agent.policy !== 'paused' && accessLabel(agent.mcpScope) === 'Read only' &&
          !agents.some(a => a.canAssign) && <button type="button" className={secondary}
            onClick={() => reset('', { ids: agents.map(a => a.id), replies: true })}>Set up replies</button>}
        {adding ? <button className={secondary} type="button" onClick={() => reset(agent?.id ?? '')}>Back to my agents</button>
          : <button type="button" className={secondary} onClick={() => reset('', { ids: agents.map(a => a.id) })}>
            <Plus size={16} aria-hidden/>Connect another agent
          </button>}
        <Link className={secondary} to={'/app/space/' + spaceId + '/settings?tab=mcp&connect=access'}>My access</Link>
      </div>}
    </section>
    {linked ? otherAgents : target && <Link className={secondary} to={'/app/space/' + spaceId + (target === 'set'
      ? '/inbox?view=agents&new=1' : '/settings?tab=mcp')}>All agents</Link>}
  </>;
}

function Connected({ agent, spaceId, paths, follow, showWork, refresh, portrait, startAssignment, saved, background, linked, review }: {
  background?: Background | null;
  saved: (pickup: Pickup | null) => void;
  showWork: boolean; refresh?: ReactNode; portrait: ReactNode; startAssignment: boolean; linked: boolean; review?: SetTask;
  agent: Connection; spaceId: string; paths: boolean; follow: () => void;
}) {
  const [chosen, choose] = useState('');
  const [assigning, assign] = useState(!!agent.pickup || (showWork && !!agent.hasAssignments));
  const [previous, recheck] = useState<string>();
  const [awaiting, setAwaiting] = useState<{ tool: string; at?: string }>();
  const tasks = (agent.tasks ?? []).filter(task => paths || task.tool !== 'get_next_learning_step');
  const task = chosen ? tasks.find(item => item.name === chosen) : tasks[0];
  const last = agent.lastTask;
  // Call history records the tool, never its arguments. Both inbox views
  // produce the same receipt, so don't claim which one the agent requested.
  const lastTitle = task && task.tool === last?.tool
    ? (task.tool === 'get_agent_inbox' ? 'Agent inbox' : task.title) : undefined;
  const seen = !!last && awaiting?.tool === last.tool && awaiting.at !== last.at;
  const check = agent.permissionCheck;
  const paused = agent.policy === 'paused';
  const canCheck = agent.canCheck !== false;
  const hosted = agent.pickup?.mode === 'set' && !!agent.canPickUp;
  const listening = !!agent.canPickUp && (agent.pickup?.listening || hosted);
  const waiting = canCheck && (!check || check.at === previous);
  const verified = !paused && canCheck && !waiting && check?.ok;
  const showTask = !paused && (hosted || verified || !canCheck);
  const hasWork = !!(agent.canAssign || agent.hasAssignments);
  const workOpen = startAssignment ? !!agent.canAssign && showTask : hasWork && assigning;
  const hasQuickTasks = !!(showTask && !agent.native && tasks.length);
  const checking = useRef<HTMLDivElement>(null);
  const testPrompt = <>
    <Snippet label="Copy test prompt" value={permissionPrompt} onCopy={follow}/>
    <p className="text-set-dim">Match the installation ID in your agent to <code className="select-text text-xs">{agent.id}</code>.</p>
  </>;

  const { state } = useLocation();
  const [open, expand] = useState(!!(state?.reviewPickup && showWork) || !!agent.pickup?.review ||
    (agent.pickup ? !hosted && !agent.pickup.listening : !!background && !verified));
  function customize() {
    expand(true);
    document.getElementById('pickup-' + agent.id)?.focus();
  }
  const control = <AutomaticPickup agent={agent} spaceId={spaceId} background={background}
    open={open} expand={expand} saved={pickup => {
    if (pickup) assign(true);
    saved(pickup);
  }}/>;

  if (agent.native) return <>
    <AgentDesk look={agent.portrait?.look} signal={paused ? 'paused' : listening ? 'listening' : 'idle'}>
      <h3 className="set-display text-xl sm:text-2xl">{agentLabel(agent.name, agent.portrait?.look)}</h3>
      <p className="mt-1">Read and reply{agent.pickup?.provider && ' · ' + agent.pickup.provider}
        {linked && <code className="ml-2 select-text text-xs" title={agent.id}>{agent.id.slice(0, 8)}</code>}</p>
      <div className="flex flex-wrap gap-x-4">{refresh}{portrait}</div>
    </AgentDesk>
    {paused ? <p role="status">Paused. Ask a workspace owner to resume this agent.</p> : control}
    {!paused && !agent.canPickUp && !agent.pickup && <p role="status">Check agent access with a workspace owner.</p>}
    {hasWork && <AssignedWork spaceId={spaceId} agent={agent} background={background} review={review} customize={open ? undefined : customize} open startAssignment={startAssignment}/>}
  </>;

  return <>
    <AgentDesk look={agent.portrait?.look} signal={paused ? 'paused' : listening ? 'listening' : verified ? 'verified' : waiting ? 'waiting' : 'issue'}>
      <h3 className="set-display text-xl sm:text-2xl">{agentLabel(agent.name, agent.portrait?.look)}</h3>
      <p className="mt-1 text-set-dim">{accessLabel(agent.mcpScope)}
        {agent.mcpScope?.includes('mcp:drafts') && ' · Includes private drafts and study notes'}
        {linked && <span className="whitespace-nowrap"> · <span className="sr-only">Installation ID </span>
          <code title={agent.id} className="select-text text-xs">{agent.id.slice(0, 8)}</code></span>}</p>
      <div className="flex flex-wrap gap-x-4">{refresh}{portrait}</div>
    </AgentDesk>
    <div hidden={hosted} ref={checking} tabIndex={-1} className="mt-3 focus:outline-none">
      <div role="status">
        {paused ? 'Paused. Ask a workspace owner to resume this agent.'
          : !canCheck ? 'Permission checks are off for this agent. Ask an owner about access.'
          : verified ? <span className="inline-flex flex-wrap items-center gap-1.5 text-set-ok">
            <CheckCircle2 size={16} aria-hidden/>Permission check passed · {format(check.at)}
          </span> : !waiting && check ? 'Permission check failed. Check the workspace in your app and try again.'
          : agent.pickup ? 'The listener will check access when it starts.'
          : previous ? 'Waiting for a new check from this agent…'
          : agent.canPickUp ? 'Signed in. Set up pickup or check access manually.' : 'Signed in. Check access in your agent.'}
      </div>
      {!paused && canCheck && !verified && !agent.canPickUp && testPrompt}
    </div>
    {control}
    {!hosted && !verified && agent.canPickUp && <details open={!!previous || !!check}>
      <summary className="min-h-11 cursor-pointer py-3 font-medium text-set-accent">Check access manually</summary>
      {testPrompt}
    </details>}
    {!startAssignment && hasWork && (showTask || agent.hasAssignments) && <div role="group" aria-label="Agent actions"
      className="mt-4 inline-flex max-w-full flex-wrap gap-1 rounded-xl bg-set-bg p-1">
      {(hasQuickTasks ? [false, true] : [true]).map(work => <button key={String(work)} type="button" aria-pressed={workOpen === work}
        className="min-h-11 rounded-lg px-3 font-semibold text-set-dim aria-pressed:bg-set-panel aria-pressed:text-set-text"
        onClick={() => assign(work && (hasQuickTasks || !workOpen))}>
        {work ? agent.hasAssignments ? 'Assigned work' : 'Assign work' : 'Quick task'}
      </button>)}
    </div>}
    {!review && showTask && !workOpen && <SourceTaskLink spaceId={spaceId} agent={agent} className="mt-2 sm:ml-4"/>}
    {startAssignment && !agent.canAssign && !paused && <p className="mt-3 font-medium">
      {accessLabel(agent.mcpScope) === 'Read only' ? 'Assignments need reply access. Choose an agent with Read and reply or set up replies.'
        : 'This installation can’t receive assignments. Check its access or choose another agent.'}
    </p>}
    {hasWork && <AssignedWork spaceId={spaceId} agent={agent} background={background} review={review} customize={open ? undefined : customize} open={workOpen} startAssignment={startAssignment}/>}
    {!startAssignment && !workOpen && showTask && tasks.length > 0 && <div className="mt-4">
      <label className="block font-semibold">Agent task
        <select className="set-input mt-1 block min-h-11 w-full text-base font-normal" value={task?.name ?? ''}
          onChange={e => { choose(e.target.value); setAwaiting(undefined); }}>
          {!task && <option value="" disabled>Choose an available task</option>}
          {tasks.map(t => <option value={t.name} key={t.name}>{t.title}</option>)}
        </select>
      </label>
      {task && <>
        <p className="mt-2 text-set-dim">{task.description}</p>
        <Snippet key={seen ? last?.at : task.name} preview value={taskRequest(agent.id, task, canCheck)} label="Copy task request" onCopy={() => {
          setAwaiting({ tool: task.tool, at: last?.at });
          follow();
        }}/>
      </>}
      <div role="status" className="mt-1 text-set-dim">
        {awaiting && !seen ? 'Waiting for a matching tool call…'
          : last && lastTitle && <p>Last call · {lastTitle} · {format(last.at)} · <strong className={last.ok ? 'text-set-ok' : 'text-set-err'}>
            {last.ok ? 'Succeeded' : 'Failed'}</strong>. {last.ok ? 'See the result in your agent.' : 'Review the error in your agent before retrying.'}</p>}
      </div>
    </div>}
    {!startAssignment && !workOpen && showTask && !tasks.length && agent.tasks && <p className="mt-3 text-set-dim">No quick tasks match this agent’s access.</p>}
    <div className="flex flex-wrap items-center gap-x-5">
      <details className="min-w-0">
        <summary className="cursor-pointer py-3 text-set-dim">Installation ID</summary>
        <code className="block select-text pb-3 text-xs">{agent.id}</code>
      </details>
      {verified && !listening && <button type="button" className={secondary} onClick={() => {
        recheck(check.at); setAwaiting(undefined); assign(false); checking.current?.focus();
      }}>Check again</button>}
      {!startAssignment && !workOpen && verified && paths && agent.canSuggest && (!tasks.length || task?.tool === 'get_next_learning_step') && <AskAgent spaceId={spaceId}/>}
    </div>
  </>;
}
