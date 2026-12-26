import { PinChoice } from './WatchPin';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import { ArrowRight, ChevronDown, Radar, RefreshCw, Search } from 'lucide-react';
import { ApiError } from '../../lib/api';
import { useApiResource } from '../../lib/useApiResource';
import { reuseSources } from '../../lib/readingList';
import type { SetTask } from '../../lib/workspaceLink';
import { canFind } from '../../lib/sourceQuestion';
import { brief, ideas, lesson } from '../../lib/agentShortcuts';
import { uuid } from '../../lib/utils';
import WatchGauge from './WatchGauge';
import { action, agentWatches, sendAssignment, tomorrow, useAssignments, type SearchIn, type Work } from './useAssignments';
import { useApp } from '../../stores/app';
import CancelAssignment from './CancelAssignment';
import type { Background, Connection } from './MyAccess';
import { ProviderLink } from './BackgroundSetup';
import { PickupChoice } from './AutomaticPickup';
import { DraftChoice } from './DraftChoice';
import TaskFrequency, { useTaskFrequency } from './TaskFrequency';
import WorkState from './WorkState';
import TaskBriefMark from './TaskBriefMark';
import GuideMark from '../onboarding/GuideMark';
import AssignmentDetails from './AssignmentDetails';
import SelectedSources from './SelectedSources';

export function SourceTaskLink({ spaceId, agent, className = '' }: { spaceId: string; agent: Connection; className?: string }) {
  if (!agent.canAssign || !agent.questionKinds?.length) return null;
  return <Link to={'/app/space/' + spaceId + '/workflows?view=agent'}
    state={{ questionAgent: agent.id, questionKinds: agent.questionKinds }}
    className={action + ' ' + className}>
    Ask about sources <ArrowRight size={16} aria-hidden/>
  </Link>;
}

function currentWatch(agent: Connection, tool: string) {
  if (tool === 'prepare_my_tasks') return agent.briefWatch;
  if (tool === 'list_my_tasks') return agent.priorityWatch;
  if (tool === 'get_next_learning_step') return agent.lessonWatch;
}

