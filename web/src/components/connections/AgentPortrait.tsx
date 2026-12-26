import { useId, useLayoutEffect, useReducer, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Paintbrush, Redo2, Undo2, X } from 'lucide-react';
import { api, ApiError } from '../../lib/api';
import { activeBot, editDraft, lookOf, startDraft, type BotDraft, type MascotMood } from '../../lib/botLooks';
import { useApp } from '../../stores/app';
import { toast } from '../Toast';
import BotWorkbench from '../bot/BotWorkbench';
import BotDownload from '../bot/BotDownload';
import type { Connection, useConnections } from './MyAccess';

type Props = { spaceId: string; agent: Connection; list: ReturnType<typeof useConnections> };
type Saved = NonNullable<Connection['portrait']>;

export default function AgentPortrait(props: Props) {
  const { agent } = props;
  const [open, setOpen] = useState(false);
  const label = agent.name + ' · ' + agent.id.slice(0, 8);
  return <>
    <button type="button" aria-label={'Edit portrait for ' + label} aria-haspopup="dialog"
      className="inline-flex min-h-11 items-center gap-1.5 font-medium text-set-accent hover:underline"
      onClick={() => setOpen(true)}>
      <Paintbrush size={16} aria-hidden/>Portrait
    </button>
    {open && createPortal(<Editor {...props} close={() => setOpen(false)}/>, document.body)}
  </>;
}

function Editor({ agent, spaceId, list, close }: Props & { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  const personal = useApp(activeBot);
  const user = useApp(s => s.user?.id);
  const [base, setBase] = useState(agent.portrait);
  const [match, setMatch] = useState(!base?.look);
  const [history, dispatch] = useReducer(editDraft, { ...personal, ...base?.look }, startDraft);
  const [mood, setMood] = useState<MascotMood>('idle');
  const [download, setDownload] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<'save' | 'conflict' | 'load' | 'gone'>();
  const [note, setNote] = useState('');
  const conflict = error === 'conflict' || error === 'load';
  const bot = match ? startDraft(personal).present : history.present;
  const look = match ? null : lookOf(bot);
  const changed = JSON.stringify(look) !== JSON.stringify(base?.look ? lookOf(base.look) : null);
  const url = '/spaces/' + spaceId + '/mcp/mine';

  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    node.querySelector('h2')?.focus({ preventScroll: true });
    return () => node.close();
  }, []);

  function change(edit: Partial<BotDraft>, group?: string) {
    if (match) {
      dispatch({ load: personal });
      setMatch(false);
    }
    dispatch({ edit, group });
    setNote('');
  }
  function move(action: 'undo' | 'redo') {
    if (busy || match) return;
    dispatch(action);
    setNote('');
  }
  function current() {
    const s = useApp.getState();
    return !!user && s.user?.id === user && s.currentSpaceId === spaceId;
  }
  async function submit() {
    if (busy || !current() || error === 'gone') return;
    setBusy(true);
    try {
      if (conflict) {
        const result = await api.get<{ connections: Connection[] }>(url);
        if (!current()) return;
        const latest = result.connections.find(c => c.id === agent.id);
        if (!latest) { setError('gone'); return; }
        setBase(latest.portrait);
        setMatch(!latest.portrait?.look);
        dispatch({ load: { ...personal, ...latest.portrait?.look } });
        setError(undefined);
        setNote('Latest portrait loaded.');
        list.reload();
        return;
      }
      if ((!changed && !error) || !bot.name.trim()) return;
      const portrait = await api.put<Saved>(url + '/' + agent.id + '/portrait', { revision: base?.revision ?? 0, look });
      if (!current()) return;
      list.update(snapshot => ({ ...snapshot, connections: snapshot.connections.map(c => c.id === agent.id ? { ...c, portrait } : c) }));
      list.reload();
      toast(portrait.look ? 'Portrait saved for ' + agent.name : agent.name + ' now matches your bot', 'ok');
      close();
    } catch (e) {
      setError(e instanceof ApiError && (e.status === 404 || e.status === 403) ? 'gone'
        : conflict ? 'load' : e instanceof ApiError && e.status === 409 ? 'conflict' : 'save');
    } finally { setBusy(false); }
  }

  return <dialog ref={dialog} className="set-onboarding set-card bot-dialog" aria-labelledby={heading}
    onCancel={e => { e.preventDefault(); if (!busy && !download) close(); }}
    onKeyDown={e => {
      e.stopPropagation();
      if (download || e.target instanceof HTMLInputElement || e.altKey || !(e.ctrlKey || e.metaKey)) return;
      const key = e.key.toLowerCase();
      if (key === 'z' || key === 'y') {
        e.preventDefault();
        move(e.shiftKey || key === 'y' ? 'redo' : 'undo');
      }
    }}>
    <form onSubmit={e => { e.preventDefault(); e.stopPropagation(); void submit(); }}>
      <div className="bot-titlebar">
        <h2 id={heading} tabIndex={-1} className="set-display focus:outline-none">Agent portrait</h2>
        <button type="button" className="set-btn-ghost bot-icon" aria-label="Undo" title="Undo"
          onClick={() => move('undo')} disabled={match || !history.past.length || busy}><Undo2 size={18}/></button>
        <button type="button" className="set-btn-ghost bot-icon" aria-label="Redo" title="Redo"
          onClick={() => move('redo')} disabled={match || !history.future.length || busy}><Redo2 size={18}/></button>
        <button type="button" className="set-btn-ghost bot-icon" aria-label="Close portrait editor" title="Close"
          disabled={busy} onClick={close}><X size={20}/></button>
      </div>
      <div className="bot-scope min-h-11">
        <strong className="min-w-0 truncate" title={agent.name}>{agent.name}</strong>
        <code className="select-text text-xs" title={agent.id}>{agent.id.slice(0, 8)}</code>
        <span className="ml-auto shrink-0 text-xs text-set-dim">Only you</span>
      </div>
      <BotWorkbench bot={bot} mood={mood} setMood={setMood} busy={busy} change={change} download={() => setDownload(true)}/>
      <div className="bot-footer">
        {error || !bot.name.trim() ? <p role="alert" className="bot-message text-set-err">
          {error === 'gone' ? 'Connection unavailable. Close the editor and refresh your connections.'
            : error === 'conflict' ? 'Another device changed this portrait. Loading the latest replaces your edits.'
            : error === 'load' ? 'Couldn’t reload the portrait. Check your connection and try again.'
            : !bot.name.trim() ? 'Name this portrait to save it.' : 'Couldn’t confirm the save. Try again.'}
        </p> : <p role="status" className="bot-message text-set-dim">
          {note || (personal.enabled === false ? 'Bot images are hidden. Turn on Show bot to see this portrait.' : '')}
        </p>}
        <div className="bot-toolbar">
          <label className="bot-check mr-auto">
            <input type="checkbox" checked={match} disabled={busy}
              onChange={e => { setNote(''); setMatch(e.target.checked); }}/> Match my bot
          </label>
          <button type="button" className="set-btn hidden min-h-11 sm:block" disabled={busy} onClick={close}>Cancel</button>
          <button type="submit" className="set-btn-primary min-h-11"
            disabled={busy || error === 'gone' || (!conflict && (!bot.name.trim() || !error && !changed))}>
            {conflict ? busy ? 'Loading…' : 'Load latest' : busy ? 'Saving…' : error === 'save' ? 'Try again' : 'Save portrait'}
          </button>
        </div>
      </div>
    </form>
    {download && <BotDownload bot={lookOf(bot)} mood={mood} close={() => setDownload(false)}/>}
  </dialog>;
}
