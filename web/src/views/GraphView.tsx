import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AnimatePresence } from 'motion/react';
import { Frame, Link2Off, Network, Pause, Play, RefreshCw, RotateCcw, Sparkles, X } from 'lucide-react';
import GraphCanvas, { MASTERY_COLORS, type FlyToRequest, type GraphColorMode } from '../components/graph/GraphCanvas';
import { PullToRefresh } from '../components/PullToRefresh';
import { GraphSkeleton } from '../components/Skeleton';
import NodeCard from '../components/graph/NodeCard';
import { filterGraph } from '../lib/graph/filter';
import { pageLinks } from '../lib/graph/types';
import { createViewState } from '../lib/useViewState';
import { RelatedItems, SourceTrail, type Connections, type Trail } from '../components/Connections';
import { useRefresh } from '../lib/operation';
import { useGraphData } from '../lib/graph/useGraphData';
import { useApp } from '../stores/app';
import WorkspaceDialog from '../components/WorkspaceDialog';
import { api, ApiError } from '../lib/api';
import { MASTERY_LEGEND, masteryReason, type PageMastery } from '../lib/mastery';
import { assignmentUrl, reviewPlanUrl } from '../lib/learningPaths';
import { useApiResource } from '../lib/useApiResource';

interface LinkSuggestion {
  sourceId: string;
  sourceTitle: string;
  targetId: string;
  targetTitle: string;
}

const COLOR_KEY = 'set-graph-color';
const COLOR_MODES: { id: GraphColorMode; label: string }[] = [
  { id: 'clique', label: 'Groups' },
  { id: 'recency', label: 'Recent' },
  { id: 'mastery', label: 'Mastery' },
  { id: 'off', label: 'Plain' },
];

function MasteryNote({ entry, spaceId }: { entry?: PageMastery; spaceId: string }) {
  const label = MASTERY_LEGEND.find(l => l.state === entry?.state);
  const procedure = entry?.signals.procedure;
  const past = entry?.history;
  return (
    <div className="mt-3 border-t border-set-border pt-3 text-sm" role="status">
      <div className="flex items-center gap-2 font-medium text-set-text">
        <span className="size-2 rounded-full" style={{ backgroundColor: MASTERY_COLORS[entry?.state ?? 'untested'] }} aria-hidden />
        {label?.label ?? 'Untested'}
      </div>
      <p className="mt-1 text-set-dim">{masteryReason(entry)}</p>
      {procedure?.assigned && <Link className="inline-flex min-h-11 items-center font-medium underline underline-offset-4"
        to={assignmentUrl(spaceId,procedure)}>View current assignment · Edition {procedure.number}</Link>}
      {past && <section className="mt-3 border-t border-set-border pt-3 text-set-dim">
        <h4 className="font-medium text-set-text">Earlier achievements</h4>
        {!!past.quizzes && <p>Previous best quiz · {Math.floor(past.bestRatio * 1000) / 10}%</p>}
        {!!past.lessons && <p>Lessons completed · {past.lessons}</p>}
        {!!past.cards && <p>Flashcards retained · {past.cards}</p>}
        {!!past.checkpoints && <p>Checkpoints passed · {past.checkpoints}</p>}
        {!!past.releases && <>
          <p>Earlier releases · {past.acknowledged} acknowledged, {past.mastered} mastered</p>
          <Link className="inline-flex min-h-11 items-center underline underline-offset-4"
            to={'/app/space/' + spaceId + '/tasks?history=procedures'}>View previous assignments</Link>
        </>}
      </section>}
      {entry?.source === 'practice' && (
        <Link className="mt-1 inline-block py-1 font-medium text-set-accent underline-offset-4 hover:underline"
          to={reviewPlanUrl(spaceId, undefined, !!entry.signals.practice.again)}>
          {entry.signals.practice.again ? 'View questions marked Again' : 'View review plan'}
        </Link>
      )}
    </div>
  );
}

