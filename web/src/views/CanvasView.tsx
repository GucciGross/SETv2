import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useBlocker, useParams, useLocation } from 'react-router-dom';
import { Ellipsis, Frame as FrameIcon, Grid2X2, Hand, Minus, MousePointer2, PenLine, Plus, Presentation as Present, Redo2, Scan, SquareDashedMousePointer, Undo2 } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useApiResource } from '../lib/useApiResource';
import { useRefresh } from '../lib/operation';
import { CanvasSources, SourceTrail, type Confirmation } from '../components/canvas/SourceTrail';
import { uuid } from '../lib/utils';
import { useApp } from '../stores/app';
import { confirmDialog } from '../components/Confirm';
import { Scene, Presentation } from '../components/canvas/Scene';
import { Inspector } from '../components/canvas/Inspector';
import {
  bounds, clamp, colorStudy, fit, frameBox, intersects, label, linkedView, openSpot, pageCards, pageUrl, putItem, zoom,
  type Board, type Frame, type Graph, type Item, type Point, type Snapshot, type View,
} from '../components/canvas/model';
import { Layers, MultiInspector, OpenResource } from '../components/canvas/Tools';
import { CanvasFiles, Compare } from '../components/canvas/Versions';
import { duplicate, erase, groupOf, withItems } from '../components/canvas/drawing';
import { useGestures } from '../components/canvas/useGestures';
import { canvasDraft } from '../components/canvas/draft';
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
  const graph = useApiResource<Graph>(`/spaces/${spaceId}/graph?guidance=1`);
  useRefresh(['set:remote-page-update','set:training-changed'],graph.reload);
  const error = canvas.error || (!graph.data && graph.error);
  if (error) return <div role="alert" className="p-6">
    <p>{error instanceof ApiError && error.status === 403 ? error.message : 'Could not open this workspace canvas.'}</p>
    <button className="set-btn mt-3" onClick={reload}>Retry</button>
  </div>;
  if (!canvas.data || !graph.data) return <p role="status" className="p-6 text-set-dim">Loading canvas…</p>;
  return <Workspace spaceId={spaceId} reload={reload} initial={canvas.data} graph={graph.data} />;
}

