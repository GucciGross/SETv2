import { useRef, useState } from 'react';
import { api, ApiError } from '../../lib/api';
import { useApp } from '../../stores/app';
import { ArrowRight, Check, Copy, FileText, Layers, PenLine, Radio, RotateCw } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { brief, ideas, lesson } from '../../lib/agentShortcuts';
import { taskTargets } from '../../lib/taskTargets';
import SourcePractice from '../SourcePractice';
import TaskPriorities from './TaskPriorities';
import ReplyChecklist from './ReplyChecklist';
import { cardTargets } from '../../lib/cardTargets';
import { selectionPath } from '../../lib/sourceQuestion';
import TaskBriefMark from './TaskBriefMark';
import StarterTaskLink from '../onboarding/StarterTaskLink';
import GuideMark from '../onboarding/GuideMark';
import courier from '../scenery/courier.png';
import { useCopyText } from './useCopyText';
import { action, active, type Work } from './useAssignments';
import Snippet from './Snippet';
import { BackgroundConsent } from './AutomaticPickup';
import PassageList from './PassageList';
import WatchResult from './WatchResult';
import { WatchChanges } from './WatchChanges';
import { VisibleReply } from './WorkMarks';
import SelectedSources from './SelectedSources';
import LearningStepLink from '../LearningStepLink';

function ReplyDraft({ spaceId, item, refresh }: PromptProps) {
  const navigate = useNavigate();
  const button = useRef<HTMLButtonElement>(null);
  const [saving, setSaving] = useState(false);
  const [error, warn] = useState('');
  const draft = item.replyDraft;
  if (!draft) return null;
  const path = '/app/space/' + spaceId + '/pages?draft=';
  const style = 'mt-2 inline-flex min-h-11 items-center gap-2 font-medium text-set-accent hover:underline';
  if (draft.exists && draft.id) return <Link className={item.draftRequested && !draft.published
    ? 'set-btn-primary mb-3 inline-flex min-h-11 items-center gap-2' : style} to={path + draft.id}>
    <PenLine size={16} aria-hidden/>{draft.published ? 'View published draft' : 'Open private draft'}
  </Link>;
  async function create() {
    const { currentSpaceId, user } = useApp.getState();
    if (saving || currentSpaceId !== spaceId || !user) return;
    warn('');
    setSaving(true);
    try {
      const { id } = await api.post<{ id: string }>('/spaces/' + spaceId + '/mcp/mine/handoffs/' + item.id + '/draft',
        { version: item.version, previous: item.replyDraft?.id ?? null });
      const current = useApp.getState();
      if (button.current?.isConnected && current.currentSpaceId === spaceId && current.user?.id === user.id)
        navigate(path + id);
    } catch (e) {
      if (e instanceof ApiError && [403, 404, 409].includes(e.status)) {
        warn(e.status === 409 ? 'The draft or assignment changed. Check the latest reply.' : 'You no longer have access to this draft or assignment.');
        refresh();
      } else warn('Couldn’t confirm the save. Try again to open the same draft.');
    } finally { setSaving(false); }
  }
  return <>
    <button ref={button} className={style} type="button" disabled={saving} onClick={create}>
      <PenLine size={16} aria-hidden/>{saving ? 'Saving draft…' : 'Create private draft'}
    </button>
    {error && <p className="text-set-err" role="alert">{error}</p>}
  </>;
}