/** Knowledge graph: force-directed canvas with pan/zoom, hover, click-to-inspect. */
export default function GraphView() {
  const { spaceId } = useParams();
  return spaceId ? <MapView key={spaceId} spaceId={spaceId} /> : null;
}

const useMapSearch=createViewState(()=>'');
const useMapSelection=createViewState<string|null>(()=>null);
function MapView({ spaceId }: { spaceId: string }) {
  const navigate = useNavigate();
  const { data, error, refresh, cliques } = useGraphData(spaceId);
  const [filter, setFilter] = useMapSearch(spaceId);
  const [selectedId, setSelectedId] = useMapSelection(spaceId);
  const [colorMode, setColorMode] = useState<GraphColorMode>(
    () => (localStorage.getItem(COLOR_KEY) as GraphColorMode) || 'clique'
  );
  const [flyTo, setFlyTo] = useState<FlyToRequest | null>(null);
  const [resetSignal, setResetSignal] = useState(0);
  const [searchOpen, setSearchOpen] = useState(false);
  const searchWrapRef = useRef<HTMLDivElement>(null);

  // — new since your last visit —
  // read the previous visit stamp once, then stamp this visit; pages edited in
  // between get a ripple wave when the map opens
  const seenAtRef = useRef<number | null>(null);
  if (seenAtRef.current === null) {
    const key = `set-graph-seen:${spaceId ?? 'none'}`;
    seenAtRef.current = Number(localStorage.getItem(key) ?? 0);
    try {
      localStorage.setItem(key, String(Date.now()));
    } catch {
      /* ignore */
    }
  }
  const pulseIds = useMemo(() => {
    const seen = seenAtRef.current ?? 0;
    if (!seen || !data) return [];
    const fresh = data.nodes
      .filter((n) => n.updated_at && new Date(n.updated_at).getTime() > seen)
      .map((n) => n.id);
    return fresh.length > 20 ? [] : fresh; // a wave, not a fireworks show
  }, [data]);

  // — a brand-new neighborhood forms: celebrate it once —
  // clique ids are stable across sessions, so localStorage tells us which
  // community the map has never shown before
  const [celebrate, setCelebrate] = useState<{ ids: string[]; name: string } | null>(null);
  const cliquesSeenKey = `set-graph-cliques:${spaceId ?? 'none'}`;
  const cliquesSig = cliques ? cliques.cliques.map((c) => c.id).join(',') : '';
  useEffect(() => {
    if (!cliques) return;
    let prev: string[] = [];
    try {
      prev = JSON.parse(localStorage.getItem(cliquesSeenKey) ?? '[]');
    } catch {
      /* ignore */
    }
    const prevSet = new Set(prev);
    const fresh = prev.length ? cliques.cliques.find((c) => !prevSet.has(c.id)) : null;
    try {
      localStorage.setItem(cliquesSeenKey, JSON.stringify(cliques.cliques.map((c) => c.id)));
    } catch {
      /* ignore */
    }
    if (fresh) {
      setCelebrate({ ids: fresh.memberIds, name: fresh.name });
      setFlyTo({ ids: fresh.memberIds, nonce: Date.now() });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cliquesSig]);

  useEffect(() => {
    if (!celebrate) return;
    const t = window.setTimeout(() => setCelebrate(null), 9000);
    return () => window.clearTimeout(t);
  }, [celebrate]);

  // — growth playback —
  const births = useMemo(
    () => (data ? data.nodes.map((n) => (n.created_at ? new Date(n.created_at).getTime() : 0)) : []),
    [data]
  );
  const range = useMemo(() => {
    if (births.length === 0) return null;
    const t0 = Math.min(...births);
    const t1 = Date.now();
    return t1 - t0 < 1000 ? null : { t0, t1 }; // a graph born in one moment has no story
  }, [births]);
  const [playhead, setPlayhead] = useState<number | null>(null); // null = living in the present
  const [playing, setPlaying] = useState(false);
  const playheadRef = useRef<number | null>(null);
  playheadRef.current = playhead;

  useEffect(() => {
    if (!playing || !range) return;
    const dur = 12000;
    const start = performance.now();
    const from = playheadRef.current ?? range.t0;
    let raf = 0;
    const step = (now: number) => {
      const p = Math.min(1, (now - start) / dur);
      setPlayhead(from + (range.t1 - from) * p);
      if (p < 1) raf = requestAnimationFrame(step);
      else setPlaying(false);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [playing, range]);

  // — loose pages —
  const loose = useMemo(() => data?.nodes.filter((n) => (n.deg ?? 0) === 0) ?? [], [data]);
  const [panel, setPanel] = useState<'groups' | 'loose' | 'suggestions'>();
  const [linkError, setLinkError] = useState<string | LinkSuggestion>('');
  const space = useApp(s => s.spaces.find(item => item.id === spaceId));
  const canLink = space?.role === 'owner' || space?.role === 'editor' || !!space?.permissions?.includes('pages');
  const { data: links, update, reload: reloadSuggestions } = useApiResource<{ suggestions: LinkSuggestion[] }>(
    canLink ? '/spaces/' + spaceId + '/link-suggestions' : null
  );
  const suggestions = links?.suggestions ?? [];
  const [applying, setApplying] = useState<string | null>(null);
  async function applySuggestion(s: LinkSuggestion) {
    if (!canLink || applying) return;
    setLinkError('');
    setApplying(s.sourceId + '→' + s.targetId);
    try {
      await api.post('/spaces/' + spaceId + '/link-suggestions/apply', { sourceId: s.sourceId, targetId: s.targetId });
      update(prev => ({ suggestions: prev.suggestions.filter(other => other !== s) }));
      if (suggestions.length === 1) setPanel(undefined);
      refresh();
    } catch (error) {
      if (error instanceof ApiError && error.status === 422) setLinkError(s);
      else if (error instanceof ApiError && [404, 409].includes(error.status)) {
        setLinkError('The page changed. Check the latest suggestions.');
        reloadSuggestions();
      } else setLinkError('Couldn’t confirm this link. Check the page before trying again.');
    } finally { setApplying(null); }
  }

  const revealedCount =
    playhead == null ? (data?.nodes.length ?? 0) : births.filter((b) => b <= playhead).length;

  const pickColorMode = (m: GraphColorMode) => {
    setColorMode(m);
    localStorage.setItem(COLOR_KEY, m);
  };

  const { data: evidence, reload: loadMastery, error: masteryError } = useApiResource<{ mastery: Record<string, PageMastery> }>(
    colorMode === 'mastery' && spaceId ? `/spaces/${spaceId}/mastery` : null
  );
  useEffect(() => {
    if (colorMode !== 'mastery') return;
    window.addEventListener('focus', loadMastery);
    window.addEventListener('set:remote-page-update', loadMastery);
    return () => {
      window.removeEventListener('focus', loadMastery);
      window.removeEventListener('set:remote-page-update', loadMastery);
    };
  }, [colorMode, loadMastery]);
  const mastery = useMemo(() => evidence
    ? Object.fromEntries(Object.entries(evidence.mastery).map(([id, v]) => [id, v.state])) : null, [evidence]);
  const refreshAll = useCallback(() => {
    refresh();
    reloadSuggestions();
    loadMastery();
  }, [refresh, reloadSuggestions, loadMastery]);

  const filtered = useMemo(() => (data ? filterGraph(data, filter) : null), [data, filter]);
  const visibleIds = useMemo(() => new Set(filtered?.nodes.map((n) => n.id) ?? []), [filtered]);
  const masteryCounts = useMemo(() => {
    const counts = { mastered: 0, learning: 0, decaying: 0, untested: 0 };
    if (mastery) for (const id of visibleIds) counts[mastery[id] ?? 'untested']++;
    return counts;
  }, [mastery, visibleIds]);

  // search picks: pages whose title contains the query, best first
  const matches = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q || !data) return [];
    return data.nodes
      .filter((n) => n.title.toLowerCase().includes(q))
      .sort((a, b) => a.title.toLowerCase().indexOf(q) - b.title.toLowerCase().indexOf(q))
      .slice(0, 8);
  }, [data, filter]);

  const selected = data?.nodes.find((n) => n.id === selectedId) ?? null;
  const selectedClique = selectedId ? cliques?.byNode.get(selectedId) : undefined;
  const {outgoing,backlinks}=useMemo(()=>pageLinks(data,selectedId),[data,selectedId]);
  const linked=useApiResource<{connections?:Connections;trail?:Trail}>(
    selected ? '/pages/'+selected.id+'/backlinks?references=1' : null);
  useRefresh(['set:issue-updated','set:canvas-updated','set:memory-updated','set:training-changed','set:remote-page-update'],linked.reload);
  const references=linked.error?undefined:linked.data;

  const flyToNode = (id: string) => {
    setSearchOpen(false);
    setPlaying(false);
    setPlayhead(null);
    setSelectedId(id);
    setFlyTo({ ids: [id], nonce: Date.now() });
  };

  function closePage() {
    setSelectedId(null);
    searchWrapRef.current?.querySelector('input')?.focus({ preventScroll: true });
    setSearchOpen(false);
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        if (searchOpen) {
          searchWrapRef.current?.querySelector('input')?.focus();
          setSearchOpen(false);
        }
        else if (selectedId) closePage();
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      if (!searchWrapRef.current?.contains(e.target as Node)) setSearchOpen(false);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onPointerDown);
    };
  }, [searchOpen, selectedId]);

  const openPage = (id: string) => {
    if (spaceId) navigate(`/app/space/${spaceId}/page/${id}`);
  };

  if (error && !data) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
        <Network size={28} className="text-set-dim" />
        <div>
          <p className="text-sm text-set-text">Couldn't load the graph</p>
          <p className="mt-1 max-w-sm text-xs text-set-dim">{error}</p>
        </div>
        <button className="set-btn-primary" onClick={refresh}>
          <span className="inline-flex items-center gap-1.5">
            <RefreshCw size={13} /> Retry
          </span>
        </button>
      </div>
    );
  }

  if (!filtered) {
    return (
      <div className="h-full">
        <GraphSkeleton />
      </div>
    );
  }

  if (data!.nodes.length === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
        <Network size={28} className="text-set-dim" />
        <div>
          <p className="text-sm text-set-text">Nothing to graph yet</p>
          <p className="mt-1 max-w-sm text-xs leading-relaxed text-set-dim">
            Link pages with{' '}
            <code className="rounded bg-set-panel2 px-1 py-0.5">[[wiki links]]</code> to see their connections.
          </p>
        </div>
        <button className="set-btn-primary" onClick={() => spaceId && navigate(`/app/space/${spaceId}/pages`)}>
          Go to pages
        </button>
      </div>
    );
  }

  const focused = filter.trim().length > 0;

  return (
    <PullToRefresh onRefresh={refreshAll} stretch>
    <div className="relative flex h-full flex-col">
      <h1 className="sr-only">Graph</h1>
      <div className="relative z-30 flex shrink-0 flex-wrap items-center gap-2 border-b border-set-border bg-set-panel p-2 sm:px-4">
        <div ref={searchWrapRef} className="relative z-10 min-w-0 flex-1 basis-40 sm:max-w-72"
          onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setSearchOpen(false); }}>
          <input className="set-input min-h-11 w-full pr-11"
            aria-label="Search the map" placeholder="Search the map" value={filter} autoComplete="off"
            onChange={e => {
              setFilter(e.target.value);
              setSelectedId(null);
              setSearchOpen(true);
            }}
            onFocus={() => setSearchOpen(true)}
            onKeyDown={e => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === 'Enter' && matches.length > 0) {
                e.preventDefault();
                flyToNode(matches[0].id);
              }
              if (e.key === 'ArrowDown' && matches.length > 0) {
                e.preventDefault();
                searchWrapRef.current?.querySelector<HTMLButtonElement>('[data-match]')?.focus();
              }
            }}
          />
          {focused && <button className="absolute right-0 top-0 grid size-11 place-items-center text-set-dim hover:text-set-text"
            aria-label="Clear search" onClick={() => { setFilter(''); searchWrapRef.current?.querySelector('input')?.focus(); }}>
            <X size={16} aria-hidden />
          </button>}
          {searchOpen && matches.length > 0 && <div className="absolute left-0 top-full mt-1 max-h-[45dvh] w-80 max-w-[calc(100vw-2rem)] overflow-y-auto rounded-xl border border-set-border bg-set-panel shadow-pop">
            {matches.map(n => <button type="button" key={n.id} data-match
              className="flex min-h-11 w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-set-panel2"
              onMouseDown={e => e.preventDefault()} onClick={() => flyToNode(n.id)}>
              <span className="break-words">{n.title}</span>
            </button>)}
          </div>}
        </div>
        {colorMode === 'clique' && !!cliques?.cliques.length && <button className="set-btn-ghost inline-flex min-h-11 items-center gap-1.5 text-sm"
          onClick={() => setPanel('groups')} aria-haspopup="dialog" aria-label="Neighborhoods" title="Neighborhoods">
          <Network size={17} aria-hidden /><span className="max-lg:hidden">Neighborhoods</span><span aria-hidden>{cliques.cliques.length}</span>
        </button>}
        <div role="group" aria-label="Color pages by" className="flex w-full items-center sm:w-auto">
          {COLOR_MODES.map(m => <button key={m.id} onClick={() => pickColorMode(m.id)} aria-pressed={colorMode === m.id}
            className="min-h-11 flex-1 rounded-lg px-1.5 text-sm font-medium text-set-dim hover:bg-set-panel2 aria-pressed:bg-set-accent/10 aria-pressed:text-set-accent sm:px-3">
            {m.label}
          </button>)}
        </div>
        <span className="ml-auto hidden text-xs tabular-nums text-set-dim xl:inline">
          {filtered.nodes.length} {filtered.nodes.length === 1 ? 'page' : 'pages'} · {filtered.edges.length} {filtered.edges.length === 1 ? 'link' : 'links'}
        </span>
        {colorMode === 'mastery' && masteryError && <p className="w-full text-sm text-set-err" role="alert">
          {evidence ? 'Couldn’t refresh mastery.' : 'Couldn’t load mastery.'}{' '}
          <button className="min-h-11 underline" onClick={loadMastery}>Retry</button>
        </p>}
        {colorMode === 'mastery' && !masteryError && !evidence && <span role="status" className="text-sm text-set-dim">Loading mastery…</span>}
        {colorMode === 'mastery' && evidence && <div className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-1 text-xs tabular-nums text-set-dim">
          {MASTERY_LEGEND.map(l => <span key={l.state} className="flex items-center gap-1">
            <span className="size-2 rounded-full" style={{ backgroundColor: MASTERY_COLORS[l.state] }} aria-hidden />
            {l.label} <span className="text-set-text">{masteryCounts[l.state]}</span>
          </span>)}
        </div>}
        {colorMode === 'recency' && <div className="flex w-full flex-wrap gap-x-3 gap-y-1 px-1 text-xs text-set-dim">
          {['Today', 'This week', 'This month', 'Older'].map((label, index) => <span key={label} className="flex items-center gap-1">
            <span className="size-2 rounded-full" style={{ background: ['#8affc1','#7ee2a8','#6c8cff','#8b93a5'][index] }} aria-hidden />{label}
          </span>)}
        </div>}
      </div>
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden md:flex-row">
      <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden">
      {filtered.nodes.length === 0 && <p role="status" className="pointer-events-none absolute inset-0 z-10 m-auto h-fit text-center text-sm text-set-dim">No matching pages.</p>}
      <div className={'absolute right-3 z-10 flex gap-1.5 '+(selected?'bottom-2 md:bottom-24 md:flex-col':'bottom-24 flex-col')}>
        <button
          className="set-btn grid size-11 place-items-center p-0 text-set-dim hover:text-set-text"
          onClick={() => setFlyTo({ ids: [...visibleIds], nonce: Date.now() })}
          title="Fit everything on screen"
          aria-label="Fit everything on screen"
        >
          <Frame size={16} />
        </button>
        <button
          className="set-btn grid size-11 place-items-center p-0 text-set-dim hover:text-set-text"
          onClick={() => setResetSignal((n) => n + 1)}
          title="Reset layout and unpin all pages"
          aria-label="Reset layout"
        >
          <RotateCcw size={16} />
        </button>
        {range && playhead == null && (
          <button
            className="set-btn grid size-11 place-items-center p-0 text-set-dim hover:text-set-text"
            onClick={() => {
              setPlayhead(range.t0);
              setPlaying(true);
            }}
            title="Replay page history"
            aria-label="Watch it grow"
          >
            <Play size={16} />
          </button>
        )}
      </div>
      {playhead == null && <div className="absolute bottom-3 left-3 z-10 flex flex-col items-start gap-1 md:bottom-[8.25rem]">
        {canLink && suggestions.length > 0 && <button className="set-btn inline-flex min-h-11 items-center gap-2 text-sm"
          aria-haspopup="dialog" onClick={() => { setLinkError(''); setPanel('suggestions'); }}>
          <Sparkles size={15} aria-hidden /> Suggestions · {suggestions.length}
        </button>}
        {loose.length > 0 && <button className="set-btn inline-flex min-h-11 items-center gap-2 text-sm"
          aria-haspopup="dialog" onClick={() => setPanel('loose')}>
          <Link2Off size={15} aria-hidden /> Loose pages · {loose.length}
        </button>}
      </div>}
      {panel && <WorkspaceDialog title={{ groups: 'Neighborhoods', suggestions: 'Suggested links', loose: 'Loose pages' }[panel]}
        close={() => setPanel(undefined)} busy={!!applying}>
        {panel === 'groups' && cliques?.cliques.map(c => <button type="button" key={c.id}
          className="flex min-h-11 w-full items-center gap-3 rounded-lg px-2 text-left text-sm hover:bg-set-panel2"
          onClick={() => { setPanel(undefined); setFilter(''); setFlyTo({ ids: c.memberIds, nonce: Date.now() }); }}>
          <span className="size-2 shrink-0 rounded-full" style={{ background: 'hsl(' + c.hue + ' 75% 62%)' }} aria-hidden />
          {c.name}<span className="ml-auto text-set-dim">{c.memberIds.length}</span>
        </button>)}
        {panel === 'loose' && loose.map(n => <button key={n.id} className="block min-h-11 w-full break-words rounded-lg px-2 py-1.5 text-left text-sm hover:bg-set-panel2"
          onClick={() => { setPanel(undefined); setFilter(''); flyToNode(n.id); }}>{n.title}</button>)}
        {panel === 'suggestions' && canLink && <>
          <p className="mb-2 text-sm text-set-dim">Adding a link edits the page that mentions the title.</p>
          {linkError && <p role="alert" className="mb-2 text-sm text-set-err">
            {typeof linkError === 'string' ? linkError : <>To keep the formatting, add this link on the page.{' '}
              <Link className="inline-flex min-h-11 items-center font-medium underline"
                to={'/app/space/' + spaceId + '/page/' + linkError.sourceId}>Open page</Link></>}
          </p>}
          {suggestions.map(s => {
            const key = s.sourceId + '→' + s.targetId;
            return <div key={key} className="flex items-center gap-3 border-t border-set-border py-2 text-sm">
              <span className="min-w-0 flex-1 break-words"><strong>{s.sourceTitle}</strong> mentions {s.targetTitle}</span>
              <button className="set-btn min-h-11" disabled={!!applying} onClick={() => void applySuggestion(s)}
                aria-label={'Link ' + s.sourceTitle + ' to ' + s.targetTitle}>{applying === key ? 'Adding…' : 'Add link'}</button>
            </div>;
          })}
        </>}
      </WorkspaceDialog>}
      {/* growth playback bar (the corner play button opens it) */}
      {range && playhead != null && (
        <div className="absolute inset-x-2 bottom-3 z-20 mx-auto max-w-md">
          <div className="flex items-center gap-2 rounded-xl border border-set-border bg-set-panel shadow-pop">
              <button
                className="grid size-11 shrink-0 place-items-center text-set-dim hover:text-set-text"
                onClick={() => setPlaying((p) => !p)}
                aria-label={playing ? 'Pause' : 'Play'}
              >
                {playing ? <Pause size={14} /> : <Play size={14} />}
              </button>
              <input
                type="range"
                min={0}
                max={1000}
                value={Math.round(((playhead ?? range.t0) - range.t0) / Math.max(1, range.t1 - range.t0) * 1000)}
                onChange={(e) => {
                  setPlaying(false);
                  setPlayhead(range.t0 + ((range.t1 - range.t0) * Number(e.target.value)) / 1000);
                }}
                className="min-h-11 min-w-0 flex-1 accent-set-accent"
                aria-label="Scrub through time"
              />
              <span className="shrink-0 text-center text-xs whitespace-nowrap text-set-dim">
                {revealedCount} {revealedCount === 1 ? 'page' : 'pages'} ·{' '}
                {playhead != null
                  ? new Date(playhead).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
                  : ''}
              </span>
              <button
                className="grid size-11 shrink-0 place-items-center text-set-dim hover:text-set-text"
                onClick={() => {
                  setPlaying(false);
                  setPlayhead(null);
                }}
                aria-label="Back to today"
                title="Back to today"
              >
                <X size={14} />
              </button>
          </div>
        </div>
      )}
      {celebrate && (
        <div className="absolute bottom-[4.25rem] left-1/2 z-20 -translate-x-1/2">
          <div className="rounded-full border border-set-accent/40 bg-set-panel/95 px-3.5 py-1.5 text-xs text-set-text shadow-pop backdrop-blur">
            New neighborhood · <span className="font-medium">{celebrate.name}</span>
          </div>
        </div>
      )}
      <GraphCanvas
        data={data!}
        visibleIds={visibleIds}
        selectedId={selectedId}
        cliques={cliques}
        colorMode={colorMode}
        mastery={mastery}
        flyTo={flyTo}
        pinsKey={spaceId ? `set-graph-pins:${spaceId}` : undefined}
        resetSignal={resetSignal}
        reveal={playhead}
        pulseIds={playhead == null ? celebrate?.ids ?? pulseIds : []}
        onSelect={id => id ? flyToNode(id) : setSelectedId(null)}
        onOpen={openPage}
      />
      </div>
      <AnimatePresence>
        {selected && (
          <NodeCard
            node={selected}
            outgoing={outgoing}
            backlinks={backlinks}
            workingCopy={references?.trail?.workingCopy}
            related={references?.connections && <RelatedItems space={spaceId} data={references.connections} inline/>}
            clique={selectedClique}
            onClose={closePage}
            onOpen={openPage}
            onSelect={(id) => { setFilter('');flyToNode(id); }}
            onFocusNeighborhood={() => {
              setFilter(selected.title);
              setSelectedId(null);
            }}
          >
            {linked.error && <p role="alert" className="text-sm">
              Couldn’t check references. <button className="min-h-11 underline" onClick={linked.reload}>Retry</button>
            </p>}
            {references?.trail && <SourceTrail space={spaceId} page={selected.id} trail={references.trail} graph/>}
            {colorMode === 'mastery' && evidence && spaceId && (
              <MasteryNote entry={evidence.mastery[selected.id]} spaceId={spaceId} />
            )}
          </NodeCard>
        )}
      </AnimatePresence>
      </div>
    </div>
    </PullToRefresh>
  );
}
