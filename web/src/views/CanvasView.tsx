import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { useBlocker, useParams } from 'react-router-dom';
import { Download, Frame as FrameIcon, Minus, Plus, Presentation as Present, Redo2, Scan, Undo2 } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useApiResource } from '../lib/useApiResource';
import { uuid } from '../lib/utils';
import { useApp } from '../stores/app';
import { confirmDialog } from '../components/Confirm';
import { Scene, Presentation } from '../components/canvas/Scene';
import { Inspector } from '../components/canvas/Inspector';
import {
  bounds, clamp, colorStudy, fit, frameBox, intersects, label, openSpot, pageCards, putItem, zoom,
  type Board, type Frame, type Graph, type Item, type Point, type Snapshot, type View,
} from '../components/canvas/model';
import '../components/canvas/canvas.css';

export default function CanvasView() {
  const { spaceId } = useParams();
  const user = useApp(s => s.user?.id);
  const [attempt, setAttempt] = useState(0);
  return spaceId && user ? <LoadCanvas key={spaceId + user + attempt} spaceId={spaceId} reload={() => setAttempt(a => a + 1)} /> : null;
}

type Context = { spaceId: string; reload: () => void };

function LoadCanvas({ spaceId, reload }: Context) {
  const canvas = useApiResource<Snapshot>(`/spaces/${spaceId}/canvas`);
  const graph = useApiResource<Graph>(`/spaces/${spaceId}/graph`);
  const error = canvas.error || graph.error;
  if (error) return <div role="alert" className="p-6">
    <p>{error instanceof ApiError && error.status === 403 ? error.message : 'Could not open this workspace canvas.'}</p>
    <button className="set-btn mt-3" onClick={reload}>Retry</button>
  </div>;
  if (!canvas.data || !graph.data) return <p role="status" className="p-6 text-set-dim">Loading canvas…</p>;
  return <Workspace spaceId={spaceId} reload={reload} initial={canvas.data} graph={graph.data} />;
}

type Drag = { pointer: number; start: Point; view: View; item?: Item | Frame; board: Board };

