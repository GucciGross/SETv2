import H5PCollection from '../components/h5p/H5PCollection';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MutableRefObject } from 'react';
import { SourceCards } from '../components/h5p/SourceCards';
import { Link, useParams, useNavigate, useSearchParams } from 'react-router-dom';
import NotebookCitations, { type Citation } from '../components/NotebookCitations';
import { api, ApiError, sse } from '../lib/api';
import { useApiResource } from '../lib/useApiResource';
import { useApp } from '../stores/app';
import { notebookAccess } from '../lib/notebookAccess';
import NotebookSources from '../components/NotebookSources';
import './NotebookView.css';
import NotebookDetails, { type ChunkDraft } from '../components/NotebookDetails';
import NotebookReader from '../components/NotebookReader';
import { isRunNotebook } from '../lib/utils';
import { useRememberVisit } from '../lib/useRecentWork';
import AskAgent from '../components/AskAgent';
import { useAgentContext } from '@copilotkit/react-core/v2';
import {
  Puzzle, RefreshCw, Layers, MessageSquare,
  Network, Clock, BookOpen, GraduationCap, ChevronDown, BookMarked,
} from 'lucide-react';
import RecorderModal from '../components/Recorder';

interface ChatMsg { role: 'user' | 'assistant'; text: string; citations?: Citation[]; failed?: boolean }

export default function NotebookView() {
  const { spaceId, nbId } = useParams();
  const userId = useApp(s => s.user?.id);
  if (!spaceId || !nbId || !userId) return null;
  // Notebook state, including the chat session, belongs to a single route.
  return <Notebook key={`${userId}/${spaceId}/${nbId}`} spaceId={spaceId} nbId={nbId} />;
}

