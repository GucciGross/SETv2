import { useState } from 'react';
import { ChevronDown, Download, Radio } from 'lucide-react';
import { api, ApiError } from '../../lib/api';
import { useApp } from '../../stores/app';
import { activeBot } from '../../lib/botLooks';
import { ProviderChoice } from './BackgroundSetup';
import type { Background, Connection, Pickup } from './MyAccess';
import Snippet from './Snippet';
import './pickup.css';

// Show only confirmed server pickup or recent listener activity.
function Station({ live }: { live: boolean }) {
  const bot = useApp(activeBot);
  return <svg viewBox="0 0 46 36" className="set-station" data-live={live} data-motion={bot.animate !== false}
    shapeRendering="crispEdges" aria-hidden>
    <path fill="currentColor" opacity=".2" d="M2 32h42v2H2zM6 30h34v2H6z"/>
    <path fill="#292447" d="M8 22h9v-3h4v-8h4v8h4v3h9v2h2v8H6v-8h2z"/>
    <path fill="#8782e3" d="M8 24h30v6H8zM19 21h8v3h-8z"/>
    <path fill="#c5bdff" d="M8 24h30v2H8zM22 11h2v11h-2z"/>
    <path fill="#43376f" d="M10 26h13v3H10zM26 26h10v3H26z"/>
    <path fill="var(--beacon)" d="M11 26h3v2h-3zM16 26h3v2h-3zM30 26h5v2h-5z"/>
    <path fill="#403662" d="M20 6h6v2h2v6h-2v2h-6v-2h-2V8h2z"/>
    <path fill="var(--beacon)" d="M21 8h4v2h1v2h-1v2h-4v-2h-1v-2h1z"/>
    <path fill="#fff5d2" d="M21 9h2v2h-2z"/>
    <g fill="currentColor">
      <path className="set-station-near" d="M15 6h2v2h-2v6h2v2h-2v-2h-2V8h2zM29 6h2v2h2v6h-2v2h-2v-2h2V8h-2z"/>
      <path className="set-station-far" d="M12 2h2v2h-2v2h-2v10h2v2h2v2h-2v-2h-2v-2H8V6h2V4h2zM32 2h2v2h2v2h2v10h-2v2h-2v2h-2v-2h2v-2h2V6h-2V4h-2z"/>
    </g>
  </svg>;
}

export function BackgroundConsent({ replacing, task }: {
  replacing: boolean; task?: { agentName?: string; agentId: string };
}) {
  return <>
    <h3 className="flex items-center gap-2 text-lg font-semibold">
      <Station live={false}/>Background replies
    </h3>
    {task ? <p className="mt-2">SET runs this and future built-in tasks even when{' '}
      <bdi className="font-medium">{task.agentName || 'this app'}</bdi> · <code className="text-xs" title={task.agentId}>{task.agentId.slice(0, 8)}</code> is closed.
      The app can read its assignments and replies.</p> :
      <p className="mt-2">SET can run built-in tasks while your app is closed. This app can read its assignments and replies.</p>}
    <p className="mt-2 text-set-dim">App permissions stay the same. Custom AI replies stay off.</p>
    {replacing && <p className="mt-3 text-set-warn">{task
      ? 'This replaces the desktop listener. Other queued tasks need manual pickup.'
      : 'Switching from the desktop listener leaves queued work for manual pickup.'} Work in progress can finish.</p>}
  </>;
}

export function PickupChoice({ pickup, manual, onChange, disabled }: {
  pickup: Pickup; manual: boolean; onChange: (manual: boolean) => void; disabled?: boolean;
}) {
  return <label className="flex min-h-11 cursor-pointer items-center gap-2">
    <input type="checkbox" className="size-4 shrink-0 accent-set-accent" checked={!manual}
      disabled={disabled} onChange={e => onChange(!e.target.checked)}/>
    <span>{pickup.mode === 'set' ? 'Run in SET' : 'Use automatic pickup'}
      {!manual && !pickup.mode && !pickup.listening &&
        <span className="block text-set-dim">Starts when the listener connects.</span>}</span>
  </label>;
}

function Listener({ id, live }: { id: string; live: boolean }) {
  return <details open={!live}>
    <summary className="min-h-11 cursor-pointer py-2 font-medium">Start the listener</summary>
    <p>Use Node 22 on the computer where Codex CLI is connected to SET.</p>
    <a className="inline-flex min-h-11 items-center gap-2 font-medium text-set-accent hover:underline"
      href="/set-pickup.mjs" download="set-pickup.mjs">
      <Download size={15} aria-hidden/>Download listener
    </a>
    <p>Run this in the download folder. Keep the terminal open.</p>
    <Snippet label="Copy start command" value={'node set-pickup.mjs --agent ' + id}/>
    <a href="/SET-AGENT.md#automatic-pickup" className="inline-flex min-h-11 items-center text-set-accent hover:underline"
      target="_blank" rel="noreferrer">Other MCP clients</a>
  </details>;
}

