import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Trash2, ZoomIn, ZoomOut } from 'lucide-react';
import { api } from '../lib/api';
import { useApiResource } from '../lib/useApiResource';
import { useApp } from '../stores/app';
import { confirmDialog } from '../components/Confirm';
import ListFilter from '../components/ListFilter';
import WorkspaceDialog from '../components/WorkspaceDialog';

type Capture = {
  id: string; url: string; action: string; window_title: string | null;
  width: number | null; height: number | null; created_at: string;
};

function metadata(item: Capture) {
  const action = item.action.replace(/^act:/, '');
  return action.charAt(0).toUpperCase() + action.slice(1) + ' · ' +
    new Date(item.created_at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

export default function CapturesView() {
  const { spaceId } = useParams();
  return spaceId ? <History key={spaceId} spaceId={spaceId} /> : null;
}

function History({ spaceId }: { spaceId: string }) {
  const space = useApp(s => s.currentSpaceId === spaceId ? s.spaces.find(item => item.id === spaceId) : undefined);
  const manage = space?.role === 'owner' || !!space?.permissions?.includes('companion');
  const path = '/spaces/' + spaceId + '/companion/captures';
  const { data, loading, error, reload, update } = useApiResource<{ captures: Capture[] }>(space ? path + '?limit=120' : null);
  const [filter, setFilter] = useState('');
  const [selection, select] = useState<string>();
  const [zoomed, zoom] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [unavailable, setUnavailable] = useState(false);
  const captures = data?.captures ?? [];
  const query = filter.trim().toLowerCase();
  const visible = captures.filter(c => [c.window_title, c.action].join(' ').toLowerCase().includes(query));
  const index = visible.findIndex(c => c.id === selection);
  const selected = visible[index];

  function show(item?: Capture) {
    setProblem('');
    setUnavailable(false);
    zoom(false);
    select(item?.id);
  }

  async function remove() {
    if (!manage || !selected || busy || !await confirmDialog({
      title: 'Delete this capture?', body: 'This permanently removes the image from the workspace history.',
      confirmLabel: 'Delete capture', danger: true,
    })) return;
    setBusy(true);
    try {
      await api.del(path + '/' + selected.id);
      update(prev => ({ captures: prev.captures.filter(c => c.id !== selected.id) }));
      show();
    } catch {
      setProblem('Couldn’t confirm deletion. Refresh the history before trying again.');
      reload();
    } finally { setBusy(false); }
  }

  return <div className="set-view !max-w-[68rem]">
    <h1 className="set-display mb-4 text-[2rem] min-[360px]:text-4xl sm:text-[2.625rem]">Capture history</h1>
    <p className="mb-5 text-sm leading-relaxed text-set-dim">
      Copilot can only act on visible windows. Input requires <code className="text-set-text">SET_ALLOW_INPUT=1</code> on the companion.
      {' '}<Link className="text-set-accent underline underline-offset-2" to={'/app/space/' + spaceId + '/settings?tab=companion'}>Companion settings</Link>
    </p>
    {error && <p role="alert" className="text-sm text-set-err">Couldn’t load capture history.{' '}
      <button className="min-h-11 underline" onClick={reload}>Retry</button></p>}
    {loading && !data && <p role="status" className="text-sm text-set-dim">Loading captures…</p>}
    {data && !error && !captures.length && <p role="status" className="border-t border-set-border py-6 text-sm text-set-dim">No captures yet.</p>}
    {!!captures.length && <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
      <div className="flex min-w-0 flex-1 basis-48 sm:max-w-sm">
        <ListFilter label="Find a window or action" value={filter} change={setFilter} />
      </div>
      <span role="status" className="text-sm tabular-nums text-set-dim">
        {query ? visible.length + ' of ' + captures.length : captures.length + (captures.length === 1 ? ' capture' : ' captures')}
      </span>
    </div>}
    {!!captures.length && !visible.length && <p className="border-t border-set-border py-5 text-sm text-set-dim">No matching captures.</p>}
    <div className="grid gap-x-5 gap-y-6 min-[480px]:grid-cols-2 lg:grid-cols-3">
      {visible.map(item => <button key={item.id} aria-haspopup="dialog" className="group min-w-0 rounded-lg text-left"
        onClick={e => { e.currentTarget.focus(); show(item); }}>
        <img src={item.url} alt="" loading="lazy"
          className="aspect-video w-full rounded-lg border border-set-border bg-set-panel2 object-cover object-top group-hover:border-set-accent" />
        <span className="mt-2 block truncate text-sm font-medium">{item.window_title || 'Window'}</span>
        <time className="mt-1 block text-xs text-set-dim" dateTime={item.created_at}>{metadata(item)}</time>
      </button>)}
    </div>
    {selected && <WorkspaceDialog title={selected.window_title || 'Window'} close={() => show()} busy={busy} wide>
      <p className="mb-3 text-sm text-set-dim" aria-live="polite">{metadata(selected)}
        {!!selected.width && !!selected.height && ' · ' + selected.width + ' × ' + selected.height}
      </p>
      {unavailable ? <p role="alert" className="py-4 text-sm">Couldn’t load this image.{' '}
        <button className="min-h-11 underline" onClick={() => setUnavailable(false)}>Retry</button></p>
        : <div key={selected.id} className="max-h-[55dvh] overflow-auto rounded-lg border border-set-border bg-set-bg"
          role="region" aria-label="Captured window" tabIndex={zoomed ? 0 : undefined}>
          <img alt={selected.window_title || 'Captured window'} src={selected.url} onError={() => setUnavailable(true)}
            className={zoomed ? 'max-w-none' : 'mx-auto max-h-[55dvh] max-w-full object-contain'} />
        </div>}
      {problem && <p className="mt-3 text-sm text-set-err" role="alert">{problem}</p>}
      <div className="mt-2 flex flex-wrap items-center gap-1">
        <button className="set-btn-ghost grid size-11 place-items-center p-0" aria-label="Previous capture"
          disabled={busy || !index} onClick={() => show(visible[index - 1])}><ChevronLeft size={18} aria-hidden /></button>
        <span className="text-sm tabular-nums text-set-dim">{index + 1} / {visible.length}</span>
        <button className="set-btn-ghost grid size-11 place-items-center p-0" aria-label="Next capture"
          disabled={busy || index === visible.length - 1} onClick={() => show(visible[index + 1])}><ChevronRight size={18} aria-hidden /></button>
        <button className="set-btn-ghost ml-auto grid size-11 place-items-center p-0" disabled={unavailable}
          aria-label={zoomed ? 'Fit image' : 'Actual size'} title={zoomed ? 'Fit image' : 'Actual size'} onClick={() => zoom(!zoomed)}>
          {zoomed ? <ZoomOut size={18} aria-hidden /> : <ZoomIn size={18} aria-hidden />}
        </button>
        {manage && <button className="set-btn-ghost grid size-11 place-items-center p-0 text-set-err"
          title="Delete capture" aria-label="Delete capture" disabled={busy} onClick={remove}><Trash2 size={17} aria-hidden /></button>}
      </div>
    </WorkspaceDialog>}
  </div>;
}