function Notebook({ spaceId, nbId }: { spaceId: string; nbId: string }) {
  const space = useApp(s => s.currentSpaceId === spaceId ? s.spaces.find(item => item.id === spaceId) : undefined);
  const access = notebookAccess(space);
  const cloud = !!space?.cloud;
  const [notebook, setNotebook] = useState<any>(null);
  const [unavailable, setUnavailable] = useState(false);
  useRememberVisit(spaceId, 'notebook', !unavailable && !isRunNotebook(notebook) ? notebook?.id : undefined);
  const request = useRef<AbortController>();
  const [sources, setSources] = useState<any[]>([]);
  const cardWarning = useRef('');
  const [chunkDraft, setChunkDraft] = useState<ChunkDraft>();
  const [selectedSource, setSelectedSource] = useState<string | null>(null);
  const [reading, setReading] = useState<string | null>(null);
  const [params, setParams] = useSearchParams();
  const linkedSource = params.get('source');
  const linkedChunk = linkedSource && params.get('chunk');
  const linkedBook = sources.some(s => s.id === linkedSource);
  const requestedTab = linkedChunk && linkedBook ? 'chunks' : params.get('tab');
  const tab = requestedTab && ['chunks', 'views', 'study', 'h5p', ...(access.chat ? ['chat'] : [])].includes(requestedTab)
    ? requestedTab : 'sources';
  function setTab(id: string) {
    const next = new URLSearchParams(params);
    next.delete('source');
    next.delete('chunk');
    if (id === 'sources') next.delete('tab');
    else next.set('tab', id);
    setParams(next, { replace: true });
  }
  useEffect(() => {
    if (!linkedChunk || !linkedBook) return;
    setSelectedSource(linkedSource);
  }, [linkedSource, linkedChunk, linkedBook]);
  // Resolve the link against the list already authorized for this notebook.
  // Never fetch an arbitrary source ID from a prompt or query string.
  const selectedText = sources.find(source => source.id === (reading ?? (linkedChunk ? null : linkedSource)));
  function closeReader() {
    setReading(null);
    if (linkedSource) {
      const next = new URLSearchParams(params);
      next.delete('source');
      next.delete('chunk');
      setParams(next, { replace: true });
    }
  }
  const [recording, setRecording] = useState<true | File>();
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');

  useAgentContext({
    description: 'The research notebook on screen',
    value: notebook ? JSON.stringify({ id: notebook.id, title: notebook.title, sources: sources.map((x: any) => x.title ?? x.name ?? x.id) }) : '(no notebook open)',
  });

  const load = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    try {
      const r = await api.get(`/notebooks/${nbId}`, controller.signal);
      if (controller.signal.aborted) return;
      if (r.notebook?.id !== nbId || r.notebook.space_id !== spaceId) {
        setNotebook(null);
        setSources([]);
        setUnavailable(true);
        return;
      }
      setUnavailable(false);
      setNotebook(r.notebook);
      setSources(r.sources);
      setSelectedSource(id => r.sources.some((s: { id: string }) => s.id === id) ? id : r.sources[0]?.id ?? null);
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof ApiError && [401, 403, 404].includes(error.status)) {
        setNotebook(null);
        setSources([]);
      }
      setUnavailable(true);
    } finally {
      if (request.current === controller) request.current = undefined;
    }
  }, [nbId, spaceId]);

  useEffect(() => {
    load();
    return () => request.current?.abort();
  }, [load]);

  useEffect(() => {
    if (!sources.some(s => ['pending', 'chunking', 'embedding'].includes(s.status))) return;
    const timer = window.setInterval(() => { if (!request.current) load(); }, 1500);
    return () => window.clearInterval(timer);
  }, [load, sources]);

  if (!notebook && unavailable) return <div className="p-8 text-set-dim">
    <p role="alert">This notebook is unavailable in this workspace.</p>
    <button type="button" className="set-btn mt-3" onClick={load}>Retry</button>
  </div>;
  if (!notebook) return <div className="p-8 text-set-dim" role="status">Loading notebook…</div>;

  async function exportCitations() {
    if (exporting || !sources.length) return;
    setExporting(true);
    setExportError('');
    try {
      const res = await api.raw('/notebooks/' + nbId + '/export.bib');
      if (!res.ok) throw Error();
      const link = document.createElement('a');
      link.href = URL.createObjectURL(await res.blob());
      link.download = (notebook.title || 'notebook').replace(/[^\w.-]+/g, '_') + '.bib';
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    } catch {
      setExportError('Couldn’t export citations.');
    } finally { setExporting(false); }
  }

  const tabs = [
    { id: 'sources', label: 'Sources', icon: BookOpen },
    { id: 'chunks', label: 'Chunks', icon: Layers },
    { id: 'chat', label: 'Chat', icon: MessageSquare },
    { id: 'views', label: 'Knowledge views', icon: Network },
    { id: 'study', label: 'Study', icon: GraduationCap },
    { id: 'h5p', label: 'Interactive', icon: Puzzle },
  ] as const;
  const indexed = sources.some(s => s.status === 'ready' && Number(s.chunk_count) > 0);

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto">
      <div className="shrink-0 border-b border-set-border">
        <header className="notebook-header mx-auto w-full max-w-[60rem] px-4 pt-4 sm:px-8 sm:pt-7">
          <NotebookDetails cardWarning={cardWarning} chunkDraft={chunkDraft} notebook={notebook} canEdit={access.notebooks} onSaved={saved => {
            request.current?.abort();
            request.current = undefined;
            setNotebook(saved);
          }}>
            {sources.length > 0 && <span className="text-xs tabular-nums max-[359px]:sr-only">{sources.length} {sources.length === 1 ? 'source' : 'sources'}</span>}
            {!isRunNotebook(notebook) && indexed &&
              <AskAgent spaceId={spaceId} source={{ kind: 'notebook', id: nbId, title: notebook.title }} />}
            {sources.length > 0 && <button type="button" className="set-btn-ghost inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 px-1"
              disabled={exporting} onClick={exportCitations} title="Download every source as a .bib file">
              <BookMarked size={16} aria-hidden /> <span className="max-sm:sr-only">{exporting ? 'Exporting…' : 'Export citations'}</span>
            </button>}
          </NotebookDetails>
          {exportError && <p className="text-sm text-set-err" role="alert">{exportError}{' '}
            <button type="button" className="min-h-11 underline" onClick={exportCitations}>Retry</button>
          </p>}
          {unavailable && <p className="text-sm text-set-err" role="alert">Couldn’t refresh this notebook.{' '}
            <button type="button" className="min-h-11 underline" onClick={load}>Retry</button>
          </p>}
          <div role="group" aria-label="Notebook sections" className="notebook-sections">
            {tabs.filter(t => t.id !== 'chat' || access.chat).map(({ id, icon: Icon, label }) => (
              <button type="button" key={id} aria-label={label} aria-pressed={tab === id}
                className="flex min-h-11 items-center justify-center gap-2 text-sm font-medium text-set-dim hover:text-set-text aria-pressed:text-set-accent"
                onClick={() => { if (id !== tab) setTab(id); }}>
                <Icon size={15} aria-hidden />
                {id === 'views' ? <span><span>Knowledge </span>views</span> : label}
              </button>
            ))}
          </div>
        </header>
      </div>

      <div className="min-h-48 flex-1 overflow-hidden">
        <div hidden={tab !== 'sources'} className="h-full overflow-y-auto">
          <NotebookSources spaceId={spaceId} nbId={nbId} cloud={cloud} canEdit={access.sources}
            sources={sources} reload={load} onRead={id => { if (!chunkDraft) setSelectedSource(id); setReading(id); }}
            draftSource={chunkDraft?.sourceId} returnToEdit={() => setTab('chunks')} onRecord={file => setRecording(file ?? true)} />
        </div>
        {(tab === 'chunks' || chunkDraft) && <div hidden={tab !== 'chunks'} className="h-full">
          <ChunkInspector canEdit={access.sources} key={selectedSource + '/' + access.sources} onDraft={setChunkDraft}
            sourceLink={linkedSource === selectedSource ? linkedChunk : null}
            cards={access.h5p && !isRunNotebook(notebook) ? { spaceId, nbId, cardWarning } : undefined}
            sources={sources} selectedSource={selectedSource} setSelectedSource={setSelectedSource} />
        </div>}
        {access.chat && <div hidden={tab !== 'chat'} className="h-full">
          <NotebookChat notebookId={nbId} spaceId={spaceId} sources={sources} />
        </div>}
        {tab === 'views' && <KnowledgeViews notebookId={nbId} />}
        {tab === 'h5p' && <div className="h-full overflow-y-auto px-4 pb-8 max-w-4xl mx-auto">
          <H5PCollection leaveWarning={cardWarning} spaceId={spaceId} placement={{ kind: 'notebook', id: nbId }} sources={sources} />
        </div>}
        {tab === 'study' && <div className="h-full overflow-y-auto"><StudyGenerator indexed={indexed} canGenerate={access.generate} notebookId={nbId} spaceId={spaceId} /></div>}
      </div>

      {linkedSource && !linkedBook && !selectedText && <div role="alert" className="flex items-center justify-between gap-2 border-t border-set-border px-4 text-sm">
        This source is no longer available in this notebook.
        <button className="set-btn-ghost min-h-11" onClick={closeReader}>Dismiss</button>
      </div>}
      {selectedText && <NotebookReader key={selectedText.id} source={selectedText} notebookId={nbId} close={closeReader}
        spaceId={spaceId} editTags={space?.role === 'owner' || space?.role === 'editor'}
        saved={tags => setSources(rows => rows.map(s => s.id === selectedText.id ? { ...s, tags } : s))}/>}
      {access.sources && recording && nbId && (
        <RecorderModal
          spaceId={spaceId}
          notebook={notebook}
          file={recording === true ? undefined : recording}
          sourceOnly={space?.role !== 'editor' && space?.role !== 'owner'}
          onClose={() => setRecording(undefined)}
          onSaved={() => {
            window.dispatchEvent(new Event('set:space-meta-changed'));
            load();
            setTab('sources');
          }}
        />
      )}
    </div>
  );
}