function Workspace({ spaceId, reload, initial, graph }: Context & { initial: Snapshot; graph: Graph }) {
  const granted = useApp(s => s.spaces.find(item => item.id === spaceId)?.permissions?.includes('canvas'));
  const role = useApp(s => s.spaces.find(s => s.id === spaceId)?.role);
  const author = role === 'owner' || role === 'editor' || !!granted;
  const createPage = useApp(s => s.createPage);
  const [pages, setPages] = useState(() => new Map(graph.nodes.map(p => [p.id, p])));
  const [saved, setSaved] = useState(initial);
  const [board, setBoard] = useState(initial.board);
  const [past, setPast] = useState<Board[]>([]);
  const [future, setFuture] = useState<Board[]>([]);
  const [selection, select] = useState('');
  const [show, present] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  const [view, setView] = useState<View>({ x: 0, y: 0, k: 1 });
  const stage = useRef<HTMLDivElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const drag = useRef<Drag>();
  const dirty = saved.board !== board;
  const blocked = useBlocker(dirty || !!busy);
  useEffect(() => {
    if (blocked.state === 'blocked') {
      if (busy) { blocked.reset(); return; }
      void confirmDialog({ title: 'Leave the canvas?', body: 'Unsaved changes will be lost.',
        confirmLabel: 'Discard changes', cancelLabel: 'Keep editing', danger: true })
        .then(leave => leave ? blocked.proceed() : blocked.reset());
    }
  }, [blocked, busy]);
  useEffect(() => {
    if (!dirty && !busy) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = true; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, busy]);

  const [cards] = useState(() => {
    let raw = null;
    try { raw = localStorage.getItem('set_canvas_' + spaceId); } catch { /* optional legacy positions */ }
    return pageCards(graph.nodes, initial, raw, window.matchMedia('(max-width: 600px)').matches ? 2 : 4);
  });
  const { objects, links, unplaced } = useMemo(() => {
    const ids = new Set(board.objects.map(o => o.id));
    const unplaced = cards.filter(c => !ids.has(c.id));
    const objects = [...unplaced, ...board.objects];
    const pageIds = new Map(objects.flatMap(o => o.kind === 'page' ? [[o.pageId, o.id] as const] : []));
    const wiki = graph.edges.flatMap(e => {
      const source = pageIds.get(e.source), target = pageIds.get(e.target);
      return source && target ? [{ source, target }] : [];
    });
    return { objects, links: [...wiki, ...board.links], unplaced };
  }, [board, graph, cards]);
  const selected = objects.find(o => o.id === selection) || board.frames.find(f => f.id === selection);
  const all = bounds([...objects, ...board.frames.map(frameBox)]);
  const center = () => ({ x: stage.current!.clientWidth / 2, y: stage.current!.clientHeight / 2 });
  function locate(target: Item | Frame | typeof all = all) {
    const { clientWidth, clientHeight } = stage.current!;
    setView(fit('height' in target ? target : frameBox(target), clientWidth, clientHeight));
  }
  // The inspector takes up part of the viewport. Fit after it has opened,
  // without repeatedly recentering while a creator types or drags the frame.
  const pendingFit = useRef<string>();
  const previousCenter = useRef<Point>();
  useLayoutEffect(() => {
    const next = center();
    const before = previousCenter.current;
    previousCenter.current = next;
    if (selected && pendingFit.current === selected.id) {
      pendingFit.current = undefined;
      locate(selected);
    } else if (before && (next.x !== before.x || next.y !== before.y)) {
      // Opening or closing properties must not move the subject out of the next frame.
      setView(v => ({ ...v, x: v.x + next.x - before.x, y: v.y + next.y - before.y }));
    }
  });
  useLayoutEffect(() => {
    const el = stage.current!;
    if (board.frames.length) locate(board.frames[0]);
    else if (board.objects.length) locate(bounds(board.objects));
    else {
      const start = fit(all, el.clientWidth, el.clientHeight, 16, 1.15);
      // Keep the first rows readable even in a large workspace. Fit all is always available.
      setView(start.k >= 0.8 ? start : { k: 0.8, x: 16 - all.x * 0.8, y: 16 - all.y * 0.8 });
    }
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      setView(v => zoom(v, { x: e.clientX - rect.left, y: e.clientY - rect.top }, e.deltaY < 0 ? 1.1 : 1 / 1.1));
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);

  function edit(next: Board, prev = board) {
    if (!author || busy) return;
    if (next.objects.length > 500 || next.frames.length > 100) {
      setError('A canvas holds up to 500 placed objects and 100 frames. Remove some before adding more.'); return;
    }
    setPast(items => [...items.slice(-49), prev]);
    setFuture([]); setBoard(next);
    if (!conflict) setError('');
  }
  function history(undo: boolean) {
    if (!author || busy) return;
    const stack = undo ? past : future;
    const next = stack.at(-1);
    if (!next) return;
    (undo ? setPast : setFuture)(stack.slice(0, -1));
    (undo ? setFuture : setPast)(items => [...items, board]);
    select(''); setBoard(next);
  }

  async function save() {
    if (!author || busy || !dirty || conflict) return;
    setBusy('Saving…'); setError('');
    try {
      const { version } = await api.put<{version: number}>(`/spaces/${spaceId}/canvas`, { version: saved.version, board });
      setSaved({ board, version });
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        setConflict(true); setError('Another editor saved a change. Download your copy before reloading.');
      } else setError(e instanceof ApiError && e.status < 500 ? e.message : 'Save failed. Your changes are here. Try saving again.');
    } finally { setBusy(''); }
  }
  function download() {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(board, null, 2)], { type: 'application/json' }));
    a.download = 'canvas.json'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  const position = (width: number, height: number) => ({
    x: clamp((center().x - view.x) / view.k - width / 2, -1e6, 1e6),
    y: clamp((center().y - view.y) / view.k - height / 2, -1e6, 1e6),
  });
  async function insert(kind: string, image?: File) {
    if (busy || !author) return;
    const id = uuid();
    if (kind === 'study') {
      const next = colorStudy();
      edit(next); select(''); locate(next.frames[0]); return;
    }
    if (kind === 'frame') {
      const width = clamp(Math.min(center().x, center().y * 16 / 9) * 1.7 / view.k, 160, 16384);
      const f = { id, width, ...position(width, width * 9 / 16), title: 'Frame ' + (board.frames.length + 1), notes: '' };
      const captured = unplaced.filter(o => intersects(o, frameBox(f)));
      edit({ ...board, frames: [...board.frames, f], objects: [...captured, ...board.objects] });
      pendingFit.current = id; select(id); return;
    }
    if (board.objects.length >= 500) { setError('Remove an object before adding another.'); return; }
    let item: Item;
    if (kind === 'page' || kind === 'image') {
      if (kind === 'image' && !image) { file.current?.click(); return; }
      setBusy(image ? 'Uploading…' : 'Creating…');
      try {
        if (image) {
          if (!/^image\/(png|jpeg|gif|webp|avif)$/.test(image.type) || image.size > 10 * 1024 * 1024) {
            setError('Choose a PNG, JPEG, GIF, WebP or AVIF up to 10 MiB.'); return;
          }
          const { files } = await api.upload<{ files: {id: string}[] }>(`/spaces/${spaceId}/files`, [image]);
          item = { id, kind: 'image', fileId: files[0].id, alt: '', ...position(320, 240), width: 320, height: 240 };
        } else {
          const page = await createPage({ spaceId, title: 'Canvas note' });
          setPages(p => new Map(p).set(page.id, page));
          item = { id, kind: 'page', pageId: page.id, ...position(204, 60), width: 204, height: 60 };
        }
      } catch { setError('Could not add the ' + kind + '. Check your workspace and try again.'); return; }
      finally { setBusy(''); }
    } else if (kind === 'text') {
      item = { id, kind, ...position(320, 160), width: 320, height: 160, color: '#223850', size: 24, text: 'Add text' };
    } else if (kind === 'rectangle' || kind === 'ellipse') {
      item = { id, kind, ...position(160, 160), width: 160, height: 160, color: kind === 'ellipse' ? '#db5238' : '#f8be42' };
    } else return;
    edit(putItem(board, { ...item, ...openSpot(item, objects) })); pendingFit.current = id; select(id);
  }

  function moved(base: Board, item: Item | Frame, dx: number, dy: number) {
    const point = { x: clamp(item.x + dx, -1e6, 1e6), y: clamp(item.y + dy, -1e6, 1e6) };
    return 'kind' in item ? putItem(base, { ...item, ...point })
      : { ...base, frames: base.frames.map(f => f.id === item.id ? { ...f, ...point } : f) };
  }
  function start(e: PointerEvent, item?: Item | Frame) {
    e.stopPropagation();
    if (e.button !== 0 || !e.isPrimary || drag.current || busy) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { pointer: e.pointerId, start: { x: e.clientX, y: e.clientY }, view, item, board };
  }
  function move(e: PointerEvent, end = false) {
    const d = drag.current;
    if (!d || d.pointer !== e.pointerId) return;
    if (end) drag.current = undefined;
    const dx = e.clientX - d.start.x, dy = e.clientY - d.start.y;
    if (Math.hypot(dx, dy) < 3) {
      if (end) { setBoard(d.board); select(d.item?.id ?? ''); }
      return;
    }
    // The first movement promotes a graph card into the shared layer, which
    // can reorder its DOM node. Keep capture on the stable stage once moving.
    if (!end && !e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.setPointerCapture(e.pointerId);
    if (d.item && author) {
      const next = moved(d.board, d.item, dx / d.view.k, dy / d.view.k);
      if (next.objects.length > 500) { setError('Remove an object before moving another page.'); return; }
      if (end) { edit(next, d.board); select(d.item.id); }
      else setBoard(next);
    } else setView({ ...d.view, x: d.view.x + dx, y: d.view.y + dy });
  }
  const cancel = () => {
    if (drag.current) { setBoard(drag.current.board); setView(drag.current.view); drag.current = undefined; }
  };

  function jump(id: string) {
    const item = board.frames.find(f => f.id === id) || objects.find(o => o.id === id);
    if (item) {
      if (id === selection) locate(item);
      else { pendingFit.current = id; select(id); }
      stage.current?.focus();
    }
  }
  function keyboard(e: React.KeyboardEvent) {
    if (show || busy || drag.current) return;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') { e.preventDefault(); void save(); return; }
    if ((e.target as HTMLElement).matches('input,textarea,select')) return;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); history(!e.shiftKey); return; }
    if (e.key === 'Escape') { select(''); stage.current?.focus(); return; }
    if (!stage.current?.contains(e.target as Node)) return;
    const arrows: Record<string, number[]> = { ArrowLeft: [-1, 0], ArrowUp: [0, -1], ArrowRight: [1, 0], ArrowDown: [0, 1] };
    if (!Object.hasOwn(arrows, e.key)) return;
    e.preventDefault();
    const [dx, dy] = arrows[e.key], step = e.shiftKey ? 10 : 1;
    if (selected && author) edit(moved(board, selected, dx * step, dy * step));
    else setView(v => ({ ...v, x: v.x - dx * 40, y: v.y - dy * 40 }));
  }

  return <section className="canvas-workspace flex flex-col h-full min-w-0" aria-label="Shared canvas" onKeyDown={keyboard}>
    <header className="canvas-tools bg-set-panel">
      {author && <>
        <select aria-label="Add to canvas" className="set-input" disabled={!!busy} value="" onChange={e => void insert(e.target.value)}>
          <option value="" disabled>Add</option>
          <option value="text">Text</option><option value="rectangle">Rectangle</option><option value="ellipse">Ellipse</option>
          <option value="image">Upload image</option><option value="page">New page</option>
          <option value="frame">Frame this view</option>
          {!board.objects.length && !board.frames.length && <option value="study">Color study template</option>}
        </select>
        <input type="file" hidden accept="image/png,image/jpeg,image/gif,image/webp,image/avif" ref={file} onChange={e => {
          const image = e.currentTarget.files?.[0]; e.currentTarget.value = ''; if (image) void insert('image', image);
        }} />
        <button className="set-btn-ghost" disabled={!!busy || !past.length} title="Undo" aria-label="Undo" onClick={() => history(true)}><Undo2 size={17} /></button>
        <button className="set-btn-ghost" disabled={!!busy || !future.length} title="Redo" aria-label="Redo" onClick={() => history(false)}><Redo2 size={17} /></button>
        <button className="set-btn-ghost canvas-wide" disabled={!!busy || board.frames.length >= 100} onClick={() => void insert('frame')}><FrameIcon size={16} />Frame this view</button>
      </>}
      <span className="flex-1" />
      <span role="status" className="canvas-wide text-xs text-set-dim">{busy || (dirty ? 'Unsaved' : saved.version ? 'Saved' : 'Shared canvas')}</span>
      <button className="set-btn-ghost" aria-label="Download canvas JSON" title="Download canvas JSON" onClick={download}><Download size={17} /></button>
      <button className="set-btn" aria-label="Present" title="Present" onClick={() => present(true)} disabled={!board.frames.length}><Present size={17} /><span className="canvas-wide">Present</span></button>
      {author && <button className="set-btn-primary" disabled={!!busy || !dirty || conflict} onClick={save}>Save</button>}
    </header>
    {error && <p role="alert" className="text-sm text-set-err p-2">{error} {conflict && <button className="set-btn" onClick={() => {
      void confirmDialog({ title: 'Load the workspace canvas?', body: 'Your unsaved local changes will be lost.',
        confirmLabel: 'Discard changes', cancelLabel: 'Keep editing', danger: true }).then(leave => { if (leave) reload(); });
    }}>Reload</button>}</p>}
    <div className="canvas-layout">
      <div className="flex min-w-0 min-h-0 flex-1 flex-col">
        <div ref={stage} className="canvas-stage relative flex-1 min-h-0 overflow-clip touch-none cursor-grab active:cursor-grabbing"
          tabIndex={0} aria-label="Canvas. Arrow keys pan or move a selected object. Shift moves ten pixels. Escape clears selection."
          style={{ backgroundPosition: `${view.x}px ${view.y}px` }}
          onPointerDown={e => start(e)} onPointerMove={e => move(e)} onPointerUp={e => move(e, true)}
          onPointerCancel={cancel} onLostPointerCapture={e => { if (e.target === e.currentTarget) cancel(); }}>
          {board.frames.map((f, i) => <div key={f.id} className="canvas-frame canvas-paper" data-active={selection === f.id}
            style={{ left: view.x + f.x * view.k, top: view.y + f.y * view.k, width: f.width * view.k, height: frameBox(f).height * view.k }}>
            <button className="truncate text-left text-xs" tabIndex={-1} aria-label={'Select frame ' + (i + 1)} onPointerDown={e => start(e, f)}
              onClick={() => select(f.id)}>{i + 1}. {f.title || 'Untitled frame'}</button>
          </div>)}
          <Scene spaceId={spaceId} objects={objects} links={links} pages={pages} view={view} selected={selection} onDrag={start} onSelect={o => select(o.id)} />
          {!objects.length && !board.frames.length && <div className="absolute inset-0 grid place-content-center text-center text-sm px-6 pointer-events-none">
            <p>{author ? 'Add a page or shape, then frame the view.' : 'This canvas is empty.'}</p>
            {author && <button className="set-btn mt-4 pointer-events-auto" onPointerDown={e => e.stopPropagation()} onClick={() => void insert('study')}>Try a color study</button>}
          </div>}
        </div>
        <footer className="canvas-tools border-t bg-set-panel">
          <select aria-label="Find a frame or object" className="set-input min-w-0 flex-1" value={selection} onChange={e => jump(e.target.value)}>
            <option value="" disabled>{board.frames.length ? board.frames.length + (board.frames.length === 1 ? ' frame' : ' frames') : 'Find object'}</option>
            {!!board.frames.length && <optgroup label="Frames">{board.frames.map((f, i) => <option key={f.id} value={f.id}>{i + 1}. {f.title || 'Untitled frame'}</option>)}</optgroup>}
            <optgroup label="Objects">{objects.map((o, i) => <option key={o.id} value={o.id}>{i + 1}. {label(o, pages).slice(0, 80)}</option>)}</optgroup>
          </select>
          {!author && selected && 'kind' in selected && selected.kind === 'page' && pages.has(selected.pageId) &&
            <a className="set-btn-ghost text-sm" href={`/app/space/${spaceId}/page/${selected.pageId}`}>Open</a>}
          <button className="set-btn-ghost min-h-11 min-w-11" aria-label="Zoom out" title="Zoom out" onClick={() => setView(zoom(view, center(), 1 / 1.25))}><Minus size={16} /></button>
          <span className="text-xs tabular-nums">{Math.round(view.k * 100)}%</span>
          <button className="set-btn-ghost min-h-11 min-w-11" aria-label="Zoom in" title="Zoom in" onClick={() => setView(zoom(view, center(), 1.25))}><Plus size={16} /></button>
          <button className="set-btn-ghost" aria-label="Fit all" title="Fit all" onClick={() => locate()}><Scan size={17} /></button>
        </footer>
      </div>
      {selected && author && <Inspector key={selection} board={board} selected={selected} pages={pages} spaceId={spaceId} busy={!!busy}
        close={() => { select(''); stage.current?.focus(); }} locate={() => locate(selected)} edit={edit} />}
    </div>
    {show && <Presentation board={board} spaceId={spaceId} links={links} pages={pages} close={() => present(false)} />}
  </section>;
}
