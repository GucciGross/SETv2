import { useId, useState, type MutableRefObject } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown, Play, Puzzle, ExternalLink, X } from 'lucide-react';
import { api } from '../../lib/api';
import { activityApi, placementQuery, studioPath, type ActivityList, type Placement } from './api';
import { GameBuilder } from './TrainingGame';
import { SourceCards, type NotebookSource } from './SourceCards';
import { useApiResource } from '../../lib/useApiResource';
import { NewActivity } from './NewActivity';
import { useActivitySearch } from './useActivitySearch';
import H5PFrame from './H5PFrame';

/** Reuse the same activity in a page, notebook or path without copying its content. */
type CollectionProps = { spaceId: string; placement: Placement; sources?: NotebookSource[]; leaveWarning?: MutableRefObject<string> };
export default function H5PCollection(props: CollectionProps) {
  return <Collection key={props.spaceId + ':' + placementQuery(props.placement)} {...props} />;
}

function Collection({ spaceId, placement, sources, leaveWarning }: CollectionProps) {
  const heading = useId();
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const [building, setBuilding] = useState(false);
  const [picker, setPicker] = useState(false);
  const [adding, setAdding] = useState(false);
  const page = placement.kind === 'page';
  const [search, setSearch] = useState(''), [selected, setSelected] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [offset, setOffset] = useState(0);
  const list = useApiResource<ActivityList>(`/spaces/${spaceId}/h5p/activities?${placementQuery(placement)}&offset=${offset}`);
  const makingCards = building && placement.kind !== 'path';
  const data = list.error ? undefined : list.data;
  const options = useActivitySearch(spaceId, picker && !!data?.canEdit, search);
  const choices = options.data?.activities ?? [];
  function load() {
    setOpen(null);
    if (offset) setOffset(0);
    else list.reload();
  }
  // A page is already the destination. Keep the empty state in the
  // notebook's Interactive tab and in the path's activity slot.
  if (placement.kind === 'page' && !offset && data?.total === 0 && !data.canEdit && !error && !list.loading) return null;
  const act = async (operation: () => Promise<void>) => { setBusy(true); setError(''); try { await operation(); } catch (reason: any) { setError(reason.message); } finally { setBusy(false); } };
  return <section aria-labelledby={heading} className="mt-6 border-t border-set-border pt-4 min-w-0">
    <div className="relative flex flex-wrap items-center justify-between gap-2 mb-3">
      <h2 id={heading} className={page && !data?.total && !makingCards ? 'sr-only' : 'flex items-center gap-2 text-sm font-semibold'}>
        <Puzzle size={16} aria-hidden/> {makingCards ? 'Make recall cards' : 'Interactive activities'}
      </h2>
      {page && data?.canEdit && !makingCards &&
        <button type="button" className="inline-flex min-h-11 items-center gap-2 text-sm text-set-dim hover:text-set-text"
          aria-expanded={adding} aria-controls={heading + '-actions'} disabled={busy}
          onClick={() => { setPicker(false); setAdding(!adding); }}>
          {!data.total && <Puzzle size={15} aria-hidden/>} Add activity
          <ChevronDown size={14} className={adding ? 'rotate-180' : ''} aria-hidden/>
        </button>}
      {data?.canEdit && !makingCards && <div id={heading + '-actions'}
        className={page && !adding ? 'hidden' : 'flex flex-wrap gap-2' + (page ? ' w-full' : '')}>
        <button type="button" aria-expanded={building} className="set-btn min-h-11 text-sm" disabled={busy}
          onClick={() => { setPicker(false); setBuilding(!building); }}>{placement.kind === 'path' ? 'Make a game' : 'Make recall cards'}</button>
        <button type="button" className="set-btn min-h-11 text-sm" disabled={busy} aria-expanded={picker}
          onClick={() => { setBuilding(false); setPicker(v => !v); setSelected(''); setSearch(''); setError(''); }}>Attach existing</button>
        <NewActivity spaceId={spaceId} placement={placement} disabled={busy} />
      </div>}
    </div>
    {list.error && <p role="alert" className="mb-2 text-sm">Couldn’t load activities.
      <button type="button" className="ml-2 min-h-11 underline" onClick={list.reload}>Retry</button></p>}
    {error && <p role="alert" className="mb-2 break-words text-sm text-set-warn">{error}</p>}
    {building && data?.canEdit && placement.kind === 'path' && <GameBuilder key={placement.id} spaceId={spaceId} pathId={placement.id} onCancel={() => setBuilding(false)} />}
    {makingCards && data?.canEdit && leaveWarning && <SourceCards leaveWarning={leaveWarning} key={placement.id} spaceId={spaceId} placement={placement}
      sources={sources} onCancel={() => setBuilding(false)} />}
    {picker && data?.canEdit && <form className="set-card mb-3 space-y-2 p-3" onSubmit={e => {
      e.preventDefault();
      if (busy || !selected || !choices.some(item => item.id === selected)) return;
      void act(async () => {
        await api.put(activityApi(selected, '/placements'), placement);
        setPicker(false);
        setAdding(false);
        setSelected('');
        load();
      });
    }}>
      <label className="block text-sm">Search workspace activities
        <input type="search" maxLength={100} className="set-input mt-1 min-h-11 w-full" value={search}
          onChange={e => { setSearch(e.target.value); setSelected(''); }} />
      </label>
      {options.error ? <p role="alert" className="text-sm">Couldn’t search activities.
        <button type="button" className="ml-2 min-h-11 underline" onClick={options.reload}>Retry</button></p>
        : options.loading ? <p role="status" className="text-sm text-set-dim">Loading activities…</p>
        : choices.length ? <>
          <label className="block text-sm">Choose activity
            <select className="set-input mt-1 min-h-11 w-full" value={selected} onChange={e => setSelected(e.target.value)}>
              <option value="">Select an activity</option>
              {choices.map(a => <option key={a.id} value={a.id}>{a.title}{a.publishedRevision ? '' : ' (draft)'}</option>)}
            </select>
          </label>
          <button className="set-btn-primary min-h-11 text-sm" disabled={!selected || busy}>Attach activity</button>
        </> : <p role="status" className="text-sm">{search ? 'No matching activities.' : 'No activities in this workspace yet.'}</p>}
    </form>}
    {list.loading && <p role="status" className="text-sm text-set-dim">Loading activities…</p>}
    {placement.kind !== 'page' && data && !building && !picker && data.total === 0 && !list.loading && <p className="text-sm text-set-dim">
      {data.canEdit ? 'No activities attached.' : 'No published activities here yet.'}
    </p>}
    <div className="space-y-3">{data?.activities.map((activity) => <article key={activity.id} className="set-card p-3 min-w-0">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <div className="min-w-0 flex-1 basis-44 break-words">
          <h3 className="font-medium text-sm" id={heading + activity.id}>{activity.title}</h3>
          {activity.canEdit && <span className="text-xs text-set-dim">{activity.publishedRevision ? 'Published' : 'Draft'}</span>}
        </div>
        {(activity.publishedRevision || (activity.canEdit && activity.draftRevision > 0)) && <button
          className="set-btn min-h-11 text-sm inline-flex items-center gap-1.5" aria-expanded={open === activity.id}
          aria-describedby={heading + activity.id} onClick={() => setOpen(open === activity.id ? null : activity.id)}>
          {open === activity.id ? <X size={14} aria-hidden/> : <Play size={14} aria-hidden/>}{open === activity.id ? 'Close' : activity.publishedRevision ? 'Play' : 'Preview'}</button>}
        <Link className="set-btn-ghost min-h-11 text-sm inline-flex items-center gap-1.5"
          aria-describedby={heading + activity.id} to={studioPath(spaceId, activity.id)}>
          <ExternalLink size={14} aria-hidden/>{activity.canEdit ? 'Studio' : 'Open activity'}
        </Link>
        {activity.canEdit && <button className="set-btn-ghost grid size-11 place-items-center" aria-label={`Remove ${activity.title} from this ${placement.kind}`} disabled={busy} onClick={() => void act(async () => { await api.post(activityApi(activity.id, '/placements/remove'), placement); load(); })}><X size={14} /></button>}
      </div>
      {open === activity.id && <div className="mt-3"><H5PFrame activity={activity} mode={activity.publishedRevision ? 'play' : 'preview'} /></div>}
    </article>)}</div>
    {data && (data.total > 40 || offset > 0) && <div className="flex gap-3 items-center mt-3 text-xs"><button className="set-btn" disabled={offset === 0} onClick={() => { setOpen(null); setOffset(Math.max(0, offset - 40)); }}>Previous</button><span>{data.total > 0 && `${offset + 1}–${Math.min(offset + 40, data.total)} of ${data.total}`}</span><button className="set-btn" disabled={offset + 40 >= data.total} onClick={() => { setOpen(null); setOffset(offset + 40); }}>Next</button></div>}
  </section>;
}