function Workspace({ spaceId, reload, initial, graph }: Context & { initial: Snapshot; graph: Graph }) {
  const granted = useApp(s => s.spaces.find(item => item.id === spaceId)?.permissions?.includes('canvas'));
  const role = useApp(s => s.spaces.find(s => s.id === spaceId)?.role);
  const author = role === 'owner' || role === 'editor' || !!granted;
  const createPage = useApp(s => s.createPage);
  const [pages, setPages] = useState(() => new Map(graph.nodes.map(p => [p.id, p])));
  useEffect(() => setPages(new Map(graph.nodes.map(p => [p.id,p]))),[graph.nodes]);
  const [saved, setSaved] = useState(initial);
  const [board, setBoard] = useState(initial.board);
  const [past, setPast] = useState<Board[]>([]);
  const [future, setFuture] = useState<Board[]>([]);
  const user=useApp(s=>s.user!.id);
  const [draft]=useState(()=>canvasDraft(user,spaceId));
  const [copies,setCopies]=useState(()=>author?draft.list():[]);
  const [stored,setStored]=useState<Board>();
  const [storageFull,storageError]=useState(false);
  const [remote,setRemote]=useState(0);
  const {search}=useLocation();
  const [initialVersion,setInitialVersion]=useState(()=>{
    const n = Number(new URLSearchParams(search).get('version'));
    return Number.isInteger(n)&&n>0&&n<2147483648?n:0;
  });
  const [panel,open]=useState<'files'|'compare'|undefined>(initialVersion?'files':undefined);
  const [ids,choose]=useState<string[]>([]);
  const selection=ids[0]??'';
  const select=(id:string)=>choose(id?[id]:[]);
  const last='set_canvas_selection:'+user+':'+spaceId;
  const [show, present] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  const [view, setView] = useState<View>({ x: 0, y: 0, k: 1 });
  const stage = useRef<HTMLDivElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const dirty = saved.board !== board;
  const blocked = useBlocker(!!busy || (dirty && stored!==board));
  useEffect(() => {
    if (blocked.state === 'blocked') {
      if (busy) { blocked.reset(); return; }
      void confirmDialog({ title: 'Leave the canvas?', body: 'Unsaved changes will be lost.',
        confirmLabel: 'Discard changes', cancelLabel: 'Keep editing', danger: true })
        .then(leave => leave ? blocked.proceed() : blocked.reset());
    }
  }, [blocked, busy]);
  useEffect(() => {
    if ((!dirty || stored===board) && !busy) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = true; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, busy, stored, board]);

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
  const members=objects.filter(o=>ids.includes(o.id));
  const hand=useGestures({stage,view,board,author,busy:!!busy,items:objects,selected:members,setBoard,setView,edit,choose,error:setError});
  const {start,move,drag,moved,cancel}=hand;
  const copy=()=>{
    if(!members.length||!author) return;
    const next=duplicate(board,members);
    edit(next.board);choose(next.copies.map(o=>o.id));
  };
  const clear=()=>{
    if(!author) return;
    if(members.length) edit(erase(board,members));
    else if(selected) edit({...board,frames:board.frames.filter(f=>f.id!==selected.id)});
    select('');
  };
  useEffect(()=>{
    if(!author||drag.current) return;
    if(!dirty) {draft.clear();storageError(false);setStored(undefined);return;}
    const ok=draft.save({version:saved.version,board});
    setStored(ok?board:undefined);
    storageError(!ok);
  },[author,board,dirty,draft,drag,saved.version]);
  useEffect(()=>{
    const onChange=(e:Event)=>{
      const version=(e as CustomEvent).detail?.version;
      if(typeof version==='number') setRemote(n=>Math.max(n,version));
    };
    const check=()=>{void api.get<Snapshot>('/spaces/'+spaceId+'/canvas')
      .then(r=>setRemote(n=>Math.max(n,r.version))).catch(()=>{});};
    window.addEventListener('set:canvas-updated',onChange);
    window.addEventListener('online',check);
    window.addEventListener('focus',check);
    return ()=>{
      window.removeEventListener('set:canvas-updated',onChange);
      window.removeEventListener('online',check);
      window.removeEventListener('focus',check);
    };
  },[spaceId]);
  useEffect(()=>{
    if(!selection) return;
    try {sessionStorage.setItem(last,selection);} catch { /* Optional selection. */ }
  },[selection,last]);
  async function recover(k:string) {
    const data=draft.load(k);
    if(!data) {setError('This local copy could not be opened.');return;}
    setBusy('Opening draft…');
    try {
      const prior=data.version===saved.version?saved:data.version===0?
        {version:0,board:{format:1 as const,objects:[],frames:[],links:[]}}:
        await api.get<Snapshot>(`/spaces/${spaceId}/canvas/history?version=${data.version}`);
      if(draft.save(data)) {draft.clear(k);setCopies(draft.list());}
      setSaved(prior);setBoard(data.board);select('');
      setPast([prior.board]);setFuture([]);
      setConflict(prior.version!==initial.version);
      setError(prior.version!==initial.version?'Another editor saved a change. Compare before saving.':'');
      locate(bounds([...data.board.objects,...data.board.frames.map(frameBox)]));
    } catch {setError('Could not open the base version. The local copy is still here.');}
    finally {setBusy('');}
  }
  function accept(next:Snapshot) {
    setSaved(next);setBoard(next.board);setPast([]);setFuture([]);setConflict(false);setError('');open(undefined);
  }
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
      if ('kind' in selected) setView(linkedView(selected, board.frames, next.x * 2, next.y * 2));
      else locate(selected);
    } else if (before && (next.x !== before.x || next.y !== before.y)) {
      // Opening or closing properties must not move the subject out of the next frame.
      setView(v => ({ ...v, x: v.x + next.x - before.x, y: v.y + next.y - before.y }));
    }
  });
  useLayoutEffect(() => {
    const el = stage.current!;
    let target=new URLSearchParams(search).get('object');
    try {target=target||sessionStorage.getItem(last);} catch { /* No previous selection. */ }
    if (target&&[...objects,...board.frames].some(o=>o.id===target)) jump(target);
    else if (board.frames.length) locate(board.frames[0]);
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
    if (next.objects.length > 500 || next.frames.length > 100 || next.links.length>1000) {
      setError('A canvas holds up to 500 objects, 100 frames and 1,000 connectors. Remove some before adding more.'); return;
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

  async function confirmSource(ref: Confirmation) {
    if (!author || busy || dirty || conflict) return;
    const path='/spaces/'+spaceId+'/canvas';
    const payload={version:saved.version,patch:{confirmSources:[ref]}};
    setBusy('Checking link…');
    setError('');
    try {
      const plan=await api.post<{preview:string; changes:unknown[]}>(path+'/preview',payload);
      if (plan.changes.length)
        await api.post(path+'/apply',{...payload,preview:plan.preview,requestId:uuid()});
      accept(await api.get<Snapshot>(path));
    } catch(e) {
      setError(e instanceof ApiError && e.status<500 ? e.message :
        'Couldn’t confirm the revision. Open the latest canvas to check the link.');
    } finally { setBusy(''); }
  }
  async function save() {
    if (!author || busy || !dirty || conflict) return;
    setBusy('Saving…'); setError('');
    try {
      const { version } = await api.put<{version: number}>(`/spaces/${spaceId}/canvas`, { version: saved.version, board });
      setSaved({ board, version });
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        setConflict(true); setError('Another editor saved a change. Compare both versions before saving.');
      } else setError(e instanceof ApiError && e.status < 500 ? e.message : 'Save failed. Your changes are here. Try saving again.');
    } finally { setBusy(''); }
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

  function jump(id: string) {
    const item = board.frames.find(f => f.id === id) || objects.find(o => o.id === id);
    if (item) {
      pendingFit.current = id;
      if('kind' in item) choose([id,...groupOf(item,objects).map(o=>o.id).filter(k=>k!==id)]);
      else select(id);
      stage.current?.focus();
    }
  }
  function keyboard(e: React.KeyboardEvent) {
    if (show || busy || panel) return;
    if(e.key==='Escape'&&drag.current){cancel();return;}
    if(drag.current) return;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') { e.preventDefault(); void save(); return; }
    if ((e.target as HTMLElement).matches('input,textarea,select')) return;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); history(!e.shiftKey); return; }
    if (e.key === 'Escape') { hand.setTool('select'); select(''); stage.current?.focus(); return; }
    if (!stage.current?.contains(e.target as Node)) return;
    const command=e.metaKey||e.ctrlKey;
    const key=e.key.toLowerCase();
    if(command&&key==='a') {e.preventDefault();choose(board.objects.map(o=>o.id));return;}
    if(author&&command&&key==='d'&&members.length) {e.preventDefault();copy();return;}
    if(author&&command&&key==='g'&&members.length>1) {
      e.preventDefault();
      const groupId=e.shiftKey?undefined:uuid();
      edit(withItems(board,members.map(o=>({...o,groupId}))));return;
    }
    if(author&&!command&&!e.altKey) {
      if((e.key==='Backspace'||e.key==='Delete')&&selected) {e.preventDefault();clear();return;}
      if(key==='p'||key==='v'||key==='h') {hand.setTool(key==='p'?'draw':key==='h'?'hand':'select');select('');return;}
    }
    const arrows: Record<string, number[]> = { ArrowLeft: [-1, 0], ArrowUp: [0, -1], ArrowRight: [1, 0], ArrowDown: [0, 1] };
    if (!Object.hasOwn(arrows, e.key)) return;
    e.preventDefault();
    const [dx, dy] = arrows[e.key], step = e.shiftKey ? 10 : 1;
    if (selected && author) edit(moved(board, selected, dx * step, dy * step));
    else setView(v => ({ ...v, x: v.x - dx * 40, y: v.y - dy * 40 }));
  }

  return <CanvasSources space={spaceId} saved={saved} confirm={author&&!dirty&&!conflict ? confirmSource : undefined}>
  <section className="canvas-workspace flex flex-col h-full min-w-0" aria-label="Shared canvas" onKeyDown={keyboard}>
    <Layers board={board} pages={pages} selected={ids} owner={author} unplaced={unplaced}
      jump={jump} pick={hand.pick} history={()=>open('files')}/>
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
      <span className="sr-only" role="status">{busy || (dirty ? 'Unsaved changes' : saved.version ? 'Canvas saved.' : 'Shared canvas')}</span>
      <span aria-hidden className="canvas-wide text-xs text-set-dim">
        {busy === 'Saving…' ? '' : busy || (dirty ? 'Unsaved' : saved.version ? '' : 'Shared canvas')}
      </span>
      <button className="set-btn-ghost" aria-label="Canvas files" title="Download or view history" onClick={()=>open('files')}><Ellipsis size={18}/></button>
      <button className="set-btn" aria-label="Present" title="Present" onClick={() => present(true)} disabled={!board.frames.length}><Present size={17} /><span className="canvas-wide">Present</span></button>
      {author && <span className="canvas-commit">
        <button type="button" className={dirty ? 'set-btn-primary' : 'set-btn-ghost'} aria-label="Save"
          disabled={!!busy || !dirty || conflict} onClick={save}>
          {busy === 'Saving…' ? busy : !dirty && saved.version ? 'Saved' : 'Save'}
        </button>
      </span>}
    </header>
    {copies.length>0&&!dirty&&author&&<div className="canvas-notice">
      <span>Local draft · {new Date(copies[0].time).toLocaleString()}</span>
      <button className="set-btn" disabled={!!busy} onClick={()=>void recover(copies[0].key)}>Open draft</button>
      <button className="set-btn-ghost" onClick={()=>void confirmDialog({title:'Discard this local copy?',
        body:'The shared canvas will stay as it is.',confirmLabel:'Discard',danger:true}).then(ok=>{
          if(ok){draft.clear(copies[0].key);setCopies(draft.list());}
        })}>Discard</button>
    </div>}
    {storageFull&&<p role="alert" className="canvas-notice">No room for a local draft. Save or download your copy before leaving.</p>}
    {remote>saved.version&&!conflict&&!busy&&<div role="status" className="canvas-notice">
      <span>Version {remote} is available</span>
      {dirty?<button className="set-btn" onClick={()=>open('compare')}>Compare changes</button>:
        <button className="set-btn" onClick={reload}>Open latest</button>}
    </div>}
    {error && <div role="alert" className="canvas-notice"><span>{error}</span>
      {conflict&&<button className="set-btn" onClick={()=>open('compare')}>Compare changes</button>}
      {conflict && <button className="set-btn" onClick={() => {
      void confirmDialog({ title: 'Load the workspace canvas?', body: 'Your unsaved local changes will be lost.',
        confirmLabel: 'Discard changes', cancelLabel: 'Keep editing', danger: true }).then(leave => { if (leave) {draft.clear();reload();} });
    }}>Reload</button>}</div>}
    <div className="canvas-layout">
      <div className="relative flex min-w-0 min-h-0 flex-1 flex-col">
        {author&&<div className="canvas-palette" role="group" aria-label="Drawing tools">
          {([['select','Select (V)',MousePointer2],['hand','Pan (H)',Hand],['draw','Draw (P)',PenLine],
            ['multi','Select multiple',SquareDashedMousePointer]] as const).map(([key,name,Icon])=>
            <button key={key} disabled={!!busy} aria-pressed={hand.tool===key} aria-label={name} title={name}
              onClick={()=>{hand.setTool(key);if(key==='draw'||key==='hand')select('');stage.current?.focus();}}><Icon size={17}/></button>)}
          <span/>
          <button title="Snap to grid" aria-label="Snap to grid" aria-pressed={hand.snap} onClick={()=>hand.setSnap(!hand.snap)}><Grid2X2 size={17}/></button>
          {hand.tool==='draw'&&<div className="canvas-ink">
            <input type="color" aria-label="Pen color" value={hand.color} onChange={e=>hand.setColor(e.target.value)}/>
            <input type="range" aria-label="Pen width" min={1} max={24} value={hand.weight}
              onChange={e=>hand.setWeight(+e.target.value)}/><span>{hand.weight} px</span>
          </div>}
        </div>}
        <div ref={stage} className="canvas-stage relative flex-1 min-h-0 overflow-clip touch-none cursor-grab active:cursor-grabbing"
          data-tool={hand.tool} data-snap={hand.snap}
          tabIndex={0} aria-label="Canvas. Arrow keys pan or move a selected object. Shift moves ten pixels. Escape clears selection."
          style={{ backgroundPosition: `${view.x}px ${view.y}px`,backgroundSize:hand.snap?`${Math.max(5,view.k*16)}px ${Math.max(5,view.k*16)}px`:undefined }}
          onPointerDown={e => start(e)} onPointerMove={e => move(e)} onPointerUp={e => move(e, true)}
          onPointerCancel={cancel} onLostPointerCapture={hand.lost}>
          {board.frames.map((f, i) => <div key={f.id} className="canvas-frame canvas-paper" data-active={selection === f.id}
            style={{ left: view.x + f.x * view.k, top: view.y + f.y * view.k, width: f.width * view.k, height: frameBox(f).height * view.k }}>
            <button className="truncate text-left text-xs" tabIndex={-1} aria-label={'Select frame ' + (i + 1)} onPointerDown={e => start(e, f)}
              onClick={e => { if(!e.detail) select(f.id); }}>{i + 1}. {f.title || 'Untitled frame'}</button>
          </div>)}
          <Scene spaceId={spaceId} objects={objects} links={links} pages={pages} view={view} selected={ids} onDrag={start} onSelect={o=>hand.pick(o,hand.tool==='multi')} />
          <svg className="pointer-events-none absolute inset-0" width="100%" height="100%" aria-hidden>
            <path ref={hand.ink} fill="none" stroke={hand.color} strokeWidth={hand.weight*view.k} strokeLinecap="round" strokeLinejoin="round"/>
          </svg>
          {!objects.length && !board.frames.length && hand.tool!=='draw' && <div className="absolute inset-0 grid place-content-center text-center text-sm px-6 pointer-events-none">
            <p>{author ? 'Add a page or shape, then frame the view.' : 'This canvas is empty.'}</p>
            {author && <button className="set-btn mt-4 pointer-events-auto" onPointerDown={e => e.stopPropagation()} onClick={() => void insert('study')}>Try a color study</button>}
          </div>}
        </div>
        {!author&&selected&&('kind' in selected ? selected.resource||selected.kind==='page' : selected.activityId)&&<div className="canvas-notice">
          {'kind' in selected&&selected.resource&&<OpenResource space={spaceId} objectId={selected.id} resource={selected.resource}/>}
          <SourceTrail item={selected}/>
        </div>}
        <footer className="canvas-tools border-t bg-set-panel">
          <select aria-label="Find a frame or object" className="set-input min-w-0 flex-1" value={selection} onChange={e => jump(e.target.value)}>
            <option value="" disabled>{board.frames.length ? board.frames.length + (board.frames.length === 1 ? ' frame' : ' frames') : 'Find object'}</option>
            {!!board.frames.length && <optgroup label="Frames">{board.frames.map((f, i) => <option key={f.id} value={f.id}>{i + 1}. {f.title || 'Untitled frame'}</option>)}</optgroup>}
            <optgroup label="Objects">{objects.map((o, i) => <option key={o.id} value={o.id}>{i + 1}. {label(o, pages).slice(0, 80)}</option>)}</optgroup>
          </select>
          {!author && selected && 'kind' in selected && selected.kind === 'page' && pages.has(selected.pageId) &&
            <a className="set-btn-ghost text-sm" href={pageUrl(spaceId,pages.get(selected.pageId)!)}>Open</a>}
          <button className="set-btn-ghost min-h-11 min-w-11" aria-label="Zoom out" title="Zoom out" onClick={() => setView(zoom(view, center(), 1 / 1.25))}><Minus size={16} /></button>
          <span className="text-xs tabular-nums">{Math.round(view.k * 100)}%</span>
          <button className="set-btn-ghost min-h-11 min-w-11" aria-label="Zoom in" title="Zoom in" onClick={() => setView(zoom(view, center(), 1.25))}><Plus size={16} /></button>
          <button className="set-btn-ghost" aria-label="Fit all" title="Fit all" onClick={() => locate()}><Scan size={17} /></button>
        </footer>
      </div>
      {members.length>1&&author?<MultiInspector board={board} items={members} edit={edit} close={()=>select('')}
        duplicate={copy} remove={clear} busy={!!busy}/>:selected && author && <Inspector key={selection} saved={!dirty} board={board} selected={selected} pages={pages} spaceId={spaceId} busy={!!busy}
        close={() => { select(''); stage.current?.focus(); }} locate={() => locate(selected)} edit={edit} />}
    </div>
    {panel==='files'&&<CanvasFiles board={board} space={spaceId} pages={pages} author={author} dirty={dirty} initialVersion={initialVersion} close={()=>{setInitialVersion(0);open(undefined);}}
      restore={b=>{edit(b);setInitialVersion(0);open(undefined);select('');locate(bounds([...b.objects,...b.frames.map(frameBox)]));}}/>}
    {panel==='compare'&&<Compare board={board} base={saved} space={spaceId} pages={pages} close={()=>open(undefined)} saved={accept} replace={edit}/>}
    {show && <Presentation board={board} spaceId={spaceId} links={links} pages={pages} close={() => present(false)} />}
  </section></CanvasSources>;
}
