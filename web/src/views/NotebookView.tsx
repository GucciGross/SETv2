import H5PCollection from '../components/h5p/H5PCollection';
import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import { SourceCards } from '../components/h5p/SourceCards';
import { confirmDialog } from '../components/Confirm';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import NotebookCitations, { type Citation } from '../components/NotebookCitations';
import { api, sse } from '../lib/api';
import { useApiResource } from '../lib/useApiResource';
import { useApp } from '../stores/app';
import { notebookAccess } from '../lib/notebookAccess';
import NotebookDetails from '../components/NotebookDetails';
import NotebookReader from '../components/NotebookReader';
import { isRunNotebook } from '../lib/utils';
import { useRememberVisit } from '../lib/useRecentWork';
import AskAgent from '../components/AskAgent';
import { useAgentContext } from '@copilotkit/react-core/v2';
import {
  Upload, Link as LinkIcon, ClipboardPaste, RefreshCw, Trash2, Layers, MessageSquare,
  Network, Clock, BookOpen, GraduationCap, ChevronDown, Mic, BookMarked,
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
  const navigate = useNavigate();
  const [notebook, setNotebook] = useState<any>(null);
  const [unavailable, setUnavailable] = useState(false);
  useRememberVisit(spaceId, 'notebook', !unavailable && !isRunNotebook(notebook) ? notebook?.id : undefined);
  const request = useRef<AbortController>();
  const [sources, setSources] = useState<any[]>([]);
  const cardWarning = useRef('');
  const [requestedTab, setTab] = useState<'sources' | 'chunks' | 'chat' | 'views' | 'study' | 'h5p'>('sources');
  const tab = requestedTab === 'chat' && !access.chat ? 'sources' : requestedTab;
  const [selectedSource, setSelectedSource] = useState<string | null>(null);
  const [reading, setReading] = useState<string | null>(null);
  const [params, setParams] = useSearchParams();
  const linkedSource = params.get('source');
  const linkedChunk = linkedSource && params.get('chunk');
  const linkedBook = sources.some(s => s.id === linkedSource);
  useEffect(() => {
    if (!linkedChunk || !linkedBook) return;
    setSelectedSource(linkedSource);
    setTab('chunks');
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
  const [urlInput, setUrlInput] = useState('');
  const [textInput, setTextInput] = useState('');
  const [showPaste, setShowPaste] = useState(false);
  const [busy, setBusy] = useState(false);
  const [recording, setRecording] = useState(false);
  const [sourceError, setSourceError] = useState('');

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
    } catch {
      if (!controller.signal.aborted) setUnavailable(true);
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
  if (!notebook) return <div className="p-8 text-set-dim">Loading notebook…</div>;

  const uploadFiles = async (files: FileList | null) => {
    if (!files?.length || !nbId) return;
    setBusy(true);
    try {
      await api.upload(`/notebooks/${nbId}/sources`, Array.from(files));
      load();
    } catch (e: any) {
      alert(e.message);
    } finally {
      setBusy(false);
    }
  };

  const addUrl = async () => {
    if (!urlInput.trim() || !nbId) return;
    setBusy(true);
    try {
      await api.post(`/notebooks/${nbId}/sources`, { url: urlInput.trim() });
      setUrlInput('');
      load();
    } catch (e: any) {
      alert(e.message);
    } finally {
      setBusy(false);
    }
  };

  const addText = async () => {
    if (!textInput.trim() || !nbId) return;
    setBusy(true);
    try {
      await api.post(`/notebooks/${nbId}/sources`, { text: textInput, kind: 'transcript' });
      setTextInput('');
      setShowPaste(false);
      load();
    } catch (e: any) {
      alert(e.message);
    } finally {
      setBusy(false);
    }
  };

  const tabs = [
    { id: 'sources', label: 'Sources', icon: <BookOpen size={14} /> },
    { id: 'chunks', label: 'Chunks', icon: <Layers size={14} /> },
    { id: 'chat', label: 'Chat', icon: <MessageSquare size={14} /> },
    { id: 'views', label: 'Knowledge views', icon: <Network size={14} /> },
    { id: 'study', label: 'Study', icon: <GraduationCap size={14} /> },
    { id: 'h5p', label: 'Interactive', icon: <Layers size={14} /> },
  ] as const;

  return (
    <div className="h-full flex flex-col">
      <div className="p-3 sm:p-4 border-b border-set-border">
        <div className="flex flex-wrap items-center gap-2 sm:gap-3">
          <div className="min-w-0 flex-1">
            <NotebookDetails cardWarning={cardWarning} notebook={notebook} canEdit={access.notebooks} onSaved={saved => {
              request.current?.abort();
              request.current = undefined;
              setNotebook(saved);
            }}>
            <div className="text-xs text-set-dim flex flex-wrap items-center gap-x-2">
              <span>{sources.length} {sources.length === 1 ? 'source' : 'sources'}</span>
              {!isRunNotebook(notebook) && sources.some(s => s.status === 'ready' && Number(s.chunk_count) > 0) &&
                <AskAgent spaceId={spaceId} source={{ kind: 'notebook', id: nbId, title: notebook.title }} />}
              <button
                className="set-btn-ghost inline-flex items-center gap-1"
                title="Download every source as a .bib file"
                onClick={async () => {
                  const res = await api.raw(`/notebooks/${nbId}/export.bib`);
                  if (!res.ok) return alert('BibTeX export failed');
                  const blob = await res.blob();
                  const a = document.createElement('a');
                  a.href = URL.createObjectURL(blob);
                  a.download = `${(notebook.title || 'notebook').replace(/[^\w.-]+/g, '_')}.bib`;
                  a.click();
                  URL.revokeObjectURL(a.href);
                }}
              >
                <BookMarked size={12} /> Export citations
              </button>
            </div>
            </NotebookDetails>
          </div>
        </div>
        <div className="mt-3 flex gap-1 overflow-x-auto p-1" role="group" aria-label="Notebook sections">
          {tabs.filter(t => t.id !== 'chat' || access.chat).map((t) => (
            <button
              key={t.id}
              aria-pressed={tab === t.id}
              className="set-format-button relative shrink-0 flex items-center gap-2 min-h-11 px-3 rounded-lg text-sm font-medium text-set-dim hover:text-set-text aria-pressed:text-set-accent"
              onClick={() => {
                if (t.id !== tab && (!cardWarning.current || confirm(cardWarning.current))) setTab(t.id);
              }}
            >
              {t.icon} {t.label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-hidden">
        {tab === 'sources' && (
          <div className="h-full overflow-y-auto p-5 max-w-3xl mx-auto w-full">
            {access.sources && <div className="set-card p-4 mb-4">
              <div className="text-sm font-medium text-set-text mb-3">Add sources</div>
              <div className="flex flex-wrap items-center gap-2">
                <button className="set-btn-primary flex items-center gap-1.5" onClick={() => setRecording(true)} disabled={busy}>
                  <Mic size={14} /> Record
                </button>
                <label className="set-btn cursor-pointer flex items-center gap-1.5">
                  <Upload size={14} /> Upload files
                  <input type="file" multiple hidden accept=".pdf,.md,.markdown,.txt" onChange={(e) => uploadFiles(e.target.files)} disabled={busy} />
                </label>
                <div className="flex items-center gap-1.5 flex-1 min-w-52">
                  <LinkIcon size={14} className="text-set-dim" />
                  <input className="set-input" placeholder="https://example.com/article" value={urlInput} onChange={(e) => setUrlInput(e.target.value)} />
                  <button className="set-btn" onClick={addUrl} disabled={busy}>Fetch</button>
                </div>
                <button className="set-btn flex items-center gap-1.5" onClick={() => setShowPaste((s) => !s)}>
                  <ClipboardPaste size={14} /> Paste text
                </button>
              </div>
              {showPaste && (
                <div className="mt-3">
                  <textarea className="set-input h-32" placeholder="Paste notes or a transcript…" value={textInput} onChange={(e) => setTextInput(e.target.value)} />
                  <button className="set-btn-primary mt-2" onClick={addText} disabled={busy}>Add as source</button>
                </div>
              )}
            </div>}
            {sourceError && <p role="alert" className="mb-3 text-sm text-set-err">{sourceError}</p>}

            <div className="space-y-2">
              {sources.map((s) => (
                <div key={s.id} className="set-card p-3 flex flex-wrap items-center gap-x-2 gap-y-1">
                  <BookOpen size={16} className="text-set-dim" aria-hidden />
                  <div className="flex-1 min-w-0">
                    <div className="text-sm text-set-text truncate">{s.name}</div>
                    <div className="text-xs text-set-dim">
                      {s.chunk_count} chunks · {s.status === 'ready' ? <span className="text-set-ok">ready</span> : s.status === 'error' ? <span className="text-set-err" title={s.error}>error</span> : <span className="text-set-warn animate-pulse">{s.status}…</span>}
                      {s.meta?.ocr && <span className="ml-1 text-set-accent" title="No text layer — extracted via Firecrawl AnyDoc OCR">· OCR</span>}
                      {s.meta?.scanned && <span className="ml-1 text-set-warn" title="This PDF is a scan with no text layer">· scanned, no text{!cloud && ' — add a Firecrawl key in Settings → Deep Research for OCR'}</span>}
                    </div>
                  </div>
                  {s.meta?.notes_page_id && (
                    <button
                      className="set-btn-ghost text-xs text-set-accent"
                      title="Open the auto-generated notes page"
                      onClick={() => navigate(`/app/space/${spaceId}/page/${s.meta.notes_page_id}`)}
                    >
                      notes
                    </button>
                  )}
                  <button type="button" className="set-btn-ghost min-h-11 text-sm" aria-haspopup="dialog"
                    aria-label={'Read ' + s.name} onClick={event => {
                      // WebKit leaves tapped buttons unfocused. Give the native
                      // dialog a concrete return target before showModal().
                      event.currentTarget.focus({ preventScroll: true });
                      setSelectedSource(s.id);
                      setReading(s.id);
                    }}>Read</button>
                  {access.sources && <button className="set-btn-ghost grid size-11 shrink-0 place-items-center p-0 hover:text-set-err" aria-label={'Remove ' + s.name} disabled={busy} onClick={async () => {
                    if (!(await confirmDialog({ title: `Remove source "${s.name}"?`, body: 'Its indexed chunks are removed too.', danger: true, confirmLabel: 'Remove' }))) return;
                    setSourceError('');
                    setBusy(true);
                    try { await api.del(`/sources/${s.id}`); }
                    catch { setSourceError('Couldn’t confirm removal. Check the sources before trying again.'); }
                    finally { await load(); setBusy(false); }
                  }}><Trash2 size={15} /></button>}
                </div>
              ))}
              {sources.length === 0 && <p className="text-sm text-set-dim">{access.sources
                ? 'Add PDFs, Markdown files, web pages or pasted text. SET indexes them for search.'
                : 'This notebook has no sources yet.'}</p>}
            </div>
          </div>
        )}

        {tab === 'chunks' && <ChunkInspector canEdit={access.sources} key={selectedSource + '/' + access.sources}
          sourceLink={linkedSource === selectedSource ? linkedChunk : null}
          cards={access.h5p && !isRunNotebook(notebook) ? { spaceId, nbId, cardWarning } : undefined}
          sources={sources} selectedSource={selectedSource} setSelectedSource={setSelectedSource} />}
        {access.chat && <div hidden={tab !== 'chat'} className="h-full">
          <NotebookChat notebookId={nbId} spaceId={spaceId} sources={sources} />
        </div>}
        {tab === 'views' && <KnowledgeViews notebookId={nbId!} spaceId={spaceId!} />}
        {tab === 'h5p' && <div className="h-full overflow-y-auto px-4 pb-8 max-w-4xl mx-auto">
          <H5PCollection leaveWarning={cardWarning} spaceId={spaceId} placement={{ kind: 'notebook', id: nbId }} sources={sources} />
        </div>}
        {tab === 'study' && <div className="h-full overflow-y-auto"><StudyGenerator canGenerate={access.generate} notebookId={nbId} spaceId={spaceId} /></div>}
      </div>

      {linkedSource && !linkedBook && !selectedText && <div role="alert" className="flex items-center justify-between gap-2 border-t border-set-border px-4 text-sm">
        This source is no longer available in this notebook.
        <button className="set-btn-ghost min-h-11" onClick={closeReader}>Dismiss</button>
      </div>}
      {selectedText && <NotebookReader key={selectedText.id} source={selectedText} notebookId={nbId} close={closeReader}/>}
      {access.sources && recording && nbId && (
        <RecorderModal
          spaceId={spaceId!}
          notebookId={nbId}
          onClose={() => setRecording(false)}
          onSaved={() => {
            setRecording(false);
            load();
            setTab('sources');
          }}
        />
      )}
    </div>
  );
}

type NotebookChunk = { id: string; idx: number; heading: string | null; page_label?: string; content: string };

function ChunkInspector({ canEdit, sources, selectedSource, setSelectedSource, sourceLink, cards }: {
  canEdit: boolean; sources: { id: string; name: string; kind: string; status: string }[];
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

/** Wiki / mind map / timeline / page index knowledge organization. */
function KnowledgeViews({ notebookId }: { notebookId: string; spaceId: string }) {
  const [views, setViews] = useState<any>(null);
  const [mode, setMode] = useState<'tree' | 'timeline' | 'index'>('tree');

  useEffect(() => {
    api.get(`/notebooks/${notebookId}/views`).then(setViews).catch(() => {});
  }, [notebookId]);

  if (!views) return <div className="p-8 text-set-dim">Compiling knowledge views…</div>;

  return (
    <div className="h-full overflow-y-auto p-5">
      <div className="flex gap-1 mb-4">
        {([['tree', ' Mind map / tree'], ['timeline', ' Timeline'], ['index', ' Page index']] as const).map(([id, label]) => (
          <button key={id} className={`px-3 py-1.5 rounded-lg text-sm ${mode === id ? 'bg-set-accent/20 text-set-accent' : 'text-set-dim hover:text-set-text'}`} onClick={() => setMode(id)}>
            {label}
          </button>
        ))}
      </div>

      {mode === 'tree' && (
        <div className="max-w-3xl">
          {views.tree.map((src: any) => (
            <details key={src.id} className="set-card p-3 mb-2" open>
              <summary className="cursor-pointer text-sm font-medium text-white flex items-center gap-2">
                <ChevronDown size={14} className="text-set-dim" />
                {src.kind === 'pdf' ? '' : src.kind === 'web' ? '' : ''} {src.name}
                <span className="text-xs text-set-dim font-normal">{src.children.length} sections</span>
              </summary>
              <div className="ml-5 mt-1 border-l border-set-border pl-3">
                {src.children.map((sec: any, i: number) => (
                  <details key={i} className="my-1">
                    <summary className="cursor-pointer text-sm text-set-accent"> {sec.heading}</summary>
                    <ul className="ml-4 my-1 space-y-0.5">
                      {sec.items.map((it: any, j: number) => (
                        <li key={j} className="text-xs text-set-dim">• {it.text}</li>
                      ))}
                    </ul>
                  </details>
                ))}
              </div>
            </details>
          ))}
        </div>
      )}

      {mode === 'timeline' && (
        <div className="max-w-2xl">
          {views.timeline.length === 0 && <p className="text-sm text-set-dim">No dates detected in sources.</p>}
          {views.timeline.map((t: any, i: number) => (
            <div key={i} className="flex gap-3 mb-3">
              <div className="w-24 shrink-0 text-right text-xs text-set-accent pt-1">{t.date}</div>
              <div className="w-px bg-set-border" />
              <div className="set-card p-2.5 flex-1">
                <div className="text-xs text-set-dim mb-0.5">{t.sourceName}</div>
                <div className="text-sm">{t.context}</div>
              </div>
            </div>
          ))}
        </div>
      )}

      {mode === 'index' && (
        <div className="max-w-3xl space-y-3">
          {views.index.map((src: any) => (
            <div key={src.source.id} className="set-card p-3">
              <div className="text-sm font-medium text-white mb-1">{src.source.name}</div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-x-4">
                {src.entries.map((e: any, i: number) => (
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

function StudyGenerator({ notebookId, spaceId, canGenerate }: { notebookId: string; spaceId: string; canGenerate: boolean }) {
  const navigate = useNavigate();
  const [topic, setTopic] = useState('');
  const [openCount, setOpenCount] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [decks, setDecks] = useState<any[]>([]);

  const load = useCallback(async () => {
    setDecks((await api.get(`/spaces/${spaceId}/decks?notebookId=${notebookId}`)).decks);
  }, [spaceId, notebookId]);
  useEffect(() => {
    load();
  }, [load]);

  const generate = async (kind: string) => {
    setBusy(kind);
    try {
      const { deck } = await api.post(`/notebooks/${notebookId}/generate`, {
        kind,
        topic: topic || undefined,
        openCount: kind === 'quiz' ? openCount || undefined : undefined,
      });
      navigate(`/app/space/${spaceId}/notebook/${notebookId}/deck/${deck.id}`);
    } catch (e: any) {
      alert(e.message);
    } finally {
      setBusy(null);
    }
  };

  const kinds = [
    ['flashcards', ' Flashcards', 'Spaced-repetition cards'],
    ['quiz', ' Quiz', 'Multiple choice + explanations'],
    ['studyguide', ' Study guide', 'Structured markdown guide'],
    ['audio', ' Audio overview', 'Two-host script, playable'],
  ];

  return (
    <div className="p-5 max-w-2xl mx-auto">
      {canGenerate && <div className="set-card p-4 mb-4">
        <div className="text-sm font-medium text-set-text mb-2">Generate study material from this notebook</div>
        <input className="set-input mb-3" placeholder="Optional topic focus (e.g. 'actuator torque limits')" value={topic} onChange={(e) => setTopic(e.target.value)} />
        <label className="flex items-center gap-2 text-xs text-set-dim mb-3" title="Short-answer questions graded manually by an editor — for assessed quizzes">
          open-answer questions:
          <input
            className="set-input w-16"
            type="number"
            min={0}
            max={10}
            value={openCount}
            onChange={(e) => setOpenCount(Math.max(0, Math.min(10, Number(e.target.value) || 0)))}
          />
          <span>(quiz only — graded manually)</span>
        </label>
        <div className="grid grid-cols-2 gap-2">
          {kinds.map(([kind, label, desc]) => (
            <button key={kind} className="set-card p-3 text-left hover:border-set-accent/50" onClick={() => generate(kind)} disabled={!!busy}>
              <div className="text-sm text-white">{label}</div>
              <div className="text-xs text-set-dim">{desc}</div>
              {busy === kind && <div className="text-xs text-set-warn mt-1 animate-pulse">generating…</div>}
            </button>
          ))}
        </div>
      </div>}
      <h2 className="text-base font-semibold mb-2">Existing decks</h2>
      {decks.map((d) => (
        <button key={d.id} className="set-card p-3 w-full text-left mb-2 hover:border-set-accent/40 flex items-center justify-between"
          onClick={() => navigate(`/app/space/${spaceId}/notebook/${notebookId}/deck/${d.id}`)}>
          <span className="text-sm text-set-text">{d.title}</span>
          <span className="text-xs text-set-dim">{d.kind} · {d.item_count} items</span>
        </button>
      ))}
      {decks.length === 0 && <p className="text-sm text-set-dim">Nothing generated yet.</p>}
    </div>
  );
}
