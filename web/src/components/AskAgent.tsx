import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Bot, ExternalLink, Plug, Send, X } from 'lucide-react';
import { useApp } from '../stores/app';
import { useApiResource } from '../lib/useApiResource';
import { useCopilotInteraction } from './copilot/CopilotDock';
import LearningStepLink from './LearningStepLink';
import Snippet from './connections/Snippet';

import { ApiError } from '../lib/api';
import QuestionAssignment from './connections/QuestionAssignment';
import SourcePractice from './SourcePractice';
import WatchSources from './connections/WatchSources';
import SearchSelection, { ConnectForTask, SourceMode, type SourceAction } from './connections/SearchSelection';
import { assignees, localSearch, questionSource, sourceQuestion, type Answer, type QuestionSource } from '../lib/sourceQuestion';
import { SourcePrompt, SourceQuestion } from './SourceQuestion';

interface Options {
  copilot: 'personal' | 'workspace' | 'setup' | 'unknown' | 'denied';
  mcp: 'enabled' | 'disabled' | 'denied';
  clients: string[];
  assignees?: unknown;
  localSearch?: unknown;
  priorities?: unknown;
  practice?: boolean;
  question?: string;
  preview?: unknown;
  source?: unknown;
}

type Props = { spaceId: string; source?: QuestionSource };

export default function AskAgent({ spaceId, source, label = 'Ask an agent' }: Props & { label?: string }) {
  const space = useApp(s => s.currentSpaceId === spaceId ? s.spaces.find(item => item.id === spaceId) : undefined);
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const permissions = space?.permissions;
  if (!space || (space.role !== 'owner' && permissions && !permissions.includes('mcpUse') && !permissions.includes('aiUse'))) return null;

  return <>
    <button type="button" ref={trigger} onClick={() => setOpen(true)} aria-haspopup="dialog"
      className={source ? 'set-btn-ghost inline-flex min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap' :
        'inline-flex min-h-11 items-center gap-2 text-sm font-medium hover:underline underline-offset-4'}>
      <Bot size={source ? 15 : 18} aria-hidden/>{(source?.kind === 'page' || source?.kind === 'notebook') && label === 'Ask an agent'
        ? <span>Ask<span className="max-sm:sr-only"> an agent</span></span> : label}
    </button>
    {open && <Question key={spaceId + '/' + (source?.id ?? '')} spaceId={spaceId} source={source} workspace={space.name}
      trigger={trigger.current} onClose={() => setOpen(false)} />}
  </>;
}

