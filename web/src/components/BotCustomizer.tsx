import { useLayoutEffect, useReducer, useRef, useState } from 'react';
import {
  ChevronLeft, ChevronRight, Dices, Download, Heart, Pencil, Redo2, RotateCcw, Shuffle, Undo2, X,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useApp, type User } from '../stores/app';
import {
  DEFAULT_MASCOT, editDraft, lookOf, maxLooks, moods, randomLook, randomName, scenes, startDraft,
  type BotAction, type BotDraft, type MascotConfig, type MascotMood,
} from '../lib/botLooks';
import Mascot from './Mascot';
import { toast } from './Toast';
import { BotOptions, label } from './bot/BotOptions';
import { Portrait } from './bot/Portrait';
import BotDownload from './bot/BotDownload';
import './bot/customizer.css';

export function customizeBot() {
  window.dispatchEvent(new Event('set:customize-bot'));
}

/** Home and Copilot stay quiet when hidden. The guide always offers a way back. */
export function BotButton({ size = 40, mood, label = 'Customize bot' }: {
  size?: number; mood?: MascotMood; label?: string;
}) {
  const config = useApp(s => s.user?.mascot) ?? DEFAULT_MASCOT;
  if (config.enabled === false) return null;
  return <button type="button" aria-haspopup="dialog" aria-label={label} title="Customize bot"
    onClick={customizeBot} className="group inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-2 rounded-xl text-sm font-medium text-set-dim hover:bg-set-panel2 hover:text-set-text">
    <span className="relative inline-grid place-items-center" aria-hidden>
      <Mascot config={config} size={size} mood={mood} />
      <span className="absolute -bottom-0.5 -right-1 grid size-[18px] place-items-center rounded-full border border-set-border bg-set-panel text-set-text group-hover:text-set-accent">
        <Pencil size={10} strokeWidth={2.2} />
      </span>
    </span>
  </button>;
}

