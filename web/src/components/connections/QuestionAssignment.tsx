import { PinChoice, initialPin } from './WatchPin';
import { useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ListOrdered, RefreshCw, Search, Send } from 'lucide-react';
import { useApp } from '../../stores/app';
import { ApiError } from '../../lib/api';
import BriefChoice from './BriefChoice';
import { brief, priorities } from '../../lib/agentShortcuts';
import { uuid } from '../../lib/utils';
import { canFind, type Assignee, type QuestionSource } from '../../lib/sourceQuestion';
import { PickupChoice } from './AutomaticPickup';
import { DraftChoice } from './DraftChoice';
import { listRefs } from '../../lib/readingList';
import TaskFrequency, { useTaskFrequency } from './TaskFrequency';
import { action, active, agentWatches, sendAssignment, tomorrow, useAssignments, type SearchIn, type TaskRef } from './useAssignments';
import { AgentPrompt, AgentReply } from './AssignmentDetails';
import CancelAssignment from './CancelAssignment';
import WorkState from './WorkState';
import SelectedSources from './SelectedSources';

type Props = {
  spaceId: string;
  agents: Assignee[];
  preferred?: string;
  loading: boolean;
  reload: () => void;
  children?: ReactNode;
  onTracking?: (active: boolean) => void;
  onRefine?: () => void;
  task?: { expected: TaskRef; refresh: () => void };
} & (
  | { priority: true; watchBrief?: boolean; sources?: never; instructions?: never; summary?: never; searchIn?: never }
  | { priority?: false; sources: QuestionSource[]; instructions: string; summary: string; searchIn?: SearchIn; watchSearch?: false }
  | { priority?: false; sources: []; instructions: string; summary: string; searchIn: SearchIn; watchSearch: true; task?: never }
);
type Attempt = {
  agent: Assignee;
  payload: Parameters<typeof sendAssignment>[3];
};