function Delivered({ item, reply, spaceId, refresh, onRefine }: PromptProps & { reply: string }) {
  const { results } = item;
  const { code, details, status, copy } = useCopyText(reply);
  const pages = results?.tool === 'list_pages' ? results.pages : undefined;
  const passages = results?.tool === 'find_passages' ? results.hits : undefined;
  const quotes = item.backgroundRun && results?.tool === 'source_quotes' ? results : undefined;
  const practice = item.backgroundRun && (results?.tool === 'find_passages' || results?.tool === 'prepare_my_tasks') &&
    Array.isArray(results.practice) &&
    results.practice.length ? results : undefined;
  const cards = cardTargets(spaceId, item).length > 0;
  const diff = item.watchUpdate && item.backgroundRun ? item.watch?.diff : undefined;
  if (item.sourceWatch && item.backgroundRun) return <div className="mt-3 rounded-xl bg-set-panel2/70 p-3">
    {diff?.kind === 'sources' && <WatchChanges spaceId={spaceId} diff={diff} item={item} refresh={refresh}/>}
    <SelectedSources sources={item.links} label={item.watchUpdate ? 'Sources in this update' : 'Selected sources'}
      changes={diff?.kind === 'sources' ? diff.changes : undefined}
      comparison={diff?.kind === 'sources' ? { workId: item.id, version: item.version, indices: diff.compare ?? [] } : undefined}/>
    {item.watch ? <WatchResult item={item} spaceId={spaceId} refresh={refresh}/>
      : <p className="mt-2 text-set-dim">Watch unavailable. Check agent access.</p>}
  </div>;
  const requestedCopy = item.backgroundRun && item.draftRequested;
  const openCopy = requestedCopy && item.replyDraft?.exists;
  const hasText = !item.searchIn || passages?.some(hit => !hit.unavailable);
  const lesson = results?.tool === 'get_next_learning_step';
  const current = lesson && results.current;
  const brief = item.backgroundRun && results?.tool === 'prepare_my_tasks' ? results : undefined;
  const ranked = item.backgroundRun && results?.tool === 'list_my_tasks' ? results : brief;
  const priorities = ranked ? taskTargets(spaceId, ranked.priorities) : undefined;
  const tasks = results?.tool === 'list_my_tasks' || !!brief || (lesson && !current);
  const original = <span ref={code} className="block select-text whitespace-pre-wrap" aria-live="polite">{reply}</span>;
  return <div className="mt-3 rounded-xl bg-set-panel2/70 px-4 pb-4 pt-1 leading-relaxed [overflow-wrap:anywhere]">
    <div className="mb-2 flex flex-wrap items-center justify-between gap-x-2 border-b border-dashed border-set-border pb-1">
      <p className="inline-flex min-h-11 items-center gap-2 font-semibold">
        {brief ? <TaskBriefMark/> : lesson ? <GuideMark goal="study"/> : pages || passages || tasks ? <GuideMark goal={pages || passages ? 'read' : 'tasks'}/> :
          <img src={courier} alt="" width={50} height={31} className="w-10 [image-rendering:pixelated]"/>}
        {brief ? 'Task brief' : priorities?.length ? 'Your priorities' : passages?.length ? 'Passages' : 'Agent reply'}
      </p>
      {hasText && <button type="button" className="inline-flex min-h-11 items-center gap-1.5 font-medium text-set-accent hover:underline"
        onClick={copy} aria-label="Copy reply">
        {status === 'copied' ? <Check size={16} aria-hidden/> : <Copy size={16} aria-hidden/>}
        <span aria-live="polite">{status === 'copied' ? 'Copied' : 'Copy reply'}</span>
      </button>}
    </div>
    {item.watchSkipped && <p role="status" className="mb-2 text-set-dim">
      Reply received. SET couldn’t start a watch.{' '}
      <Link className={action} to={'/app/space/' + spaceId + '/inbox?view=agents&filter=watching'}>Open Watching</Link>
    </p>}
    {openCopy && <ReplyDraft spaceId={spaceId} item={item} refresh={refresh}/>}
    {requestedCopy && !item.replyDraft?.id && <p role="status" className="mb-2 text-set-dim">
      {passages && !passages.length ? 'No matches to save.' : 'Reply received. No draft was saved.'}
    </p>}
    {diff && <WatchChanges spaceId={spaceId} diff={diff} item={item} refresh={refresh}/>}
    {spaceId && (current || pages?.length || passages?.length || priorities?.length) ? <>
      {!!priorities?.length && <TaskPriorities tasks={priorities} spaceId={spaceId} workId={item.id} version={item.version}
        references={brief?.references} refresh={refresh} changes={diff?.kind === 'priorities' ? diff.changes : undefined}/>}
      {!!passages?.length && <PassageList hits={passages} spaceId={spaceId} query={item.instructions}
        changes={diff?.kind === 'passages' ? diff.changes : undefined}
        workId={item.id} version={item.version} refresh={refresh}/>}
      {current && <LearningStepLink spaceId={spaceId} result={current}/>}
      {(current || !!priorities?.length) && <>
        <Link to={'/app/space/' + spaceId + '/tasks'}
          className="inline-flex min-h-11 items-center font-medium text-set-accent hover:underline">
          Check My Tasks for procedure updates
        </Link>
      </>}
      {!!pages?.length && <ul aria-label="Pages found" className="divide-y divide-set-border" aria-live="polite">
        {pages.map((page, i) => {
          const path = page.kind === 'page' && selectionPath(spaceId, page);
          return <li key={i}>{path && !page.unavailable
            ? <Link to={path} className="group flex min-h-12 items-center gap-3 py-2 font-medium text-set-accent">
              <FileText size={17} aria-hidden className="shrink-0"/>
              <span className="group-hover:underline"><span className="sr-only">Page </span>
                {page.title || 'Untitled'}{page.edition && ' · Current edition'}</span>
              <ArrowRight size={16} aria-hidden className="ml-auto shrink-0"/>
            </Link>
            : <span className="block py-3 text-set-dim">Page unavailable</span>}</li>;
        })}
      </ul>}
      <details ref={details} hidden={!!(passages || brief) && status !== 'manual'}>
        <summary className="min-h-11 cursor-pointer py-3 text-set-dim">Original reply</summary>
        {original}
      </details>
    </> : item.checklist ? <ReplyChecklist item={item} spaceId={spaceId} progress={item.checklist}
      refresh={refresh} details={details}>{original}</ReplyChecklist> : original}
    {quotes && <div className="mt-3 border-t border-dashed border-set-border">
      {quotes.hits.length ? <>
        {quotes.unmatched && <p className="pt-2 text-set-dim">Some quotes didn’t match the selected sources.</p>}
        <details>
          <summary className="min-h-11 cursor-pointer py-3 font-semibold text-set-accent">Source quotes · {quotes.hits.length}</summary>
          <PassageList hits={quotes.hits} spaceId={spaceId} workId={item.id} version={item.version} refresh={refresh}/>
        </details>
      </> : <p className="pt-2 text-set-dim">No matching quote. Check the selected sources.</p>}
    </div>}
    {spaceId && tasks && !priorities?.length && <div className="mt-1 flex flex-wrap items-center gap-x-5">
      <Link to={'/app/space/' + spaceId + '/tasks'}
        className="inline-flex min-h-11 items-center gap-2 font-medium text-set-accent hover:underline">
        Open My Tasks <ArrowRight size={16} aria-hidden/>
      </Link>
      {Array.isArray(ranked?.priorities) && !ranked.priorities.length && <StarterTaskLink spaceId={spaceId}/>}
    </div>}
    {(practice || cards || item.replyDraft && !openCopy || item.searchIn && item.canAssign) && <div className="mt-2 flex flex-wrap items-center gap-x-5 border-t border-dashed border-set-border">
      {practice && <SourcePractice passages spaceId={spaceId} cards={practice.practice}
        from={{ workId: item.id, version: item.version }} roundKey={practice.practiceKey} brief={!!brief}
        sources={(practice.tool === 'find_passages' ? practice.hits : practice.references)
          .flatMap(hit => hit && !hit.unavailable ? [hit] : [])}/>}
      {cards && <Link className="mt-2 inline-flex min-h-11 items-center gap-2 font-medium text-set-accent hover:underline"
        to={'/app/space/' + spaceId + '/h5p?fromReply=' + item.requestId}>
        <Layers size={16} aria-hidden/>Make recall cards
      </Link>}
      {!openCopy && <ReplyDraft spaceId={spaceId} item={item} refresh={refresh}/>}
      {item.searchIn && item.canAssign && (onRefine
        ? <button type="button" className="mt-2 inline-flex min-h-11 items-center gap-1.5 font-medium text-set-accent hover:underline"
          onClick={onRefine}>Refine search <ArrowRight size={16} aria-hidden/></button>
        : <Link className="mt-2 inline-flex min-h-11 items-center gap-1.5 font-medium text-set-accent hover:underline"
        to={'/app/space/' + spaceId + '/inbox?view=agents&new=1'}
        state={{ refine: { spaceId, agentId: item.agentId, requestId: item.requestId } }}>
        Refine search <ArrowRight size={16} aria-hidden/>
      </Link>)}
    </div>}
    {status === 'manual' && <p className="mt-2 text-set-dim" role="status">Copy the selected reply manually.</p>}
    {item.watch && <WatchResult item={item} spaceId={spaceId} refresh={refresh}/>}
  </div>;
}