function Question({ spaceId, source, workspace, trigger, onClose }: Props & {
  workspace: string; trigger: HTMLButtonElement | null; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const endpoint = source ? 'ask/' + source.kind + '/' + encodeURIComponent(source.id) : 'learning';
  const { data, error, loading, reload } = useApiResource<Options>('/spaces/' + spaceId + '/mcp/' + endpoint);
  const [tracking, setTracking] = useState(false);
  const [mode, chooseMode] = useState<SourceAction>();
  const [draft, write] = useState('');
  const [terms, editTerms] = useState('');
  const [keywords, setKeywords] = useState('');
  const [format, setAnswer] = useState<Answer>('Explain');
  const practice = !!source && data?.practice === true;
  const quiz = practice && mode === 'quiz';
  const answer = quiz ? 'Quiz me' : format;
  const topic = quiz ? terms : draft;
  const meta = source && questionSource(source, data?.source);
  const question = source ? sourceQuestion(meta, answer, topic) : data?.question;
  const agents = data?.mcp === 'enabled' ? assignees.safeParse(data.assignees).data ?? [] : [];
  const canAssign = !!source && agents.length > 0 && answer !== 'Quiz me';
  const empty = meta?.kind === 'notebook' && !meta.readySources;
  const cantRead = source && error instanceof ApiError && [403, 404].includes(error.status);
  const scope = meta?.kind === 'notebook'
    ? `Search ${meta.readySources} indexed ${meta.readySources === 1 ? 'source' : 'sources'} and cite matching passages.`
    : meta?.approved ? 'Ask about the approved edition.' : 'Ask about the saved page.';
  const copilot = useCopilotInteraction();
  const [unavailable, setUnavailable] = useState(false);
  const base = '/app/space/' + spaceId;
  const ready = data?.copilot === 'personal' || data?.copilot === 'workspace';
  const busy = copilot?.sending || (copilot && copilot.state !== 'idle');
  const connected = data?.mcp === 'enabled' && data.clients?.length > 0;
  const local = source && data?.mcp === 'enabled' ? localSearch.safeParse(data.localSearch).data : undefined;
  const canSearch = !!(local?.agents.length || local?.canConnect || local?.setup?.length);
  const searching = mode ? mode === 'search' : canSearch && !ready && !connected && !agents.length;
  const priority = !source && data?.mcp === 'enabled' ? localSearch.safeParse(data.priorities).data : undefined;
  const canRank = !!(priority?.agents.length || priority?.canConnect || priority?.setup?.length);
  const Alternatives = quiz || canRank || (canAssign && agents.some(a => a.pickup?.mode === 'set')) ? 'details' : 'div';

  // Keep a composed question in this tab while the user configures access.
  // No question text is stored locally or placed in the settings URL.
  const setup = source ? { target: '_blank', rel: 'noopener noreferrer', title: 'Open in a new tab' } : {};
  const SetupIcon = source ? ExternalLink : ArrowRight;

  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    el.querySelector('h2')?.focus({ preventScroll: true });
    return () => el.close();
  }, []);
  useEffect(() => {
    window.addEventListener('focus', reload);
    return () => window.removeEventListener('focus', reload);
  }, [reload]);

  const details = source && <SourceQuestion source={source} scope={scope} answer={answer} onAnswer={setAnswer} topic={topic} onTopic={quiz ? editTerms : write} practice={practice}/>;

  function send() {
    if (!question || !ready || loading || error || busy || spaceId !== useApp.getState().currentSpaceId) return;
    // A native modal keeps the underlying Copilot launcher inert.
    dialog.current?.close();
    const summary = source ? answer + ' · ' + (topic.trim() || 'Main points of this ' + source.kind) : 'What should I learn next?';
    if (copilot?.sendPrompt(question, summary, trigger ?? undefined)) onClose();
    else {
      dialog.current?.showModal();
      setUnavailable(true);
    }
  }

  return <dialog ref={dialog} className="set-onboarding set-card m-auto max-h-[calc(100dvh-1.5rem)] w-[min(34rem,calc(100%-1.5rem))] max-w-none overflow-y-auto overscroll-contain p-0 text-left text-set-text backdrop:bg-black/60"
    aria-labelledby="ask-agent" onKeyDown={e => e.stopPropagation()} onCancel={onClose}
    onClick={e => {
      if (e.target === e.currentTarget || (e.target instanceof Element && e.target.closest('a[href]:not([target])'))) onClose();
    }}>
    <div className="min-w-0 p-4 text-sm leading-relaxed [overflow-wrap:anywhere] sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="mb-1 flex items-center gap-2 font-medium text-set-accent"><Bot size={18} aria-hidden/>{workspace}</p>
          <h2 id="ask-agent" tabIndex={-1} className="set-display text-2xl focus:outline-none">{source ? 'Ask about this ' + source.kind : 'What should I learn next?'}</h2>
        </div>
        <button type="button" aria-label="Close question" onClick={onClose} className="set-btn-ghost -mr-2 -mt-2 grid size-11 shrink-0 place-items-center p-0"><X size={18}/></button>
      </div>
      {loading && !data && <p role="status" className="mt-4">Checking your connections…</p>}
      {error || (data && (source ? !meta : !question)) ? <div role="alert" className="mt-4">
        {cantRead ? 'This source or its agent access is no longer available.' : 'Couldn’t check your connections.'}{' '}
        <button type="button" onClick={reload} className="set-btn min-h-11">Retry</button>
      </div> : data && (empty ? <p className="mt-4" role="status">No searchable sources yet. Check the sources in this notebook and try again once one is ready.</p> : <>
        {source && (practice || canSearch || searching) && !tracking &&
          <SourceMode mode={searching ? 'search' : quiz ? 'quiz' : mode === 'watch' ? 'watch' : 'ask'} change={chooseMode}
            search={canSearch || searching || mode === 'watch'} practice={practice}/>}
        {source && mode === 'watch' ? <WatchSources key={source.kind + source.id} spaceId={spaceId} selected={[source]}
          options={local} loading={loading} reload={reload}/> : source && searching ? <SearchSelection spaceId={spaceId} selected={[source]} options={local}
          query={keywords} setQuery={setKeywords} loading={loading} reload={reload} onTracking={setTracking}/> : <>
        {source ? canAssign ? <QuestionAssignment spaceId={spaceId} agents={agents} sources={[source]}
          instructions={sourceQuestion(meta, answer, topic, true)} loading={loading} reload={reload} onTracking={setTracking}
          summary={answer + ' · ' + (topic.trim() || 'Main points of this ' + source.kind)}>
          {details}
        </QuestionAssignment> : details
          : <>
            {!tracking && <section aria-label="Learning preview" className="my-4">
              <LearningStepLink result={data.preview} spaceId={spaceId} scenic/>
              <p className="mt-2 text-set-dim">This preview stays in SET. For procedure checks and recurring training, open{' '}
                <Link to={base + '/tasks'} className="font-medium underline">My Tasks</Link>.</p>
            </section>}
            {priority && (canRank || tracking) && <div className="border-t border-set-border pb-2">
              {priority.agents.length || tracking ? <QuestionAssignment priority spaceId={spaceId}
                agents={priority.agents} preferred={priority.agents.find(a => a.native)?.id}
                loading={loading} reload={reload} onTracking={setTracking}/> : <>
                  <h3 className="mt-4 font-semibold">Prioritize my tasks</h3>
                  <ConnectForTask spaceId={spaceId} loading={loading} reload={reload} setup={priority.setup}
                    canConnect={priority.canConnect} task={{ tool: 'list_my_tasks' }}/>
                </>}
            </div>}
          </>}
        {source && quiz && <SourcePractice spaceId={spaceId} sources={[source]} topic={terms} loading={loading}/>}
        <Alternatives hidden={tracking}>
        {Alternatives === 'details' && <summary className="min-h-11 cursor-pointer py-3 font-medium">Other ways to ask</summary>}
        {source ? <>
          {data.mcp === 'enabled' && !canAssign && <p className="mb-2 text-set-dim">
            {connected ? <>Paste into <strong className="text-set-text">{data.clients.join(' or ')}</strong> using its {workspace} connection. </> : null}
            The copy includes your question, instructions and the {source.kind} ID. Your agent keeps its existing access.
          </p>}
          {quiz && source.kind === 'notebook' && !topic.trim() && <p className="mb-2 text-set-dim">Enter keywords to ask about a notebook in another app.</p>}
          <SourcePrompt key={question} question={question ?? ''} canCopy={data.mcp === 'enabled'}/>
        </> : (ready || connected) && data.question && <>
          <h3 className="font-semibold">Your question</h3>
          <Snippet key={data.question} value={data.question} label="Copy question"/>
        </>}
        {data.copilot !== 'denied' && <section aria-label="SET Copilot">
          {ready ? <>
            <p className="mt-4 text-set-dim">{data.copilot === 'personal' ? 'Your personal Copilot' : 'Your workspace Copilot'} receives this question in the current chat{source?.kind === 'page' ? ' with page context' : source ? ' with notebook and source names' : ''}.</p>
            <button type="button" className="set-btn-primary mt-2 inline-flex min-h-11 items-center gap-2"
              disabled={!question || !!busy || loading} onClick={send}>
              <Send size={15} aria-hidden/>Send to Copilot
            </button>
            {busy && <p role="status" className="mt-1">Finish the current Copilot session first.</p>}
            {unavailable && <p role="alert" className="mt-1">Copilot isn’t ready. Try again or copy the question.</p>}
          </> : <Link {...setup} to={base + '/settings?tab=providers'} className="inline-flex min-h-11 items-center gap-2 font-semibold hover:underline">
            <Bot size={17} aria-hidden/>{data.copilot === 'setup' ? 'Set up Copilot' : 'Check Copilot setup'} <SetupIcon size={15} aria-hidden/>
          </Link>}
        </section>}
        {data.mcp === 'enabled' && <section aria-label="Connected agents" className={ready ? 'mt-4 border-t border-set-border pt-4' : ''}>
          {connected || canAssign || priority && !priority.canConnect ? <>
            {!source && connected && <><h3 className="font-semibold">Use a connected agent</h3>
            <p className="mt-1 text-set-dim">Paste into {data.clients.join(' or ')} using its {workspace} connection. Existing permissions apply.</p></>}
            <Link {...setup} to={base + '/settings?tab=mcp&connect=access'} className="inline-flex min-h-11 items-center gap-2 font-medium hover:underline">Review access <SetupIcon size={15} aria-hidden/></Link>
          </> : <Link {...setup} to={base + '/settings?tab=mcp'} className="inline-flex min-h-11 items-center gap-2 font-semibold hover:underline">
            <Plug size={16} aria-hidden/>Connect an agent with MCP <SetupIcon size={15} aria-hidden/>
          </Link>}
        </section>}
        {source && ((!connected && data.mcp === 'enabled') || (!ready && data.copilot !== 'denied')) &&
          <p className="mt-1 text-xs text-set-dim">Setup opens in a new tab. Return here to keep your question.</p>}
        </Alternatives>
        </>}
      </>)}
    </div>
  </dialog>;
}