export function BotDialog({ user, close }: { user: User; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const workbench = useRef<HTMLDivElement>(null);
  const [history, dispatch] = useReducer(editDraft, user.mascot, startDraft);
  const bot = history.present;
  const [mood, setMood] = useState<MascotMood>('idle');
  const [locked, setLocked] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<'save' | 'conflict' | 'load'>();
  const [note, setNote] = useState('');
  const version = useRef(user.mascot?.revision ?? 0);
  const current = lookOf(bot);
  const keptAt = bot.looks.findIndex(l => JSON.stringify(l) === JSON.stringify(current));
  const conflict = error === 'conflict' || error === 'load';
  const name = current.name;
  const scene = scenes.indexOf(bot.scene);

  useLayoutEffect(() => {
    if (workbench.current) workbench.current.inert = busy;
  }, [busy]);

  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    el.querySelector('h2')?.focus({ preventScroll: true });
    return () => el.close();
  }, []);

  function edit(action: BotAction) {
    if (busy) return;
    if (!conflict) setError(undefined);
    setNote('');
    dispatch(action);
  }
  function change(patch: Partial<BotDraft>, group?: string) {
    edit({ edit: patch, group });
  }
  function favorite() {
    if (keptAt >= 0) {
      change({ looks: bot.looks.filter((_, i) => i !== keptAt) });
      setNote('Look removed. Undo to bring it back.');
    } else if (bot.looks.length < maxLooks) {
      change({ looks: [current, ...bot.looks] });
      setNote('Added to My looks. Save bot to keep it.');
    } else {
      setNote('My looks is full. Select a saved look and choose Remove look.');
    }
  }

  async function save() {
    if (busy || !name || conflict) return;
    setBusy(true);
    setError(undefined);
    try {
      const { mascot } = await api.put<{ mascot: MascotConfig }>('/users/mascot',
        { ...bot, name, revision: version.current });
      if (useApp.getState().user?.id !== user.id) return;
      useApp.setState(s => ({ user: { ...s.user!, mascot } }));
      close();
      toast(mascot.enabled === false ? 'Bot hidden. Customize it again in the quick guide.' : mascot.name + ' saved', 'ok');
    } catch (e) {
      setError(e instanceof ApiError && e.status === 409 ? 'conflict' : 'save');
    } finally {
      setBusy(false);
    }
  }

  async function loadLatest() {
    setBusy(true);
    try {
      const { user: fresh } = await api.get<{user: User}>('/auth/me');
      if (fresh.id !== user.id || useApp.getState().user?.id !== user.id) return;
      const mascot = fresh.mascot ?? DEFAULT_MASCOT;
      useApp.setState(s => ({ user: { ...s.user!, mascot } }));
      version.current = fresh.mascot?.revision ?? 0;
      dispatch({ load: mascot });
      setError(undefined);
      setNote('Latest design loaded.');
    } catch {
      setError('load');
    } finally {
      setBusy(false);
    }
  }

  return <dialog ref={dialog} aria-labelledby="bot-heading" className="set-onboarding set-card bot-dialog"
    onKeyDown={e => {
      e.stopPropagation();
      if (e.target instanceof HTMLInputElement || e.altKey || !(e.ctrlKey || e.metaKey)) return;
      const key = e.key.toLowerCase();
      if (key === 'z' || key === 'y') {
        e.preventDefault();
        edit(e.shiftKey || key === 'y' ? 'redo' : 'undo');
      }
    }}
    onCancel={e => { e.preventDefault(); if (!busy) close(); }}>
    <form onSubmit={e => { e.preventDefault(); void save(); }}>
      <div className="bot-titlebar">
        <h2 id="bot-heading" tabIndex={-1} className="set-display focus:outline-none">Customize bot</h2>
        <button type="button" aria-label="Undo" title="Undo" disabled={!history.past.length || busy}
          onClick={() => edit('undo')} className="set-btn-ghost bot-icon"><Undo2 size={18}/></button>
        <button type="button" aria-label="Redo" title="Redo" disabled={!history.future.length || busy}
          onClick={() => edit('redo')} className="set-btn-ghost bot-icon"><Redo2 size={18}/></button>
        <button type="button" aria-label="Reset appearance" title="Reset appearance" disabled={busy}
          onClick={() => { change(DEFAULT_MASCOT); setMood('idle'); }}
          className="set-btn-ghost bot-icon"><RotateCcw size={17}/><span className="hidden sm:inline">Reset</span></button>
        <button type="button" aria-label="Close bot editor" title="Close" disabled={busy} onClick={close}
          className="set-btn-ghost bot-icon"><X size={20}/></button>
      </div>
      <div ref={workbench} className="bot-workbench">
        <div className="bot-preview">
          <div className="bot-stage">
            <Portrait bot={{ ...bot, name: name || 'Bot' }} mood={mood}/>
          </div>
          <div className="bot-scenes" role="group" aria-label="Portrait scene">
            <button type="button" aria-label="Previous scene" title="Previous scene" className="set-btn-ghost bot-icon"
              onClick={() => change({scene: scenes[(scene + scenes.length - 1) % scenes.length]})}><ChevronLeft size={18}/></button>
            <span aria-live="polite">{label(bot.scene)}</span>
            <button type="button" aria-label="Next scene" title="Next scene" className="set-btn-ghost bot-icon"
              onClick={() => change({scene: scenes[(scene + 1) % scenes.length]})}><ChevronRight size={18}/></button>
          </div>
          <div className="bot-fields">
            <div>
              <label className="bot-label" htmlFor="bot-name">Name</label>
              <div className="relative">
                <input id="bot-name" value={bot.name} onChange={e => change({ name: e.target.value }, 'name')}
                  maxLength={40} required autoComplete="off" spellCheck={false} aria-invalid={!name}
                  className="set-input min-h-11 min-w-0 pr-10 text-base"/>
                <button type="button" className="set-btn-ghost bot-icon absolute inset-y-0 right-0"
                  title="Random name" aria-label="Random name" onClick={() => change({ name: randomName(name) })}><Dices size={17}/></button>
              </div>
            </div>
            <label className="min-w-0"><span className="bot-label">Preview mood</span>
              <select value={mood} onChange={e => setMood(e.target.value as MascotMood)} className="set-input min-h-11 min-w-0 px-2 text-base sm:text-sm">
                {moods.map(value => <option key={value} value={value}>{label(value)}</option>)}
              </select>
            </label>
          </div>
          <div className="bot-actions">
            <button type="button" aria-label="Randomize" title={locked ? 'Randomize this character' : 'Randomize'}
              className="set-btn bot-icon" onClick={() => { change(randomLook(bot, locked)); setMood('idle'); }}>
              <Shuffle size={16}/><span>Randomize</span>
            </button>
            <button type="button" aria-label={keptAt >= 0 ? 'Remove look' : 'Keep look'} disabled={!name}
              title={keptAt >= 0 ? 'Remove look' : 'Keep look'} aria-pressed={keptAt >= 0} className="set-btn bot-icon"
              onClick={favorite}><Heart size={17} fill={keptAt >= 0 ? 'currentColor' : 'none'}/><span>{keptAt >= 0 ? 'Remove look' : 'Keep look'}</span>
            </button>
            <button type="button" aria-label="Download bot" title="Download bot" aria-haspopup="dialog"
              className="set-btn bot-icon" onClick={() => setDownloading(true)}><Download size={17}/></button>
          </div>
        </div>
        <BotOptions bot={bot} change={change} locked={locked} setLocked={setLocked}/>
      </div>
      <div className="bot-footer">
        {error || !name
          ? <p className="bot-message text-set-err" role="alert">
            {error === 'conflict' ? 'Another device changed your bot. Loading the latest design replaces this draft.'
              : error === 'load' ? 'Couldn’t reload. Check your connection and try again.'
              : !name ? 'Give your bot a name to save it.'
              : 'Couldn’t save your bot. Your changes are still here.'}
          </p>
          : <p className="bot-message text-set-dim" role="status">{note}</p>}
        <div className="bot-toolbar">
          <label className="bot-check">
            <input type="checkbox" disabled={busy} checked={bot.enabled} onChange={e => change({ enabled: e.target.checked })}/> Show bot
          </label>
          <label className="bot-check mr-auto">
            <input type="checkbox" disabled={busy} checked={bot.animate} onChange={e => change({ animate: e.target.checked })}/> Animate
          </label>
          <button type="button" className="set-btn hidden min-h-11 sm:block" disabled={busy} onClick={close}>Cancel</button>
          {conflict
            ? <button type="button" onClick={loadLatest} disabled={busy} className="set-btn-primary min-h-11">{busy ? 'Loading…' : 'Load latest'}</button>
            : <button type="submit" disabled={busy || !name} className="set-btn-primary min-h-11">
              {busy ? 'Saving…' : error ? 'Try again' : 'Save bot'}
            </button>}
        </div>
      </div>
    </form>
    {downloading && <BotDownload bot={current} mood={mood} close={() => setDownloading(false)}/>}
  </dialog>;
}