// Keep an outstanding request separate from the editable question. A timeout
// can occur after the handoff commits. Never retarget or rewrite that retry.
export default function QuestionAssignment(props: Props) {
  const { spaceId, agents, preferred, searchIn, loading, reload, children, onTracking, onRefine, priority, task } = props;
  const local = priority || !!searchIn;
  const userId = useApp(s => s.user?.id);
  const [selected, select] = useState(() => preferred ?? (agents.length === 1 ? agents[0].id : ''));
  const agent = agents.find(a => a.id === selected);
  const [references, include] = useState<string>();
  const watchBrief = priority && props.watchBrief;
  const watchSearch = !priority && props.watchSearch;
  const watchOnly = watchBrief || watchSearch;
  const withRefs = !!(priority && agent?.canBrief && agent.pickup?.id && (watchBrief || references === agent.pickup.id));
  const actionTask = withRefs ? brief : priorities;
  const instructions = priority ? actionTask.text : props.instructions;
  const summary = priority ? actionTask.label : props.summary;
  const [manual, setManual] = useState(false);
  const [due, schedule] = useState(tomorrow);
  const [busy, setBusy] = useState(false);
  const [failure, warn] = useState('');
  const [stale, setStale] = useState(false);
  const [attempt, track] = useState<Attempt>();
  const [uncertain, setUncertain] = useState(false);
  const history = useAssignments(spaceId, attempt?.agent.id ?? '',
    attempt && !busy ? 'requestId=' + attempt.payload.requestId : null, busy);
  const item = history.data?.items.find(w => w.requestId === attempt?.payload.requestId);
  const status = useRef<HTMLElement>(null);
  const tracking = !!attempt;
  const watchPickup = agent?.pickup?.mode === 'set' && !task &&
    (priority || searchIn && instructions && (watchSearch || props.sources.length)) ? agent.pickup.id : undefined;
  const { watching: requested, change } = useTaskFrequency(!watchOnly && watchPickup
    ? JSON.stringify([spaceId, watchPickup, searchIn, !priority && listRefs(props.sources)]) : undefined);
  const watching = watchOnly || requested;
  useLayoutEffect(() => {
    if (!tracking) return;
    onTracking?.(true);
    status.current?.focus();
    return () => onTracking?.(false);
  }, [tracking, onTracking]);

  async function send(next: Attempt) {
    if (busy || !userId || useApp.getState().currentSpaceId !== spaceId) return;
    track(next);
    setBusy(true);
    setUncertain(false);
    warn('');
    try {
      await sendAssignment(spaceId, userId, next.agent.id, next.payload);
    } catch (error) {
      if (error instanceof ApiError && [400, 403, 404, 409, 422].includes(error.status)) {
        track(undefined);
        if (task && [404, 409].includes(error.status)) return setStale(true);
        if (next.payload.watch && error.status === 409) {
          if (watchOnly) reload();
          return warn(error.message);
        }
        warn(priority || error.status === 403 ? 'Agent access changed. Check access before assigning again.'
          : 'Check the sources and agent access before trying again.');
      } else {
        setUncertain(true);
      }
    } finally {
      setBusy(false);
    }
  }

  const ready = agent && !stale && !loading && !busy && instructions && instructions.length <= 2000 && due && userId &&
    (!watchOnly || watchPickup) && (!watchBrief || withRefs) && (!local || agent.pickup?.mode === 'set') &&
    (!searchIn || (canFind(instructions) && (watchSearch || !!task || !!props.sources.length)));
  const offerDraft = !watching && !priority && agent?.pickup?.mode === 'set' && (local || !manual);
  function assign(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!ready || !agent) return;
    const date = new Date(local ? tomorrow() : due);
    if (!Number.isFinite(+date) || +date <= Date.now()) return warn('Choose a future due date.');
    void send({ agent, payload: {
      requestId: uuid(), instructions, summary: summary.replace(/\s+/g, ' ').slice(0, 120), dueAt: date.toISOString(),
      pickupId: !local && manual ? undefined : agent.pickup?.id,
      ...(offerDraft && new FormData(e.currentTarget).has('privateDraft') && { privateDraft: true }),
      ...(watching && { watch: true, ...initialPin(e.currentTarget) }),
      ...(task && { expectedTask: task.expected }),
      ...(!priority && { searchIn, questionSources: watchSearch || task && searchIn
        ? undefined : props.sources.map(({ kind, id }) => ({ kind, id })) }),
    } });
  }

  function reset() {
    change(false);
    track(undefined);
    setUncertain(false);
    schedule(tomorrow());
    onRefine?.();
  }

  if (attempt) return <section aria-label="Question status" ref={status} tabIndex={-1}
    className={local ? 'mt-4 focus:outline-none' : 'my-3 rounded-xl border border-set-border p-3 focus:outline-none'}>
    <div className="flex flex-wrap items-baseline justify-between gap-x-3">
      <h3 className="font-semibold">{attempt.agent.name}</h3>
      {item && !history.offline && <p role="status"><WorkState state={item.state} pickup={item.pickup} backgroundRun={item.backgroundRun}
        watching={item.watching} watchStopped={item.watchStopped} watchUpdate={item.watchUpdate}/></p>}
    </div>
    {!priority && <p className="mt-1 text-set-dim">{attempt.payload.summary}</p>}
    {busy ? <p role="status">Assigning…</p> : <>
      {history.offline ? <p role="alert">Couldn’t load the reply. Refresh to check again.</p>
        : item ? <>
          <AgentReply item={item} spaceId={spaceId} refresh={history.refresh} onRefine={searchIn ? reset : undefined}/>
          {item.reply && !local && <SelectedSources sources={item.links}/>}
          <AgentPrompt item={item} spaceId={spaceId} refresh={history.refresh}/>
        </> : history.loading ? <p role="status">Checking assignment…</p>
        : uncertain ? <p role="alert">Couldn’t confirm delivery. Retry here to avoid a duplicate.</p>
        : <p role="status">Saved. Check your inbox for updates.</p>}
      <div className="mt-2 flex flex-wrap gap-x-4">
        {uncertain && !item && !history.loading && <button type="button" className={action}
          disabled={!agents.some(a => a.id === attempt.agent.id) || loading}
          onClick={() => void send(attempt)}>Retry assignment</button>}
        {(!item || active(item)) && <button type="button" className={action} onClick={history.refresh} disabled={history.loading}>
          <RefreshCw size={14} aria-hidden /> Refresh reply
        </button>}
        <Link className={action} to={`/app/space/${spaceId}/inbox?view=agents&requestId=${attempt.payload.requestId}`}>View in Inbox</Link>
        {item && !history.offline && <CancelAssignment key={item.id} item={item} spaceId={spaceId} refresh={history.refresh}/>}
        {item && (!local || item.state !== 'completed') && <button type="button" className="min-h-11 text-set-dim hover:underline" onClick={reset}>New assignment</button>}
      </div>
    </>}
  </section>;

  if (!agents.length) return null;
  return <>
    {!local && children}
    <form aria-label={priority ? 'Prioritize tasks' : watchSearch ? 'Watch keywords' : searchIn ? task ? 'Find task guidance' : 'Search selected sources' : 'Assign question'} onSubmit={assign}
      className={local ? 'mt-3 min-w-0' : 'my-3 min-w-0 rounded-xl border border-set-border p-3'}>
    {selected && !agent && <p role="status" className="mb-2 text-set-dim">{priority ? 'This agent can’t read your tasks. Choose another agent.' : 'This agent can’t answer from all selected sources. Choose another agent.'}</p>}
    {(agents.length > 1 || !agent) && <label className="mb-2 block font-medium">Agent
      <select required className="set-input mt-1 min-h-11 w-full text-base" value={agent?.id ?? ''}
        onChange={e => { select(e.target.value); include(undefined); setManual(false); warn(''); }}>
        <option disabled value="">Choose an agent</option>
        {agents.map(a => <option key={a.id} value={a.id}>{a.name} · {a.id.slice(0, 8)}{a.nickname && ' · ' + a.nickname}</option>)}
      </select>
    </label>}
    {local ? <>
      {children}
      {!watchBrief && priority && agent?.canBrief && watchPickup && <BriefChoice enabled={withRefs} disabled={loading}
        change={value => { include(value ? watchPickup : undefined); warn(''); }}/>}
      {!watchOnly && watchPickup && <div className="mt-3">
        <TaskFrequency watching={watching} matches={!!searchIn} disabled={loading} change={updates => { warn(''); change(updates); }}/>
      </div>}
      {watching && watchPickup && <PinChoice key={watchPickup} disabled={loading}/>}
      {offerDraft && !!instructions && <DraftChoice key={agent.pickup?.id} spaceId={spaceId} disabled={loading}/>}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <span className="text-set-dim">{watchOnly ? agent?.name : priority ? 'Up to 3 tasks · Earliest due first' : 'Runs in SET without AI'}</span>
        <button type="submit" className="set-btn-primary inline-flex min-h-11 items-center gap-2" disabled={!ready}>
          {priority ? <><ListOrdered size={16} aria-hidden/> {watching ? withRefs ? 'Watch task brief' : 'Watch priorities' : actionTask.label}</>
            : <><Search size={16} aria-hidden/> {watching ? 'Watch search' : 'Find passages'}</>}
        </button>
      </div>
      {priority && !watchBrief && agent && <p className="mt-1 text-set-dim">{agent.native ? 'No AI needed.' : agent.name + ' runs in SET without AI.'} Also saved in Inbox.</p>}
      {agent && !agent.native && <p className="mt-1 text-set-dim">Slack gets a card if you subscribed to handoffs.</p>}
    </> : <>
    {agent?.pickup && !agent.native && <PickupChoice pickup={agent.pickup} manual={manual} onChange={setManual} disabled={loading}/>}
    {offerDraft && !!instructions && <DraftChoice key={agent.pickup?.id} spaceId={spaceId} disabled={loading}/>}
    <div className="flex flex-wrap items-end justify-between gap-2">
      <label className="block min-w-0 max-w-full text-set-dim">Due (your time)
        <input type="datetime-local" className="set-input mt-1 block min-h-11 min-w-0 max-w-full text-base"
          required value={due} onChange={e => { schedule(e.target.value); warn(''); }}/>
      </label>
      <button type="submit" className="set-btn-primary inline-flex min-h-11 min-w-0 max-w-full items-center gap-2 whitespace-normal"
        disabled={!ready}>
        <Send size={15} aria-hidden className="shrink-0"/><span className="min-w-0">Assign to {agents.length === 1 && agent ? agent.name : 'agent'}</span>
      </button>
    </div>
    <p className="mt-2 text-set-dim">{agent?.pickup?.mode === 'set' && !manual
      ? 'SET sends this question and selected source text to ' + agent.pickup.provider + '. Charges may apply.'
      : agent?.pickup && !manual ? 'Your agent can send this question and source text to its model.' : 'Sends your question and source IDs to the agent’s SET inbox.'}
      {!agent?.native && ' Slack gets a card if you subscribed to handoffs.'}</p>
    {instructions && <details>
      <summary className="cursor-pointer py-2 text-set-dim underline underline-offset-4">Preview assignment</summary>
      <p className="whitespace-pre-wrap rounded-lg bg-set-bg p-3">{instructions}</p>
    </details>}
    {instructions.length > 2000 && <p role="alert">Shorten the question to fit the assignment.</p>}
    </>}
    {stale && task && <p role="alert">The task or connection changed.{' '}
      <button type="button" className={action} onClick={task.refresh}>Refresh My Tasks</button></p>}
    {failure && <p role="alert">{failure}{' '}
      {watching && <><Link className={action} to={agentWatches(spaceId, agent?.id)}>Open Watching</Link>{' '}</>}
      <button type="button" className={action} onClick={reload}>Recheck access</button>
    </p>}
    </form>
  </>;
}