export function AgentReply({ item, spaceId, refresh, onRefine }: PromptProps) {
  if (!item.reply) return null;
  return <VisibleReply key={item.id + ':' + item.version} item={item} spaceId={spaceId} refresh={refresh}>
    {item.state === 'completed' ? <Delivered item={item} reply={item.reply} spaceId={spaceId} refresh={refresh} onRefine={onRefine}/>
      : <div className="mt-3 rounded-xl bg-set-panel2/70 px-4 py-3 leading-relaxed">
        <p className="font-semibold">{item.pickup === 'interrupted' ? 'Pickup stopped' : active(item) ? 'Agent update' : 'Agent reply'}</p>
        <p aria-live="polite" className="mt-1 whitespace-pre-wrap">{item.reply}</p>
      </div>}
  </VisibleReply>;
}

type PromptProps = { item: Work; spaceId: string; refresh: () => void; onRefine?: () => void };

function QueueAssignment({ item, spaceId, refresh }: PromptProps) {
  const [busy, lock] = useState(false);
  const [error, warn] = useState('');
  async function enqueue() {
    if (busy || (!item.queueId && !item.enableInSet) || spaceId !== useApp.getState().currentSpaceId) return;
    lock(true);
    warn('');
    try {
      await api.post('/spaces/' + spaceId + '/mcp/mine/' + item.agentId + '/handoffs/' + item.id + '/pickup',
        item.enableInSet
          ? { version: item.version, enableInSet: true, previous: item.enableInSet.previous }
          : { version: item.version, pickupId: item.queueId });
    } catch (e) {
      warn(e instanceof ApiError && [403, 404, 409].includes(e.status)
        ? 'The assignment or access changed. Check the latest status.'
        : 'Couldn’t confirm pickup. Refresh the assignment before retrying.');
    } finally {
      lock(false);
      refresh();
    }
  }
  const label = item.enableInSet ? 'Enable and run' : !item.queueInSet ? 'Queue for pickup'
    : item.pickup === 'interrupted' ? 'Retry in SET' : 'Run in SET';
  return <div className="mt-3">
    {item.enableInSet && <BackgroundConsent replacing={!!item.enableInSet.previous} task={item}/>}
    {item.queueProvider && <p className="text-set-dim">
      {item.links?.length ? 'Sends instructions and selected sources' : 'Sends instructions'} to {item.queueProvider}. Charges may apply.
    </p>}
    <button className="set-btn-primary mt-3 inline-flex min-h-11 items-center gap-2" type="button"
      disabled={busy} aria-busy={busy} onClick={enqueue}>
      <Radio size={16} aria-hidden/>{busy ? 'Queueing…' : label}
    </button>
    {error && <p role="alert" className="mt-2 text-set-err">{error}</p>}
  </div>;
}