export default function AssignedWork({ spaceId, agent, open, startAssignment, background, customize, review }: {
  background?: Background | null; customize?: () => void; review?: SetTask;
  spaceId: string; agent: Connection; open: boolean; startAssignment?: boolean;
}) {
  const userId = useApp(s => s.user?.id);
  const [composing, compose] = useState(!!startAssignment || !agent.hasAssignments);
  const input = useRef<HTMLTextAreaElement>(null);
  const pin = useRef<HTMLInputElement>(null);
  const [offset, page] = useState(0);
  const [expanded, expand] = useState('');
  const [customText, edit] = useState<string>();
  const [manual, setManual] = useState(false);
  const pickup = agent.canPickUp ? agent.pickup : null;
  const hosted = pickup?.mode === 'set' && (!manual || agent.native);
  const { state } = useLocation();
  const refine = !review && startAssignment && state?.refine?.spaceId === spaceId && state.refine.agentId === agent.id &&
    typeof state.refine.requestId === 'string' ? state.refine.requestId : undefined;
  const repeatOf = state?.refine?.repeat === true ? refine : undefined;
  const access = hosted && (!review || review === 'find_passages') && agent.searchIn || undefined;
  const original = useApiResource<{ items: Work[] }>(open && (access || repeatOf) && refine
    ? '/spaces/' + spaceId + '/mcp/mine/' + agent.id + '/handoffs?requestId=' + encodeURIComponent(refine) : null);
  const prior = original.data?.items.find(item => item.requestId === refine && item.agentId === agent.id &&
    (repeatOf ? item.canRepeat : item.searchIn));
  const instructions = customText ?? (repeatOf ? prior?.instructions : undefined) ?? '';
  const [terms, changeTerms] = useState<string>();
  const keywords = terms ?? prior?.instructions ?? '';
  const scope = prior?.searchIn ?? access;
  const refs = prior?.links && reuseSources(agent.id, prior.links)?.questionSources;
  const current = !refine || (prior && !original.error && (!prior.links || !!refs) &&
    (repeatOf || access === 'workspace' || access === scope));
  const canSearch = !!current && canFind(keywords);
  const shortcuts = ideas.filter(idea => idea.tool === 'get_agent_permissions' ? agent.canCheck === true :
    agent.tasks?.some(task => task.tool === idea.tool));
  const paths = useApp(s => s.surfaces.paths);
  const actions = [...shortcuts].reverse();
  if (hosted && paths && agent.canSuggest) actions.splice(2, 0, lesson);
  if (hosted && agent.canBrief) actions.unshift(brief);
  const offered = review ? actions.filter(a => a.tool === review) : actions;
  const watchable = refine ? [] : offered.filter(a => a.tool === 'list_my_tasks' || a === lesson || a === brief);
  const allowWatch = !!(open && hosted && agent.canAssign && composing && !repeatOf && !instructions && (access || watchable.length));
  const { watching, change: follow } = useTaskFrequency(allowWatch ? pickup?.id : undefined);
  const choices = watching ? watchable : offered;
  const reviewedWatch = review && watchable.length > 0 && currentWatch(agent, review);
  const [quick, setQuick] = useState('');
  const [due, schedule] = useState(tomorrow);
  const [busy, lock] = useState(false);
  const [message, report] = useState('');
  const [error, warn] = useState('');
  const issue = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (error && open) issue.current?.scrollIntoView({ block: 'nearest' });
  }, [error, open]);
  const retry = useRef<{ key: string; requestId: string; pickupId?: string } | undefined>(undefined);
  // The Inbox composer never opens the installation's full history. After
  // an uncertain send, look up only the original request, even on refresh.
  const [sent, setSent] = useState('');
  const [uncertain, setUncertain] = useState('');
  const query = startAssignment ? (uncertain ? 'requestId=' + uncertain : null) : 'offset=' + offset;
  const { data, loading, offline, refresh } = useAssignments(spaceId, agent.id, open ? query : null, busy);
  const inbox = '/app/space/' + spaceId + '/inbox?view=agents&requestId=';
  const resetDraft = () => {
    setQuick('');
    retry.current = undefined;
    setUncertain('');
    warn('');
    report('');
  };

  function received(id: string) {
    if (startAssignment && retry.current) {
      setSent(retry.current.requestId);
      return;
    }
    retry.current = undefined;
    compose(false);
    setQuick('');
    setManual(false);
    follow(false);
    edit('');
    changeTerms('');
    expand(id);
    page(0);
    warn('');
    report('Assignment saved in SET.');
  }
  // A request can commit before the response is lost. Reconcile by request ID
  // on refresh and reuse that ID on an unchanged resubmission.
  useEffect(() => {
    if (busy || offline || !retry.current) return;
    const match = data?.items.find(item => item.requestId === retry.current?.requestId);
    if (match) received(match.id);
  }, [busy, data, offline]);

  async function assign(event?: FormEvent<HTMLFormElement>, shortcut?: string, searchIn?: SearchIn) {
    event?.preventDefault();
    if (review && (!hosted || !(searchIn ? review === 'find_passages' : offered.some(a => a.text === shortcut)))) return;
    if (searchIn && (searchIn !== scope || !canSearch)) return;
    if (watching && !searchIn && !watchable.some(a => a.text === shortcut)) return;
    if (repeatOf && (!current || !prior || searchIn || shortcut || (hosted && !pickup.provider))) return;
    const text = searchIn ? keywords.trim() : shortcut ?? instructions.trim();
    if (!userId || useApp.getState().currentSpaceId !== spaceId || !agent.canAssign || busy || !text) return;
    if (agent.native && !hosted) return;
    const dueAt = new Date(due);
    if (!Number.isFinite(+dueAt) || +dueAt <= Date.now()) {
      warn('Choose a future due date.');
      return;
    }
    setQuick(searchIn ? 'find_passages' : shortcut ?? '');
    const privateDraft = !!(!watching && hosted && event && new FormData(event.currentTarget).has('privateDraft'));
    const questionSources = searchIn || repeatOf ? refs : undefined;
    const pinHome = watching && pin.current?.checked;
    const key = JSON.stringify([text, due, searchIn, repeatOf, questionSources, privateDraft, watching, pinHome]);
    if (retry.current?.key !== key)
      retry.current = { key, requestId: uuid(), pickupId: manual && !agent.native ? undefined : pickup?.id };
    const { requestId, pickupId } = retry.current;
    lock(true);
    warn('');
    report('');
    try {
      const { result } = await sendAssignment(spaceId, userId, agent.id, {
        requestId, pickupId, searchIn, repeatOf, ...(privateDraft && { privateDraft: true }),
        ...(watching && { watch: true }), ...(pinHome && { pinHome: true }), questionSources,
        summary: searchIn ? 'Search for “' + text + '”' : repeatOf && prior && text === prior.instructions
          ? prior.summary : actions.find(idea => idea.text === text)?.label ?? text.replace(/\s+/g, ' ').slice(0, 120),
        instructions: text, dueAt: dueAt.toISOString(),
      });
      received(result.id);
      if (!startAssignment) refresh();
    } catch (e) {
      if (watching && e instanceof ApiError && [400, 403, 404, 409].includes(e.status)) {
        retry.current = undefined;
        warn(e.message);
      } else if (e instanceof ApiError && e.status === 403) warn('Access changed. Refresh connections before assigning work.');
      else if (e instanceof ApiError && e.status === 422) warn('Choose a built-in task or turn on workspace AI in Automatic pickup.');
      else if (repeatOf && e instanceof ApiError && [404, 409].includes(e.status)) {
        retry.current = undefined;
        original.reload();
        warn('The request, sources or pickup settings changed. Check the original assignment.');
      } else if (e instanceof ApiError && e.status === 409 && pickupId) {
        retry.current = undefined;
        warn('Pickup settings changed. Refresh connections before assigning again.');
      } else if (startAssignment) {
        setUncertain(requestId);
        warn('Couldn’t confirm delivery. Retry here to avoid a duplicate.');
      } else warn('Couldn’t confirm the assignment. Refresh the list or retry with the same details.');
    } finally { lock(false); }
  }

  if (sent) return <Navigate replace to={inbox + encodeURIComponent(sent)}/>;
  const allTasks = review && <Link className={action} to={'/app/space/' + spaceId + '/inbox?view=agents&new=1&connection=' + agent.id}>
    All tasks for this agent <ArrowRight size={15} aria-hidden/>
  </Link>;
  if (review && (!open || !hosted || (!offered.length && !access))) return <div className="mt-3">
    <p role="alert">This agent can’t run the linked task in SET.</p>
    {allTasks}
  </div>;
  if (!open) return null;
  const deadline = <label className="block min-w-0 max-w-full font-medium">Due (your time)
    <input type="datetime-local" className="set-input mt-1 block min-h-11 min-w-0 max-w-full text-base font-normal"
      required disabled={busy} value={due}
      onChange={e => { resetDraft(); schedule(e.target.value); }}/>
  </label>;
  if (repeatOf && !current) return original.loading
    ? <p role="status" className="py-3 text-set-dim">Checking the original assignment…</p>
    : <div role="alert" className="py-3">
      <p>{original.error ? 'Couldn’t check this assignment.' : 'The assignment or its sources changed.'}</p>
      <div className="flex flex-wrap gap-x-4">
        <button type="button" className={action} onClick={original.reload}>Retry</button>
        <Link className={action} to={inbox + encodeURIComponent(repeatOf)}>Original assignment</Link>
      </div>
    </div>;
  const custom = !review && !watching && (!hosted || !!pickup.provider || !!instructions || !!repeatOf);
  const showSearch = !repeatOf && agent.canAssign && composing && access && scope && !instructions;
  const ready = !busy && !(uncertain && loading) && !!userId && !!due;
  const linksOnly = watching && !showSearch && choices.length > 0 && choices.every(idea => currentWatch(agent, idea.tool));
  const inSearch = showSearch && quick === 'find_passages';
  const inTasks = watching && !inSearch && !!quick;
  const failure = error && <p ref={issue} role="alert" className="my-1 text-set-err [overflow-wrap:anywhere]">
    {error}{watching && <>{' '}
      <Link className={action} to={agentWatches(spaceId, agent.id)}>Open Watching</Link>
    </>}
  </p>;
  return <section aria-label="Assigned work" className="py-3">
    {agent.canAssign && !composing && <button type="button" className={action}
      onClick={() => { compose(true); report(''); warn(''); }}>New assignment</button>}
    {allowWatch && <div className="mb-3">
      {!watching && !!reviewedWatch && <Link to={inbox + encodeURIComponent(reviewedWatch)} className={action}>
        <Radar size={16} aria-hidden/>Already watching · Open latest reply <ArrowRight size={15} aria-hidden/>
      </Link>}
      <TaskFrequency watching={watching} disabled={busy} change={updates => { resetDraft(); follow(updates); }}/>
      {watching && !linksOnly && <PinChoice key={pickup?.id} inputRef={pin} disabled={busy} onChange={resetDraft}/>}
      {watching && agent.usage && !error && <Link to={agentWatches(spaceId, agent.id)} className={action}>
        <WatchGauge usage={agent.usage}/><ArrowRight size={14} aria-hidden/>
      </Link>}
    </div>}
    {showSearch && refs && <p className="mb-2 text-set-dim [overflow-wrap:anywhere]">
      {prior?.links?.map(s => !s.unavailable && s.title).filter(Boolean).join(' · ')}
    </p>}
    {showSearch && <form role="search" aria-label="Find passages in SET" className="set-passage-search mb-3 min-w-0"
      onSubmit={e => void assign(e, undefined, scope)}>
      <div className="set-passage-input">
        <label className="block font-medium">
          {refs ? 'Search selected sources' : scope === 'pages' ? 'Search pages' : scope === 'notebooks' ? 'Search notebooks' : 'Search pages and notebooks'}
          <span className="relative mt-1.5 block">
            <Search size={17} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-set-dim"/>
            <input type="search" className="set-input min-h-11 w-full text-base font-normal" style={{ paddingLeft: '2.4rem' }}
              placeholder="Enter keywords" autoComplete="off" required maxLength={120} minLength={2}
              autoFocus={!!refine} disabled={busy || !current} value={keywords} onChange={e => {
                resetDraft(); changeTerms(e.currentTarget.value);
              }}/>
          </span>
        </label>
        {canSearch && !watching && <DraftChoice key={pickup?.id} spaceId={spaceId} disabled={busy} onChange={resetDraft}/>}
      </div>
      <button className="set-btn-primary min-h-11 whitespace-nowrap" type="submit" disabled={!ready || !canSearch}>
        {quick === 'find_passages' && busy ? 'Sending…' : quick === 'find_passages' && retry.current
          ? watching ? 'Retry watch' : 'Retry search' : watching ? 'Watch search' : 'Find passages'}
      </button>
      {inSearch && failure}
      {!current && (original.loading ? <p role="status" className="text-set-dim">Checking the original search…</p>
        : <div role="alert" className="text-set-err">Check the original sources and search access.{' '}
          <button type="button" className={action} onClick={original.reload}>Retry</button>
        </div>)}
      {current && keywords && !canSearch && <p role="status" className="text-set-dim">Enter at least two characters, including a letter or number.</p>}
    </form>}
    {agent.canAssign && composing && (!agent.native || hosted) && <form onSubmit={e => void assign(e)}>
      {hosted && !instructions && !repeatOf && choices.length > 0 && <>
        <div role="group" aria-label={watching ? 'Watch a task' : 'Run a task'} className="set-pickup-tasks" data-count={choices.length}>
          {choices.map(idea => {
            const request = watching && currentWatch(agent, idea.tool);
            const style = idea === brief ? 'set-pickup-task set-brief-action' : 'set-pickup-task';
            if (request) return <Link key={idea.tool} className={style} to={inbox + encodeURIComponent(request)}>
              {idea === brief ? <TaskBriefMark/> : <GuideMark goal={idea === lesson ? 'study' : 'tasks'}/>}
              <span>{idea === brief ? 'Task brief' : idea === lesson ? 'Next lesson' : 'Task priorities'}
                <span className="block text-xs font-medium text-set-accent">Open latest reply</span>
              </span>
              <ArrowRight aria-hidden size={16}/>
            </Link>;
            return <button key={idea.tool} type="button" className={style}
              disabled={busy || !!(uncertain && loading) || !userId || !due}
              onClick={() => void assign(undefined, idea.text)}>
              {idea === brief ? <TaskBriefMark/> :
                <GuideMark goal={idea.tool === 'list_pages' ? 'read' : idea.tool === 'list_my_tasks' ? 'tasks' : idea === lesson ? 'study' : 'access'}/>}
              <span>{quick === idea.text && (busy ? 'Sending… ' : retry.current ? 'Retry · ' : '')}
                {watching ? idea === brief ? 'Watch task brief' : idea === lesson ? 'Watch next lesson' : 'Watch priorities'
                  : idea.tool === 'get_agent_permissions' ? 'Check access' : idea.label}
                {idea === brief && <span className="block text-xs font-normal text-set-dim">With references from pages and notebooks</span>}
              </span>
              <ArrowRight aria-hidden size={16}/>
            </button>;
          })}
        </div>
        {inTasks && failure}
        <span role="status" className="sr-only">{busy && quick ? 'Sending assignment…' : ''}</span>
      </>}
      {repeatOf && prior && <div className="[overflow-wrap:anywhere]">
        <Link className={action} to={inbox + encodeURIComponent(repeatOf)}>Original assignment <ArrowRight size={15} aria-hidden/></Link>
        {refs && <>
          <h3 className="text-base font-semibold">{prior.summary}</h3>
          <SelectedSources sources={prior.links}/>
          <details>
            <summary className="min-h-11 cursor-pointer py-3 text-set-dim">Instructions</summary>
            <p className="whitespace-pre-wrap">{prior.instructions}</p>
          </details>
        </>}
      </div>}
      {custom && !(repeatOf && refs) && <label className="mt-2 block font-medium">Instructions for {agent.name}
        <textarea ref={input} className="set-input mt-1 w-full resize-y text-base font-normal" rows={3} maxLength={2000}
          required autoFocus={!!repeatOf} disabled={busy} value={instructions} placeholder="What should the agent return?"
          onChange={e => { resetDraft(); edit(e.target.value); }}/>
      </label>}
      {hosted && pickup.provider && instructions.trim() && <DraftChoice key={pickup.id} spaceId={spaceId} disabled={busy} onChange={resetDraft}/>}
      {!review && !watching && !instructions && !repeatOf && <div className="flex flex-wrap gap-x-4">
        {(startAssignment || hosted) && (!hosted || !!pickup.provider) && <SourceTaskLink spaceId={spaceId} agent={agent}/>}
        {!hosted && shortcuts.map(idea =>
          <button type="button" key={idea.tool} className={action} onClick={() => {
            edit(idea.text);
            input.current?.focus();
          }}>{idea.label}</button>)}
      </div>}
      {hosted && pickup.provider && instructions && <p className="mt-2 text-set-dim">
        {repeatOf && refs ? 'This question and selected source text go to ' : 'Custom requests go to '}{pickup.provider}. Charges may apply.
      </p>}
      {!linksOnly && !agent.native && <p className="mt-2 text-set-dim">
        {repeatOf && refs && (!hosted && (pickup && !manual
          ? 'Your agent can send the question and source text to its model. '
          : 'Sends the question and source IDs to the agent’s SET inbox. '))}
        {(!pickup || manual) && 'Your agent must check its SET inbox. '}Slack gets a card if you subscribed to handoffs.
      </p>}
      <div className="mt-2 flex flex-wrap items-end gap-x-5 gap-y-2">
        {!linksOnly && (custom ? deadline : <details>
          <summary className="min-h-11 cursor-pointer py-3 text-set-dim">{watching ? 'First reply due' : 'Due'} {new Date(due).toLocaleDateString()}</summary>
          {deadline}
        </details>)}
        {!review && !watching && hosted && !pickup.provider && customize && background && background.canUseAI !== false &&
          (background.provider ? <button type="button" className={action} onClick={customize}>
            {pickup.review ? 'Review workspace AI' : 'Set up custom replies'}
          </button> : <ProviderLink spaceId={spaceId} agentId={agent.id}/>)}
        {allTasks}
        {!review && !watching && pickup && !agent.native && <PickupChoice pickup={pickup} manual={manual} disabled={busy}
          onChange={value => { resetDraft(); setManual(value); }}/>}
        {custom && <button type="submit" disabled={busy || !!(uncertain && loading) || !instructions.trim() || !due || !userId || !!(hosted && !pickup.provider)}
          className="set-btn-primary min-h-11 sm:ml-auto">
          {busy && !quick ? 'Saving…' : retry.current && !quick ? 'Retry assignment' : 'Assign to agent'}
        </button>}
      </div>
    </form>}
    {message && <p role="status" className="sr-only">{message}</p>}
    {!inSearch && !inTasks && failure}
    {startAssignment && uncertain && <button type="button" className={action} disabled={loading || busy} onClick={refresh}>
      <RefreshCw size={14} aria-hidden/>{loading ? 'Checking delivery…' : 'Check delivery'}
    </button>}
    {!startAssignment && <>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-x-3">
        <h4 className="font-semibold">Recent assignments</h4>
        {hosted && <Link className={action} to={agentWatches(spaceId, agent.id)}>
          Manage watches <ArrowRight size={14} aria-hidden/>
        </Link>}
        <button type="button" className={action} disabled={busy || loading} onClick={refresh}>
          <RefreshCw size={14} aria-hidden/>Refresh assignments
        </button>
      </div>
      {offline ? <p role="alert">Couldn’t load assignments. Refresh to try again.</p>
        : !data ? <p role="status">Loading assignments…</p>
        : !data.items.length ? <p className="text-set-dim">No assignments yet.</p>
        : <ul className="divide-y divide-set-border">
          {data.items.map(item => <li key={item.id} className="py-2">
            <button type="button" className="flex min-h-11 w-full items-center justify-between gap-3 text-left"
              aria-expanded={expanded === item.id} onClick={() => expand(expanded === item.id ? '' : item.id)}>
              <span className="min-w-0"><span className="block font-medium">{item.summary}</span>
                <span className="text-set-dim" aria-live="polite"><WorkState state={item.state} pickup={item.pickup} backgroundRun={item.backgroundRun} watchUpdate={item.watchUpdate} watching={item.watching}/>
                  {item.dueAt && <> · Due {new Date(item.dueAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</>}</span>
              </span>
              <ChevronDown size={16} aria-hidden className={'shrink-0 ' + (expanded === item.id ? 'rotate-180' : '')}/>
            </button>
            {expanded === item.id && <>
              <AssignmentDetails item={item} canPrompt={!!agent.canAssign} spaceId={spaceId} refresh={refresh}/>
              <div className="flex flex-wrap gap-x-5">
                <Link className={action} to={inbox + encodeURIComponent(item.requestId)}>View in Inbox</Link>
                <CancelAssignment item={item} spaceId={spaceId} refresh={refresh} disabled={busy}/>
              </div>
            </>}
          </li>)}
        </ul>}
      {(offset > 0 || data?.more) && <div className="flex gap-5">
        {offset > 0 && <button type="button" className={action} onClick={() => page(offset - 10)}>Newer assignments</button>}
        {data?.more && <button type="button" className={action} onClick={() => page(offset + 10)}>Older assignments</button>}
      </div>}
    </>}
  </section>;
}
