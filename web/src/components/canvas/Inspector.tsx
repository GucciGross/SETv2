import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, ExternalLink, LocateFixed, Trash2, Unlink, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { ResourcePicker } from './Tools';
import { SourceTrail } from './SourceTrail';
import { pageUrl } from './model';
import { LinkedNotes } from '../../notes/LinkedNotes';
import { useApiResource } from '../../lib/useApiResource';
import type { ActivityList } from '../h5p/api';
import { clamp, label, putItem, remove, reorder, type Board, type Frame, type Item, type Page } from './model';

function NumberField({ title, value, min, max, save }: {
  title: string; value: number; min: number; max: number; save: (n: number) => void;
}) {
  const [input, set] = useState(String(value));
  useEffect(() => set(String(value)), [value]);
  return <label>{title}<input type="number" className="set-input" min={min} max={max} value={input}
    onChange={e => set(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}
    onBlur={() => {
      const n = input ? clamp(Number(input), min, max) : value;
      set(String(n));
      if (n !== value) save(n);
    }} /></label>;
}

function ActivityPicker({ frame, save, spaceId }: { frame: Frame; save: (f: Frame) => void; spaceId: string }) {
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setQuery(search), 250);
    return () => clearTimeout(timer);
  }, [search]);
  const { data, error, reload, loading } = useApiResource<ActivityList>(
    `/spaces/${spaceId}/h5p/activities?status=published&search=${encodeURIComponent(query)}`);
  return <>
    {!!(search || (data && data.total > data.activities.length)) &&
      <label>Search activities<input className="set-input" type="search" value={search} maxLength={100} onChange={e => setSearch(e.target.value)} /></label>}
    <label>Published H5P activity
      <select className="set-input" value={frame.activityId ?? ''} onChange={e => save({ ...frame, activityId: e.target.value || undefined })}>
        <option value="">{loading ? 'Loading…' : 'None'}</option>
        {frame.activityId && !data?.activities.some(a => a.id === frame.activityId) && <option value={frame.activityId}>Current activity</option>}
        {data?.activities.map(a => <option key={a.id} value={a.id}>{a.title}</option>)}
      </select>
    </label>
    {error && <p role="alert">Could not load activities. <button className="underline" onClick={reload}>Retry</button></p>}
    {data?.total === 0 && <p className="text-set-dim">{query ? 'No matches' : 'Publish an activity in H5P Studio to add one here.'}</p>}
  </>;
}

