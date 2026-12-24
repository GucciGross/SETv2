import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Bot, Plug, Send, X } from 'lucide-react';
import { useApp } from '../stores/app';
import { useApiResource } from '../lib/useApiResource';
import { useCopilotInteraction } from './copilot/CopilotDock';
import LearningStepLink from './LearningStepLink';
import Snippet from './connections/Snippet';

interface Options {
  copilot: 'personal' | 'workspace' | 'setup' | 'unknown' | 'denied';
  mcp: 'enabled' | 'disabled' | 'denied';
  clients: string[];
  question: string;
  preview: unknown;
}

export default function AskLearningAgent({ spaceId }: { spaceId: string }) {
  const space = useApp(s => s.currentSpaceId === spaceId ? s.spaces.find(item => item.id === spaceId) : undefined);
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const permissions = space?.permissions;
  if (!space || (space.role !== 'owner' && permissions && !permissions.includes('mcpUse') && !permissions.includes('aiUse'))) return null;

  return <>
    <button type="button" ref={trigger} onClick={() => setOpen(true)} aria-haspopup="dialog"
      className="inline-flex min-h-11 items-center gap-2 text-sm font-medium hover:underline underline-offset-4">
      <Bot size={18} className="text-set-accent" aria-hidden />Ask an agent
    </button>
    {open && <Question key={spaceId} spaceId={spaceId} workspace={space.name}
      trigger={trigger.current} onClose={() => setOpen(false)} />}
  </>;
}

function Question({ spaceId, workspace, trigger, onClose }: {
  spaceId: string; workspace: string; trigger: HTMLButtonElement | null; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { data, error, loading, reload } = useApiResource<Options>('/spaces/' + spaceId + '/mcp/learning');
  const copilot = useCopilotInteraction();
  const [unavailable, setUnavailable] = useState(false);
  const base = '/app/space/' + spaceId;
  const ready = data?.copilot === 'personal' || data?.copilot === 'workspace';
  const busy = copilot?.sending || (copilot && copilot.state !== 'idle');
  const connected = data?.mcp === 'enabled' && data.clients?.length > 0;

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

  function send() {
    if (!data?.question || !ready || loading || error || busy || spaceId !== useApp.getState().currentSpaceId) return;
    // A native modal keeps the underlying Copilot launcher inert.
    dialog.current?.close();
    if (copilot?.sendPrompt(data.question, trigger ?? undefined)) onClose();
    else {
      dialog.current?.showModal();
      setUnavailable(true);
    }
  }

  return <dialog ref={dialog} className="set-onboarding set-card m-auto max-h-[calc(100dvh-1.5rem)] w-[min(34rem,calc(100%-1.5rem))] max-w-none overflow-y-auto overscroll-contain p-0 text-left text-set-text backdrop:bg-black/60"
    aria-labelledby="ask-learning" onKeyDown={e => e.stopPropagation()} onCancel={onClose}
    onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
    <div className="min-w-0 p-4 text-sm leading-relaxed [overflow-wrap:anywhere] sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="mb-1 flex items-center gap-2 font-medium text-set-accent"><Bot size={18} aria-hidden/>{workspace}</p>
          <h2 id="ask-learning" tabIndex={-1} className="set-display text-2xl focus:outline-none">What should I learn next?</h2>
        </div>
        <button type="button" aria-label="Close question" onClick={onClose} className="set-btn-ghost -mr-2 -mt-2 grid size-11 shrink-0 place-items-center p-0"><X size={18}/></button>
      </div>
      {loading && !data && <p role="status" className="mt-4">Checking your connections…</p>}
      {error || (data && !data.question) ? <div role="alert" className="mt-4">
        Couldn’t check your connections. <button type="button" onClick={reload} className="set-btn min-h-11">Retry</button>
      </div> : data && <>
        <section aria-label="Learning preview" className="my-4 border-y border-set-border py-3">
          <p className="font-semibold">What the learning tool can return</p>
          <LearningStepLink result={data.preview} spaceId={spaceId} />
          <p className="mt-1 text-set-dim">Previewing this step keeps it in SET. For procedure checks and recurring training, open{' '}
            <Link to={base + '/tasks'} className="font-medium underline">My Tasks</Link>.</p>
        </section>
        {(ready || connected) && <>
          <h3 className="font-semibold">Your question</h3>
          <Snippet key={data.question} value={data.question} label="Copy question"/>
        </>}
        {data.copilot !== 'denied' && <section aria-label="SET Copilot">
          {ready ? <>
            <p className="mt-4 text-set-dim">{data.copilot === 'personal' ? 'Your personal Copilot' : 'Your workspace Copilot'} receives this question in the current chat.</p>
            <button type="button" className="set-btn-primary mt-2 inline-flex min-h-11 items-center gap-2"
              disabled={!!busy || loading} onClick={send}>
              <Send size={15} aria-hidden/>Send to Copilot
            </button>
            {busy && <p role="status" className="mt-1">Finish the current Copilot session first.</p>}
            {unavailable && <p role="alert" className="mt-1">Copilot isn’t ready. Try again or copy the question.</p>}
          </> : <Link to={base + '/settings?tab=providers'} className="inline-flex min-h-11 items-center gap-2 font-semibold hover:underline">
            <Bot size={17} aria-hidden/>{data.copilot === 'setup' ? 'Set up Copilot' : 'Check Copilot setup'} <ArrowRight size={15} aria-hidden/>
          </Link>}
        </section>}
        {data.mcp === 'enabled' && <section aria-label="Connected agents" className={ready ? 'mt-4 border-t border-set-border pt-4' : ''}>
          {connected ? <>
            <h3 className="font-semibold">Use a connected agent</h3>
            <p className="mt-1 text-set-dim">Copy the question into {data.clients.join(' or ')}. Choose the SET connection for {workspace}. The app can read the result using its existing permissions.</p>
            <Link to={base + '/settings?tab=mcp&connect=access'} className="inline-flex min-h-11 items-center gap-2 font-medium hover:underline">Review access <ArrowRight size={15} aria-hidden/></Link>
          </> : <Link to={base + '/settings?tab=mcp'} className="inline-flex min-h-11 items-center gap-2 font-semibold hover:underline">
            <Plug size={16} aria-hidden/>Connect an agent with MCP <ArrowRight size={15} aria-hidden/>
          </Link>}
        </section>}
        {!ready && !connected && <p className="mt-2 text-set-dim">You can keep learning in SET without connecting an agent.</p>}
      </>}
    </div>
  </dialog>;
}
