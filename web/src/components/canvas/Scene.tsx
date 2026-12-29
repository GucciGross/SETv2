import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowRight, FileText, List, NotebookText, Puzzle, X } from 'lucide-react';
import { useApiResource } from '../../lib/useApiResource';
import H5PFrame from '../h5p/H5PFrame';
import type { H5PActivity } from '../h5p/api';
import { inkPath } from './drawing';
import { OpenResource } from './Tools';
import { connector, pageUrl } from './model';
import { frameBox, intersects, label, type Board, type Edge, type Item, type Page, type View } from './model';

type SceneData = { spaceId: string; objects: Item[]; links: Edge[]; pages: Map<string, Page> };

function Artwork({ item, pages }: { item: Item; pages: Map<string, Page> }) {
  switch (item.kind) {
    case 'stroke':
      return <svg width={item.width} height={item.height} aria-label={label(item,pages)} role="img">
        <path d={inkPath(item.points,item.width,item.height)} stroke={item.color} strokeWidth={item.weight}
          strokeLinecap="round" strokeLinejoin="round" fill="none"/>
      </svg>;
    case 'image':
      return <img alt={item.alt} src={`/api/files/${item.fileId}`} draggable={false} className="w-full h-full object-contain" />;
    case 'text':
      return <span className="block whitespace-pre-wrap [overflow-wrap:anywhere]" style={{ color: item.color, fontSize: item.size, lineHeight: 1.22 }}>{item.text}</span>;
    case 'page':
      return <span className="flex h-full items-center gap-2 rounded-lg border border-set-field bg-set-panel px-3 text-sm text-set-text">
        {pages.get(item.pageId)?.icon || <FileText size={16} className="shrink-0 text-set-dim" />}
        <span className="truncate">{label(item, pages)}</span>
      </span>;
    default:
      return <span className="block h-full" style={{ backgroundColor: item.color, borderRadius: item.kind === 'ellipse' ? '50%' : 0 }} />;
  }
}

export function Scene({ spaceId, objects, links, pages, view, selected, onSelect, onDrag, preview }: SceneData & {
  view: View; preview?: boolean; selected?: string[]; onSelect?: (item: Item) => void;
  onDrag?: (e: PointerEvent, item: Item) => void;
}) {
  const navigate = useNavigate();
  const byId = new Map(objects.map(o => [o.id, o]));
  return <div className="absolute inset-0 origin-top-left" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}>
    <svg className="pointer-events-none absolute inset-0 overflow-visible" width="100%" height="100%" aria-hidden>
      {links.map(({ source, target }, index) => {
        const a = byId.get(source), b = byId.get(target);
        const line = a && b && connector(a,b);
        return line && <line key={index} {...line} stroke="#65738b" strokeWidth={2} />;
      })}
    </svg>
    {objects.map(item => {
      const style = { left: item.x, top: item.y, width: item.width, height: item.height };
      const url = item.kind === 'page' && pages.has(item.pageId) ? pageUrl(spaceId,pages.get(item.pageId)!) : '';
      const content = <Artwork item={item} pages={pages} />;
      const className = 'absolute block overflow-hidden text-left select-none';
      if (!onSelect) return !preview&&url
        ? <a key={item.id} className={className} style={style} href={url} target="_blank" rel="noopener noreferrer">{content}</a>
        : <div key={item.id} style={style} className={className}>{content}</div>;
      return <button key={item.id} type="button" className={className + ' canvas-piece'} style={style}
        aria-label={label(item, pages)} aria-pressed={selected?.includes(item.id)??false} tabIndex={selected?.[0] === item.id ? 0 : -1}
        onPointerDown={e => onDrag?.(e, item)} onClick={e => { if(!e.detail) onSelect(item); }}
        onDoubleClick={() => { if (url) navigate(url); }}
        onKeyDown={e => { if (e.key === 'Enter' && url) { e.preventDefault(); navigate(url); } }}>{content}</button>;
    })}
  </div>;
}

function PlayActivity({ id, spaceId }: { id: string; spaceId: string }) {
  const { data, loading, reload } = useApiResource<{ activity: H5PActivity }>(`/h5p/activities/${id}`);
  if (loading) return <p role="status">Opening activity…</p>;
  if (data?.activity.spaceId !== spaceId || !data.activity.publishedRevision || data.activity.archived)
    return <p role="alert">This activity is unavailable. <button className="set-btn" onClick={reload}>Retry</button></p>;
  return <H5PFrame mode="play" activity={data.activity} />;
}