type NotebookChunk = { id: string; idx: number; heading: string | null; page_label?: string; content: string };

function ChunkInspector({ canEdit, sources, selectedSource, setSelectedSource, sourceLink, cards, onDraft }: {
  canEdit: boolean; sources: { id: string; name: string; kind: string; status: string }[];
  onDraft: (draft?: ChunkDraft) => void;
  sourceLink: string | null;
  cards?: { spaceId: string; nbId: string; cardWarning: MutableRefObject<string> };
  selectedSource: string | null; setSelectedSource: (id: string) => void;
}) {
  const chunks = useApiResource<{ chunks: NotebookChunk[] }>(selectedSource ? '/sources/' + selectedSource + '/chunks' : null);
  const [editing, setEditing] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState<{ id: string; error?: boolean; text: string }>();

  const [building, build] = useState('');
  const jump = useRef<HTMLDivElement>(null);
  const entry = useRef<HTMLHeadingElement>(null);
  const opener = useRef<HTMLButtonElement>();
  const source = sources.find(row => row.id === selectedSource);
  const changed = !!editing && chunks.data?.chunks.find(row => row.id === editing)?.content !== text;
  const saving = !!editing && busy === editing;
  useLayoutEffect(() => {
    if (!selectedSource || !(changed || saving)) return;
    onDraft({ sourceId: selectedSource, saving });
    return () => onDraft(undefined);
  }, [changed, saving, onDraft, selectedSource]);
  const found = !!sourceLink && chunks.data?.chunks.some(row => row.id === sourceLink);
  useEffect(() => {
    if (found && jump.current) {
      jump.current.focus({ preventScroll: true });
      jump.current.scrollIntoView({ block: 'center' });
    }
  }, [found, sourceLink]);
  useEffect(() => {
    if (building) entry.current?.focus();
    else if (opener.current) { opener.current.focus(); opener.current = undefined; }
  }, [building]);

  async function update(id: string, action: 'save' | 'embed') {
    if (busy || !canEdit) return;
    setBusy(id);
    setMessage(undefined);
    try {
      const result = action === 'save'
        ? await api.patch('/chunks/' + id, { content: text })
        : await api.post('/chunks/' + id + '/reembed');
      if (!result?.ok) throw Error();
      if (action === 'save') {
        chunks.update(list => ({ chunks: list.chunks.map(c => c.id === id ? { ...c, content: text } : c) }));
        setEditing(null);
      }
      setMessage({ id, text: action === 'save' ? 'Saved. Re-embed this chunk to update semantic search.' : 'Embedding updated for this chunk.' });
    } catch {
      setMessage({ id, error: true, text: action === 'save'
        ? 'Couldn’t save this edit. Your text is still here. Try saving again.'
        : 'Couldn’t confirm the embedding update. Check your provider settings and try again.' });
    } finally { setBusy(''); }
  }
  return (
    <div className="h-full flex flex-col md:flex-row">
      <div className="md:w-60 max-md:max-h-40 shrink-0 bg-set-panel border-b md:border-r border-set-border overflow-y-auto p-3">
        <h2 className="text-sm font-semibold mb-2">Sources · {sources.length}</h2>
        {sources.map(s => <button key={s.id} disabled={!!busy || !!editing || !!building} aria-pressed={selectedSource === s.id}
          className="w-full min-h-11 text-left px-2 py-1.5 rounded-md text-sm truncate aria-pressed:bg-set-accent/15 aria-pressed:text-set-accent hover:bg-set-panel2"
          onClick={() => setSelectedSource(s.id)}>
          <span className="text-xs text-set-dim mr-2 uppercase">{s.kind}</span>{s.name}
        </button>)}
        {!sources.length && <p className="text-xs text-set-dim p-2">No sources yet.</p>}
      </div>
      <div className="min-w-0 min-h-0 flex-1 overflow-y-auto p-4 md:p-6 space-y-3">
        {canEdit && selectedSource && <p className="text-sm text-set-dim">Edit individual chunks here. Re-embedding uses the workspace’s configured embedding provider, if available.</p>}
        {chunks.loading && <p role="status">Loading source…</p>}
        {chunks.error && <p role="alert">Couldn’t load this source. <button type="button" className="set-btn min-h-11" onClick={chunks.reload}>Retry</button></p>}
        {sourceLink && !chunks.loading && !chunks.error && !found &&
          <p role="alert">This passage is no longer in the index. Check the current text below.</p>}
        {chunks.data?.chunks.map(c => <div key={c.id} ref={sourceLink === c.id ? jump : undefined}
          tabIndex={sourceLink === c.id ? -1 : undefined}
          className={'set-card p-4' + (sourceLink === c.id ? ' ring-2 ring-set-accent' : '')}>
          <div className="flex flex-wrap items-center gap-2 text-sm text-set-dim mb-2">
            <span className="set-chip border-set-border">#{c.idx}</span>
            {c.heading && <span className="min-w-0 break-words font-medium text-set-text">{c.heading}</span>}
            {c.page_label && <span>{c.page_label}</span>}
            {sourceLink === c.id && <span className="font-medium text-set-accent">Linked passage</span>}
            {canEdit && !building && <div className="ml-auto flex items-center gap-2">
              {editing === c.id ? <>
                <button className="set-btn-ghost min-h-11" disabled={!!busy} onClick={() => {
                  setEditing(null); setMessage(undefined);
                }}>Cancel</button>
                <button className="set-btn-primary min-h-11" disabled={!!busy || !text.trim()} onClick={() => update(c.id, 'save')}>
                  {busy ? 'Saving…' : 'Save'}
                </button>
              </> : <>
                <button className="set-btn-ghost min-h-11" disabled={!!busy || !!editing} onClick={() => {
                  setEditing(c.id); setText(c.content); setMessage(undefined);
                }}>Edit</button>
                <button className="set-btn-ghost inline-flex min-h-11 items-center gap-1.5" disabled={!!busy || !!editing}
                  onClick={() => update(c.id, 'embed')}>
                  <RefreshCw size={14} aria-hidden/>{busy === c.id ? 'Updating…' : 'Re-embed'}
                </button>
              </>}
            </div>}
          </div>
          {canEdit && editing === c.id ?
            <textarea aria-label={'Chunk ' + c.idx} className="set-input h-40 text-base" readOnly={!!busy} value={text} onChange={e => setText(e.target.value)} />
            : <div className="text-sm leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">{c.content}</div>}
          {cards && source?.status === 'ready' && !editing &&
            <button type="button" className={building ? 'hidden' : 'mt-1 inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-set-accent hover:underline'}
              disabled={!!busy} onClick={e => { opener.current = e.currentTarget; build(c.id); }}>
              <Layers aria-hidden size={15}/>Make recall cards<span className="sr-only"> from chunk {c.idx}</span>
            </button>}
          {cards && source && building === c.id && <div className="mt-4 border-t border-set-border pt-4">
            <h3 tabIndex={-1} ref={entry} className="mb-3 text-lg font-semibold">Cards from this passage</h3>
            <SourceCards mode="passage" spaceId={cards.spaceId} leaveWarning={cards.cardWarning}
              choices={[{ kind: 'notebook', id: cards.nbId, sourceId: source.id, chunkId: c.id, title: source.name }]}
              onCancel={() => build('')}/>
          </div>}
          {message?.id === c.id && <p className={'mt-3 text-sm ' + (message.error ? 'text-set-err' : 'text-set-ok')}
            role={message.error ? 'alert' : 'status'}>{message.text}</p>}
        </div>)}
        {chunks.data?.chunks.length === 0 && <p className="text-sm text-set-dim">
          This source has no text yet. <button type="button" className="set-btn min-h-11" onClick={chunks.reload}>Refresh</button>
        </p>}
      </div>
    </div>
  );
}