export default function AutomaticPickup({ agent, spaceId, background, saved, open, expand, reviewOnly, pending, reload }: {
  agent: Pick<Connection, 'id' | 'pickup' | 'canPickUp' | 'native'>; spaceId: string; background?: Background | null; saved: (pickup: Pickup | null) => void;
  pending?: (busy: boolean) => void; reload?: () => void;
} & (
  | { reviewOnly: true; open?: never; expand?: never }
  | { reviewOnly?: false; open: boolean; expand: (value: boolean) => void }
)) {
  const { pickup } = agent;
  const hosted = pickup?.mode === 'set';
  const [choice, choose] = useState<string | undefined>(!reviewOnly && pickup?.provider ? background?.provider?.id : undefined);
  const [busy, lock] = useState(false);
  const [error, warn] = useState('');
  const live = !!(agent.canPickUp && (hosted || pickup?.listening));
  const changed = !!choice && choice !== background?.provider?.id;
  if (!agent.canPickUp && !pickup) return null;

  async function change(mode: 'set' | 'client' | 'off') {
    if (busy || useApp.getState().currentSpaceId !== spaceId) return;
    lock(true);
    pending?.(true);
    warn('');
    try {
      const body = reviewOnly || background ? { enabled: mode !== 'off', previous: pickup?.id ?? null,
        mode: mode === 'set' ? 'set' : 'client', providerConfirmation: !reviewOnly && mode === 'set' ? choice : undefined } : { enabled: mode !== 'off' };
      const result = await api.post<{ pickup: Pickup | null }>('/spaces/' + spaceId + '/mcp/mine/' + agent.id + '/pickup', body);
      saved(result.pickup);
      expand?.(mode === 'client' || (mode === 'off' && !!agent.native));
      if (mode !== 'set') choose(undefined);
    } catch (e) {
      warn(e instanceof ApiError && [403, 404, 409].includes(e.status)
        ? 'Access or pickup changed. Refresh connections to check this agent.'
        : 'Couldn’t confirm the change. Refresh connections before trying again.');
    } finally { lock(false); pending?.(false); }
  }

  if (reviewOnly) return <section aria-label="Automatic pickup" className="mt-4">
    <BackgroundConsent replacing={!!pickup}/>
    <button type="button" disabled={busy} onClick={() => change('set')}
      className="set-btn-primary mt-4 inline-flex min-h-11 items-center gap-2">
      <Radio size={16} aria-hidden/>{busy ? 'Saving…' : 'Run in SET'}
    </button>
    {error && <p role="alert" className="mt-2 text-set-err">{error}{' '}
      {reload && <button type="button" onClick={() => { warn(''); reload(); }}
        className="min-h-11 font-medium underline">Refresh connections</button>}
    </p>}
  </section>;

  const desktop = <>
    <p>Keep the Codex CLI listener running on your computer. Your agent may send instructions and selected sources to its model. Usage limits and fees may apply.</p>
    <button type="button" onClick={() => change('client')} className="set-btn mt-2 inline-flex min-h-11 items-center gap-2">
      <Radio size={16} aria-hidden/>{busy ? 'Saving…' : background ? 'Use desktop listener' : 'Turn on pickup'}
    </button>
  </>;
  return <section aria-label="Automatic pickup" className="mt-3 rounded-xl bg-set-panel2/65">
    <button type="button" id={'pickup-' + agent.id} aria-expanded={open} onClick={() => expand(!open)}
      className="flex min-h-14 w-full items-center gap-3 rounded-xl px-3 py-2 text-left">
      <Station live={live}/>
      <span className="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-4">
        <span className="font-semibold">Automatic pickup</span>
        <span role="status" className={live && !pickup?.review ? 'font-medium text-set-ok' : 'text-set-dim'}>
          {!pickup ? agent.native ? 'Off' : background ? 'Set up in SET' : 'Set up'
            : !agent.canPickUp ? 'Check access' : pickup.review ? 'Review workspace AI'
            : hosted ? 'Runs in SET' : live ? 'Listening' : 'Waiting for listener'}
        </span>
      </span>
      <ChevronDown size={16} aria-hidden className={'shrink-0 ' + (open ? 'rotate-180' : '')}/>
    </button>
    {open && <fieldset disabled={busy} className="mx-3 min-w-0 border-t border-set-border pb-3 pt-3">
      {!agent.canPickUp ? <p>Check Read and reply access, permission checks and assignment tools with an owner.</p> : <>
        {background && <>
          <p>{agent.native ? 'SET runs your assignments on this server.' :
            'SET replies with this connection’s permissions. You can close your desktop app.'}</p>
          <ProviderChoice spaceId={spaceId} agentId={agent.id} {...background} selected={choice} choose={choose}/>
          {pickup?.review && <p role="status">Custom replies are paused. Review the current provider.</p>}
          {changed && <p role="status">Workspace AI changed. <button type="button" className="underline"
            onClick={() => choose(undefined)}>Clear selection</button></p>}
          {(!hosted || !!choice !== !!pickup?.provider || pickup?.review) &&
            <button type="button" disabled={changed} onClick={() => change('set')}
              className="set-btn-primary my-2 inline-flex min-h-11 items-center gap-2">
              <Radio size={16} aria-hidden/>{busy ? 'Saving…' : hosted ? 'Save pickup settings' : 'Run in SET'}
            </button>}
        </>}
        {pickup && !hosted ? <Listener id={agent.id} live={live}/> :
          !agent.native && (background ? <details>
            <summary className="min-h-11 cursor-pointer py-3 text-set-dim">Use a desktop app instead</summary>
            {desktop}
          </details> : desktop)}
      </>}
      {pickup && <>
        <p className="my-2 text-set-dim">{hosted
          ? 'Changing pickup stops watches and queued work. SET discards unfinished replies. Sent requests may still be billed.'
          : 'Changing pickup leaves queued work for manual pickup. Work in progress can finish.'}</p>
        <button type="button" onClick={() => change('off')} className="set-btn inline-flex min-h-11 items-center gap-2">
          {busy ? 'Saving…' : 'Turn off pickup'}
        </button>
      </>}
      {error && <p role="alert" className="mt-2 text-set-err">{error}</p>}
    </fieldset>}
  </section>;
}