export function AgentPrompt({ item, spaceId, refresh }: PromptProps) {
  if (!active(item) || item.canAssign === false) return null;
  if (item.pickup === 'background') return <p role="status" className="mt-3">Queued in SET. You can close this tab.</p>;
  if (item.backgroundRun && item.state === 'accepted') return null;
  if (item.native || item.searchIn) return item.queueId ? <QueueAssignment item={item} spaceId={spaceId} refresh={refresh}/> :
    <p className="mt-3 text-set-dim">Check Automatic pickup or start a new assignment.</p>;
  const prompt = <Snippet preview label="Copy agent prompt" value={item.request}/>;
  if (item.state === 'pending' && ((item.pickup && item.pickup !== 'interrupted') || item.queueId || item.enableInSet)) return <div className="mt-3">
    {item.queueId || item.enableInSet ? <QueueAssignment key={item.id} item={item} spaceId={spaceId} refresh={refresh}/> :
      <p role="status" className="inline-flex items-center gap-2 font-medium">
        <Radio aria-hidden size={16} className="shrink-0"/>
        {item.pickup === 'queued' ? 'Queued for automatic pickup' : 'Waiting for the listener. Start it from Connections.'}
      </p>}
    <details>
      <summary className="min-h-11 cursor-pointer py-3 text-set-dim">Pick up manually</summary>
      {prompt}
    </details>
  </div>;
  if (item.state !== 'pending') return <details className="mt-1">
    <summary className="min-h-11 cursor-pointer py-3 text-set-dim">Resume in your agent</summary>
    {prompt}
  </details>;
  return <>
    <p className="mt-3 text-set-dim">If your agent doesn’t check its inbox, send it this prompt.</p>
    {prompt}
  </>;
}

export default function AssignmentDetails({ item, canPrompt, agent, spaceId, refresh }: PromptProps & { canPrompt: boolean; agent?: string }) {
  if (item.sourceWatch && item.backgroundRun) return <AgentReply item={item} spaceId={spaceId} refresh={refresh}/>;
  const preview = item.state === 'pending' && !item.links?.length && !item.queueProvider &&
    [...ideas, lesson, brief].find(task => task.text === item.instructions)?.preview;
  const instructions = !item.searchIn && item.instructions !== item.summary && <p className="mt-2 whitespace-pre-wrap">{item.instructions}</p>;
  return <div className="text-sm [overflow-wrap:anywhere]">
    <AgentReply item={item} spaceId={spaceId} refresh={refresh}/>
    {agent && canPrompt && item.canRepeat && <Link
      to={'/app/space/' + spaceId + '/inbox?view=agents&new=1'}
      state={{ refine: { spaceId, agentId: agent, requestId: item.requestId, repeat: true } }}
      className="inline-flex min-h-11 items-center gap-1.5 font-medium text-set-accent hover:underline">
      <RotateCw size={15} aria-hidden/>{item.links?.length ? 'Ask again' : 'Reuse instructions'}
    </Link>}
    <SelectedSources sources={item.links} agent={canPrompt && item.state === 'completed' ? agent : undefined}/>
    {item.reply || item.links?.length || preview ? instructions && <details>
      <summary className="min-h-11 cursor-pointer py-3 font-medium">{preview || 'Original instructions'}</summary>
      {instructions}
    </details> : instructions}
    {canPrompt && <AgentPrompt item={item} spaceId={spaceId} refresh={refresh}/>}
  </div>;
}