/** Grounded chat with excerpts scoped to the active notebook. */
function NotebookChat({ notebookId, spaceId, sources }: {
  notebookId: string; spaceId: string; sources: { id: string }[];
}) {
  const [sessionId, setSessionId] = useState<string>();
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [input, setInput] = useState('');
  const [streaming, setStreaming] = useState(false);
  const pending = useRef<AbortController>();
  const transcript = useRef<HTMLDivElement>(null);
  const follow = useRef(true);

  useEffect(() => () => pending.current?.abort(), []);
  useEffect(() => {
    const list = transcript.current;
    if (list && follow.current) list.scrollTop = list.scrollHeight;
  }, [messages, streaming]);

  const send = async () => {
    if (!input.trim() || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    follow.current = true;
    setInput('');
    setMessages(m => [...m, { role: 'user', text: input }, { role: 'assistant', text: '' }]);
    setStreaming(true);
    function update(change: (answer: ChatMsg) => ChatMsg) {
      if (!controller.signal.aborted) setMessages(m => [...m.slice(0, -1), change(m[m.length - 1])]);
    }
    let finished = false;
    function fail() {
      finished = true;
      update(answer => ({ ...answer, failed: true, citations: [] }));
    }
    try {
      await sse(`/spaces/${spaceId}/chat`, { sessionId, notebookId, message: input }, {
        meta: d => { if (typeof d.sessionId === 'string') setSessionId(d.sessionId); },
        text: d => {
          if (typeof d.delta === 'string') update(answer => ({ ...answer, text: answer.text + d.delta }));
        },
        error: fail,
        done: d => {
          finished = true;
          update(answer => ({ ...answer, citations: Array.isArray(d.citations) ? d.citations : [] }));
        },
      }, controller.signal);
      if (!finished) fail();
    } catch {
      fail();
    } finally {
      pending.current = undefined;
      if (!controller.signal.aborted) setStreaming(false);
    }
  };

  return (
    <div className="h-full flex flex-col">
      <div ref={transcript} role="region" aria-label="Notebook conversation"
        className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3 py-4 sm:p-5 max-w-3xl w-full mx-auto space-y-5"
        onScroll={e => {
          const list = e.currentTarget;
          follow.current = list.scrollHeight - list.scrollTop - list.clientHeight < 32;
        }}>
        {messages.length === 0 && (
          <p className="text-sm text-set-dim">Ask a question about this notebook. Select a numbered reference to read the source excerpt.</p>
        )}
        {messages.map((m, i) => m.role === 'user' ? (
          <div key={i} className="flex justify-end">
            <div className="bg-set-accent/10 border border-set-accent/20 rounded-xl rounded-br-sm px-3 py-2 text-sm max-w-[85%] [overflow-wrap:anywhere]">{m.text}</div>
          </div>
        ) : (
          <div key={i}>
            <NotebookCitations text={m.text} citations={m.citations} sources={sources} />
            {m.failed && <p role="alert" className="mt-2 text-sm text-set-err">The answer was interrupted. Check your connection or AI settings and ask again.</p>}
            {!streaming && !m.failed && !m.text.trim() && <p className="text-sm text-set-dim">No answer returned.</p>}
          </div>
        ))}
        {streaming && <p role="status" className="text-sm text-set-dim">Answering…</p>}
      </div>
      <form className="p-3 sm:p-4 border-t border-set-border flex gap-2 max-w-3xl w-full mx-auto" onSubmit={e => { e.preventDefault(); send(); }}>
        <input className="set-input min-w-0 flex-1 min-h-11" aria-label="Ask about your sources"
          placeholder="Ask about your sources…" value={input} onChange={e => setInput(e.target.value)} />
        <button className="set-btn-primary min-h-11" disabled={streaming || !input.trim()}>Ask</button>
      </form>
    </div>
  );
}

type Knowledge = {
  tree: { id: string; name: string; children: { heading: string; items: { text: string }[] }[] }[];
  timeline: { date: string; sourceName: string; context: string }[];
  index: { source: { id: string; name: string }; entries: { heading: string; page?: string; preview: string }[] }[];
};

function KnowledgeViews({ notebookId }: { notebookId: string }) {
  const { data: views, error, reload } = useApiResource<Knowledge>('/notebooks/' + notebookId + '/views');
  const [mode, setMode] = useState<'tree' | 'timeline' | 'index'>('tree');
  if (error) return <p className="p-6 text-sm" role="alert">Couldn’t load knowledge views.{' '}
    <button type="button" className="min-h-11 underline" onClick={reload}>Retry</button></p>;
  if (!views) return <p role="status" className="p-6 text-sm text-set-dim">Loading knowledge views…</p>;
  if (!views.tree.length) return <p className="mx-auto max-w-[60rem] p-6 text-sm text-set-dim">This notebook has no sources yet.</p>;

  return (
    <div className="mx-auto h-full max-w-[60rem] overflow-y-auto break-words px-4 py-5 sm:px-8">
      <div className="mb-4 flex flex-wrap gap-1" role="group" aria-label="Knowledge views">
        {([['tree', 'Outline'], ['timeline', 'Timeline'], ['index', 'Page index']] as const).map(([id, label]) => (
          <button type="button" key={id} aria-pressed={mode === id} onClick={() => setMode(id)}
            className="set-format-button relative min-h-11 rounded-lg px-2 text-sm text-set-dim aria-pressed:text-set-accent sm:px-3">
            {label}
          </button>
        ))}
      </div>
      {mode === 'tree' && views.tree.map(src => (
        <details key={src.id} className="group border-t border-set-border py-1" open>
          <summary className="flex min-h-11 cursor-pointer items-center gap-2 text-sm font-semibold">
            <ChevronDown size={15} aria-hidden className="shrink-0 -rotate-90 text-set-dim group-open:rotate-0" />
            <span className="min-w-0 flex-1">{src.name}</span>
            <span className="shrink-0 text-xs font-normal text-set-dim">{src.children.length} {src.children.length === 1 ? 'section' : 'sections'}</span>
          </summary>
          <div className="ml-5 border-l border-set-border pl-3">
            {src.children.map((sec, i) => (
              <details key={i}>
                <summary className="min-h-11 cursor-pointer py-2.5 text-sm text-set-accent">{sec.heading === '(body)' ? 'Text' : sec.heading}</summary>
                <ul className="mb-4 ml-4 list-disc space-y-1">
                  {sec.items.map((it, j) => <li key={j} className="text-sm leading-relaxed text-set-dim">{it.text}</li>)}
                </ul>
              </details>
            ))}
          </div>
        </details>
      ))}

      {mode === 'timeline' && (
        <div className="max-w-2xl">
          {views.timeline.length === 0 && <p className="text-sm text-set-dim">No dates detected in sources.</p>}
          {views.timeline.map((t, i: number) => (
            <div key={i} className="flex gap-3 mb-3">
              <div className="w-24 shrink-0 text-right text-xs text-set-accent pt-1">{t.date}</div>
              <div className="w-px bg-set-border" />
              <div className="min-w-0 flex-1 p-2.5">
                <div className="text-xs text-set-dim mb-0.5">{t.sourceName}</div>
                <div className="text-sm">{t.context}</div>
              </div>
            </div>
          ))}
        </div>
      )}

      {mode === 'index' && (
        <div className="max-w-3xl space-y-3">
          {views.index.map((src) => (
            <div key={src.source.id} className="set-card p-3">
              <div className="text-sm font-medium text-set-text mb-1">{src.source.name}</div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-x-4">
                {src.entries.map((e, i: number) => (
                  <div key={i} className="text-xs text-set-dim py-0.5 border-b border-set-border/40">
                    <span className="text-set-accent">{e.heading}</span> {e.page ? <span className="text-[10px]">({e.page})</span> : ''} — {e.preview}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

type StudyDeck = { id: string; title: string; kind: string; item_count: string | number };
const formats = { flashcards: 'Flashcards', quiz: 'Quiz', studyguide: 'Study guide', audio: 'Audio overview' };

function StudyGenerator({ notebookId, spaceId, canGenerate, indexed }: {
  notebookId: string; spaceId: string; canGenerate: boolean; indexed: boolean;
}) {
  const navigate = useNavigate();
  const [topic, setTopic] = useState('');
  const [kind, setKind] = useState('flashcards');
  const [openCount, setOpenCount] = useState('0');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const list = useApiResource<{ decks: StudyDeck[] }>('/spaces/' + spaceId + '/decks?notebookId=' + notebookId);
  const decks = list.data?.decks ?? [];
  const destination = (id: string) => '/app/space/' + spaceId + '/notebook/' + notebookId + '/deck/' + id;
  const current = useRef(true);
  useEffect(() => {
    current.current = true;
    return () => { current.current = false; };
  }, []);

  async function generate() {
    if (!canGenerate || !indexed || busy) return;
    setBusy(true);
    setError('');
    try {
      const { deck } = await api.post('/notebooks/' + notebookId + '/generate', {
        kind, topic: topic.trim() || undefined,
        openCount: kind === 'quiz' ? Number(openCount) || undefined : undefined,
      });
      if (current.current) navigate(destination(deck.id));
    } catch {
      setError('Couldn’t confirm generation. Check your decks and AI settings before trying again.');
      list.reload();
    } finally { setBusy(false); }
  }

  return <div className="mx-auto max-w-[60rem] px-4 pb-24 pt-5 sm:px-8">
    {canGenerate && indexed && <form aria-label="Study material" className="mb-6 max-w-2xl" onSubmit={e => { e.preventDefault(); void generate(); }}>
      <fieldset disabled={busy} className="flex min-w-0 flex-wrap gap-3">
        <label className="block min-w-0 flex-1 basis-44 text-sm font-medium">Format
          <select className="set-input mt-1 min-h-11" value={kind} onChange={e => setKind(e.target.value)}>
            {Object.entries(formats).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label className="block min-w-0 flex-[2] basis-52 text-sm font-medium">Topic <span className="font-normal text-set-dim">(optional)</span>
          <input className="set-input mt-1 min-h-11" value={topic} onChange={e => setTopic(e.target.value)} />
        </label>
        {kind === 'quiz' && <label className="flex basis-full items-center gap-3 text-sm">
          <input className="set-input min-h-11 !w-20" type="number" inputMode="numeric" min={0} max={10}
            value={openCount} onChange={e => setOpenCount(e.target.value)} />
          <span>Short-answer questions <span className="text-set-dim">(graded by an editor)</span></span>
        </label>}
        <div className="flex basis-full flex-wrap items-center gap-3">
          <button className="set-btn-primary min-h-11" aria-describedby="generation-terms">{busy ? 'Generating…' : 'Generate with AI'}</button>
          <p id="generation-terms" className="min-w-0 flex-1 basis-60 text-xs leading-relaxed text-set-dim">
            SET sends source excerpts to your workspace AI provider. Charges may apply.
          </p>
        </div>
      </fieldset>
      {error && <p className="mt-3 text-sm text-set-err" role="alert">{error}</p>}
    </form>}
    <h2 className="border-b border-set-border pb-3 text-base font-semibold">Study decks</h2>
    {list.loading && !list.data && <p role="status" className="py-4 text-sm text-set-dim">Loading decks…</p>}
    {list.error && <p role="alert" className="text-sm">Couldn’t load decks.{' '}
      <button className="min-h-11 underline" onClick={list.reload}>Retry</button></p>}
    {decks.map(d => (
      <Link key={d.id} className="flex min-h-14 items-center justify-between gap-3 border-b border-set-border py-3 hover:bg-set-panel2/60"
        to={destination(d.id)}>
        <span className="min-w-0 break-words text-sm font-medium">{d.title}</span>
        <span className="shrink-0 text-xs text-set-dim">{formats[d.kind as keyof typeof formats] ?? d.kind} · {d.item_count} {Number(d.item_count) === 1 ? 'item' : 'items'}</span>
      </Link>
    ))}
    {!list.error && list.data && decks.length === 0 && <p className="py-4 text-sm text-set-dim">
      {canGenerate && !indexed ? 'Study material needs a source with indexed text.' : 'No decks in this notebook yet.'}
    </p>}
  </div>;
}