export function Presentation({ spaceId, board, links, pages, close }: Omit<SceneData, 'objects'> & {
  board: Board; close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  const [mode, setMode] = useState<'slide' | 'text' | 'activity'>('slide');
  const [notes, setNotes] = useState(false);
  const [scale, setScale] = useState(1);
  const frame = board.frames[index];
  const box = frameBox(frame);
  const visible = board.objects.filter(o => intersects(o, box));
  const captions = visible.filter(o => o.kind === 'text' && o.text && o.text !== frame.title);
  const move = (i: number) => {
    if (i >= 0 && i < board.frames.length && i !== index) { setIndex(i); setMode('slide'); }
  };
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  useLayoutEffect(() => {
    const el = stage.current;
    if (!el) return;
    const resize = () => setScale(Math.min(el.clientWidth / box.width, el.clientHeight / box.height));
    const observer = new ResizeObserver(resize);
    observer.observe(el); resize();
    return () => observer.disconnect();
  }, [box.width, box.height, mode]);
  return <dialog ref={dialog} aria-label="Canvas presentation" className="canvas-player" onCancel={close}
    onKeyDown={e => {
      e.stopPropagation();
      if (e.key === 'ArrowRight' || e.key === 'PageDown') move(index + 1);
      else if (e.key === 'ArrowLeft' || e.key === 'PageUp') move(index - 1);
      else if (e.key === 'Home') move(0);
      else if (e.key === 'End') move(board.frames.length - 1);
      else return;
      e.preventDefault();
    }}>
    <header className="flex items-center gap-2 p-3">
      <h1 className="flex-1 truncate text-lg font-semibold" aria-live="polite">
        <span className="mr-3 text-sm text-set-dim tabular-nums">{index + 1} / {board.frames.length}</span>
        {frame.title || 'Untitled frame'}
      </h1>
      <button className="set-btn-ghost" onClick={close} aria-label="Exit presentation" title="Exit presentation (Esc)"><X size={20} /></button>
    </header>
    {mode === 'slide' ? <div ref={stage} className="min-h-0 flex-1 grid place-items-center overflow-hidden">
      <div className="relative overflow-hidden canvas-paper" style={{ width: box.width * scale, height: box.height * scale }}>
        <Scene objects={visible} links={links} pages={pages} spaceId={spaceId} view={{ x: -frame.x * scale, y: -frame.y * scale, k: scale }} />
      </div>
    </div> : <div key={index} className="flex-1 overflow-auto p-4 min-h-0">
      {mode === 'activity' && frame.activityId ? <PlayActivity id={frame.activityId} spaceId={spaceId} />
        : <ol className="mx-auto max-w-prose space-y-4 [overflow-wrap:anywhere]">
          {visible.map(o => <li key={o.id} className="whitespace-pre-wrap">
            {o.kind === 'page' && pages.has(o.pageId) ? <a className="underline text-set-accent" target="_blank" rel="noopener noreferrer"
              href={pageUrl(spaceId,pages.get(o.pageId)!)}>{label(o, pages)}</a> : label(o, pages)}
            {o.resource&&<> · <OpenResource space={spaceId} objectId={o.id} resource={o.resource}/></>}
          </li>)}
          {!visible.length && <li>Empty frame</li>}
        </ol>}
    </div>}
    {mode === 'slide' && !!captions.length && <div key={'captions' + index} aria-hidden
      className="sm:hidden max-h-[25%] overflow-y-auto whitespace-pre-wrap break-words px-5 pb-4 space-y-2">
      {captions.map(o => <p key={o.id}>{label(o, pages)}</p>)}
    </div>}
    {notes && <p key={'notes' + index} className="mx-auto w-full max-w-prose overflow-auto max-h-[25%] whitespace-pre-wrap break-words px-4 pt-3">{frame.notes || 'No speaker notes for this frame.'}</p>}
    <footer className="flex flex-wrap justify-center items-center gap-1 p-2">
      <button className="set-btn" aria-label="Previous frame" title="Previous frame (Left)" disabled={!index} onClick={() => move(index - 1)}><ArrowLeft size={18} /></button>
      <button className="set-btn-ghost" aria-pressed={mode === 'text'} aria-label="Text view" title="Text view" onClick={() => setMode(mode === 'text' ? 'slide' : 'text')}><List size={18} /><span className="hidden sm:inline">Text view</span></button>
      <button className="set-btn-ghost" aria-pressed={notes} aria-label="Speaker notes" title="Speaker notes" onClick={() => setNotes(!notes)}><NotebookText size={18} /><span className="hidden sm:inline">Notes</span></button>
      {frame.activityId && <button className="set-btn" aria-pressed={mode === 'activity'} aria-label="Play activity" title="Play activity" onClick={() => setMode(mode === 'activity' ? 'slide' : 'activity')}>
        <Puzzle size={18} /><span className="hidden sm:inline">{mode === 'activity' ? 'Back to frame' : 'Play activity'}</span></button>}
      <button className="set-btn" aria-label="Next frame" title="Next frame (Right)" disabled={index === board.frames.length - 1} onClick={() => move(index + 1)}><ArrowRight size={18} /></button>
    </footer>
  </dialog>;
}