export function Inspector({ board, pages, selected, spaceId, edit, close, locate, busy, saved }: {
  board: Board; pages: Map<string, Page>; selected: Item | Frame; spaceId: string; busy: boolean; saved:boolean;
  edit: (board: Board) => void; close: () => void; locate: () => void;
}) {
  const { id } = selected;
  const object = 'kind' in selected;
  const list = object ? board.objects : board.frames;
  const index = list.findIndex(o => o.id === id);
  const setFrame = (frame: Frame) => edit({ ...board, frames: board.frames.map(f => f.id === id ? frame : f) });
  const save = (value: Item | Frame) => 'kind' in value ? edit(putItem(board, value)) : setFrame(value);
  const move = (delta: -1 | 1) => edit(object ? { ...board, objects: reorder(board.objects, id, delta) }
    : { ...board, frames: reorder(board.frames, id, delta) });
  const connections = new Map(board.links.filter(e => e.source === id || e.target === id)
    .map(e => [e.source === id ? e.target : e.source, e]));
  const connected = board.objects.filter(o => connections.has(o.id));
  const back = object ? 'Send backward' : 'Move frame earlier';
  const front = object ? 'Bring forward' : 'Move frame later';
  return <fieldset disabled={busy} aria-label="Canvas properties" className="canvas-inspector border-set-border bg-set-panel">
    <div className="flex items-center gap-1">
      <h2 className="flex-1 truncate text-sm font-semibold capitalize">{object ? selected.kind : 'Frame ' + (index + 1)}</h2>
      <button className="set-btn-ghost" disabled={index <= 0} onClick={() => move(-1)} aria-label={back} title={back}><ArrowUp size={16} /></button>
      <button className="set-btn-ghost" disabled={index < 0 || index + 1 === list.length} onClick={() => move(1)} aria-label={front} title={front}><ArrowDown size={16} /></button>
      <button className="set-btn-ghost" onClick={locate} title="Fit selection" aria-label="Fit selection"><LocateFixed size={16} /></button>
      <button className="set-btn-ghost" onClick={close} title="Close properties" aria-label="Close properties"><X size={16} /></button>
    </div>
    {!object && <>
      <label>Frame title<input className="set-input" value={selected.title} maxLength={120} onChange={e => setFrame({ ...selected, title: e.target.value })} /></label>
      <label>Speaker notes <span className="text-set-dim">(shared)</span>
        <textarea rows={3} className="set-input" value={selected.notes} maxLength={4000} onChange={e => setFrame({ ...selected, notes: e.target.value })} /></label>
      <ActivityPicker frame={selected} save={setFrame} spaceId={spaceId} />
    </>}
    {object && selected.kind === 'page' && (pages.has(selected.pageId)
      ? <a className="flex items-center gap-2 text-sm text-set-accent" href={pageUrl(spaceId,pages.get(selected.pageId)!)} target="_blank" rel="noopener noreferrer">
        <ExternalLink size={16} /><span className="truncate">{label(selected, pages)}</span></a>
      : <p>This page is unavailable. Remove the card before saving.</p>)}
    {object&&selected.resource&&<ResourcePicker space={spaceId} item={selected} edit={save}/>}
    <SourceTrail item={selected}/>
    {object && selected.kind === 'stroke' && <>
      <label>Drawing description<textarea className="set-input" rows={2} value={selected.alt} maxLength={300}
        onChange={e=>save({...selected,alt:e.target.value})}/></label>
      <NumberField title="Line width" min={1} max={32} value={selected.weight} save={weight=>save({...selected,weight})}/>
    </>}
    {object && selected.kind === 'image' && <label>Image description<textarea rows={3} className="set-input" maxLength={300} value={selected.alt} onChange={e => save({ ...selected, alt: e.target.value })} /></label>}
    {object && selected.kind === 'text' && <label>Text<textarea className="set-input" rows={4} value={selected.text} maxLength={2000} onChange={e => save({ ...selected, text: e.target.value })} /></label>}
    {object && 'color' in selected && <div className="grid grid-cols-2 gap-3">
      <label>Color<input className="set-input h-10 p-1" type="color" value={selected.color} onChange={e => save({ ...selected, color: e.target.value })} /></label>
      {selected.kind === 'text' && <NumberField title="Text size" value={selected.size} min={12} max={160} save={size => save({ ...selected, size })} />}
    </div>}
    <div className="grid grid-cols-2 gap-3">
      {(['x', 'y'] as const).map(axis => <NumberField key={axis} title={axis.toUpperCase()} min={-1e6} max={1e6}
        value={selected[axis]} save={n => save({ ...selected, [axis]: n })} />)}
      <NumberField title="Width" min={object ? 32 : 160} max={object ? 4096 : 16384} value={selected.width}
        save={width => save({ ...selected, width })} />
      {object && <NumberField title="Height" min={32} max={4096} value={selected.height}
        save={height => save({ ...selected, height })} />}
    </div>
    {object && board.objects.length > 0 && <label>Connect to
      <select className="set-input" value="" onChange={e => edit({
        ...putItem(board, selected), links: [...board.links, { source: id, target: e.target.value }],
      })} disabled={board.links.length >= 1000}>
        <option disabled value="">Choose object</option>
        {board.objects.map((o, i) => o.id !== id && !connections.has(o.id) && <option key={o.id} value={o.id}>{i + 1}. {label(o, pages).slice(0, 70)}</option>)}
      </select>
    </label>}
    {connected.map(o => <button key={o.id} className="set-btn-ghost flex items-center gap-2" title="Remove connector"
      onClick={() => edit({ ...board, links: board.links.filter(e => e !== connections.get(o.id)) })}>
      <Unlink size={15} /><span className="truncate">Disconnect {label(o, pages)}</span>
    </button>)}
    {object&&!selected.resource&&<ResourcePicker space={spaceId} item={selected} edit={save}/>}
    {saved&&index>=0&&<LinkedNotes space={spaceId} kind="canvas" id={id} title={object?label(selected,pages):selected.title}/>}
    {saved&&index>=0&&<Link className="set-btn text-center" to={'/app/space/'+spaceId+'/work/new'}
      state={{kind:'canvas',sourceId:id,title:object?label(selected,pages):selected.title}}>Create linked issue</Link>}
    {index >= 0 && <button className="set-btn-ghost flex items-center justify-center gap-2 text-set-err"
      onClick={() => { edit(remove(board, id)); close(); }}><Trash2 size={16} />{object ? 'Remove object' : 'Remove frame'}</button>}
  </fieldset>;
}
