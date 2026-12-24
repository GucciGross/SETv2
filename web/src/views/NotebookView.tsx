import H5PCollection from '../components/h5p/H5PCollection';
import { useCallback, useEffect, useRef, useState } from 'react';
import { confirmDialog } from '../components/Confirm';
import { useParams, useNavigate } from 'react-router-dom';
import NotebookCitations, { type Citation } from '../components/NotebookCitations';
import { api, sse } from '../lib/api';
import { useApp } from '../stores/app';
import { useAgentContext } from '@copilotkit/react-core/v2';
import {
  Upload, Link as LinkIcon, ClipboardPaste, RefreshCw, Trash2, Layers, MessageSquare,
  Network, Clock, BookOpen, GraduationCap, ChevronDown, Mic, BookMarked,
} from 'lucide-react';
import RecorderModal from '../components/Recorder';

interface ChatMsg { role: 'user' | 'assistant'; text: string; citations?: Citation[]; failed?: boolean }

export default function NotebookView() {
  const { spaceId, nbId } = useParams();
  if (!spaceId || !nbId) return null;
  // Notebook state, including the chat session, belongs to a single route.
  return <Notebook key={`${spaceId}/${nbId}`} spaceId={spaceId} nbId={nbId} />;
}

function Notebook({ spaceId, nbId }: { spaceId: string; nbId: string }) {
  const cloud = useApp(s => !!s.spaces.find(space => space.id === spaceId)?.cloud);
  const navigate = useNavigate();
  const [notebook, setNotebook] = useState<any>(null);
  const [unavailable, setUnavailable] = useState(false);
  const request = useRef<AbortController>();
  const [sources, setSources] = useState<any[]>([]);
  const [tab, setTab] = useState<'sources' | 'chunks' | 'chat' | 'views' | 'study' | 'h5p'>('sources');
  const [selectedSource, setSelectedSource] = useState<string | null>(null);
  const [urlInput, setUrlInput] = useState('');
  const [textInput, setTextInput] = useState('');
  const [showPaste, setShowPaste] = useState(false);
  const [busy, setBusy] = useState(false);
  const [recording, setRecording] = useState(false);
  const [subjects, setSubjects] = useState<any[]>([]);

  useEffect(() => {
    api.get(`/spaces/${spaceId}/subjects`).then((r) => setSubjects(r.subjects)).catch(() => {});
  }, [spaceId]);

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
            <input aria-label="Notebook title"
              className="w-full rounded-md bg-transparent py-1 text-2xl font-semibold tracking-tight text-set-text"
              value={notebook.title}
              onChange={(e) => setNotebook({ ...notebook, title: e.target.value })}
              onBlur={() => api.patch(`/notebooks/${nbId}`, { title: notebook.title }).catch(() => {})}
            />
            <div className="text-xs text-set-dim flex items-center gap-2">
              <span>{sources.length} {sources.length === 1 ? 'source' : 'sources'}</span>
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
            {subjects.length > 0 && (
              <select
                aria-label="Subject" className="set-input text-sm mt-1.5 w-44"
                value={notebook.subject_id ?? ''}
                onChange={async (e) => {
                  const subjectId = e.target.value || null;
                  setNotebook({ ...notebook, subject_id: subjectId });
                  await api.patch(`/notebooks/${nbId}`, { subjectId }).catch(() => {});
                }}
              >
                <option value="">No subject</option>
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>{s.title}</option>
                ))}
              </select>
            )}
          </div>
        </div>
        <div className="mt-3 flex gap-1 overflow-x-auto p-1" role="group" aria-label="Notebook sections">
          {tabs.map((t) => (
            <button
              key={t.id}
              aria-pressed={tab === t.id}
              className="set-format-button relative shrink-0 flex items-center gap-2 min-h-11 px-3 rounded-lg text-sm font-medium text-set-dim hover:text-set-text aria-pressed:text-set-accent"
              onClick={() => setTab(t.id)}
            >
              {t.icon} {t.label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex-1 overflow-hidden">
        {tab === 'sources' && (
          <div className="h-full overflow-y-auto p-5 max-w-3xl mx-auto w-full">
            <div className="set-card p-4 mb-4">
              <div className="text-sm font-medium text-white mb-3">Add sources</div>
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
            </div>

            <div className="space-y-2">
              {sources.map((s) => (
                <div key={s.id} className="set-card p-3 flex items-center gap-3">
                  <span className="text-lg">{s.kind === 'recording' ? '🎙' : s.kind === 'pdf' ? '' : s.kind === 'web' ? '' : s.kind === 'md' ? '' : ''}</span>
                  <div className="flex-1 min-w-0">
                    <div className="text-sm text-white truncate">{s.name}</div>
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
                  {s.status === 'ready' && (
                    <button className="set-btn-ghost" title="Re-ingest" onClick={async () => {
                      await api.post(`/chunks/${(await api.get(`/sources/${s.id}/chunks`)).chunks[0]?.id}/reembed`).catch(() => {});
                      alert('First chunk re-embedded. Full re-ingest: delete and re-add the source.');
                    }}><RefreshCw size={13} /></button>
                  )}
                  <button className="set-btn-ghost hover:text-set-err" onClick={async () => {
                    if (!(await confirmDialog({ title: `Remove source "${s.name}"?`, body: 'Its indexed chunks are removed too.', danger: true, confirmLabel: 'Remove' }))) return;
                    await api.del(`/sources/${s.id}`);
                    load();
                  }}><Trash2 size={13} /></button>
                </div>
              ))}
              {sources.length === 0 && <p className="text-sm text-set-dim">Add PDFs, Markdown files, web pages or pasted text above. Chunks are indexed automatically (layout-aware headings + pages) and searchable immediately — even without an LLM provider.</p>}
            </div>
          </div>
        )}

        {tab === 'chunks' && <ChunkInspector notebookId={nbId!} sources={sources} selectedSource={selectedSource} setSelectedSource={setSelectedSource} />}
        <div hidden={tab !== 'chat'} className="h-full">
          <NotebookChat notebookId={nbId} spaceId={spaceId} sources={sources} />
        </div>
        {tab === 'views' && <KnowledgeViews notebookId={nbId!} spaceId={spaceId!} />}
        {tab === 'h5p' && <div className="h-full overflow-y-auto px-4 pb-8 max-w-4xl mx-auto">
          <H5PCollection spaceId={spaceId} placement={{ kind: 'notebook', id: nbId }} sources={sources} />
        </div>}
        {tab === 'study' && <StudyGenerator notebookId={nbId!} spaceId={spaceId!} />}
      </div>

      {recording && nbId && (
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

/** Visual chunk inspection + human-in-the-loop correction. */
function ChunkInspector({ notebookId, sources, selectedSource, setSelectedSource }: any) {
  const [chunks, setChunks] = useState<any[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [editText, setEditText] = useState('');

  useEffect(() => {
    if (!selectedSource) return;
    api.get(`/sources/${selectedSource}/chunks`).then((r) => setChunks(r.chunks)).catch(() => setChunks([]));
  }, [selectedSource, notebookId]);

  return (
    <div className="h-full flex flex-col md:flex-row">
      <div className="md:w-60 max-md:max-h-40 shrink-0 bg-set-panel border-b md:border-r border-set-border overflow-y-auto p-3">
        <h2 className="text-sm font-semibold mb-2">Sources · {sources.length}</h2>
        {sources.map((s: any) => (
          <button
            key={s.id}
            className={`w-full text-left px-2 py-1.5 rounded-md text-sm truncate ${selectedSource === s.id ? 'bg-set-accent/15 text-set-accent' : 'hover:bg-set-panel2 text-set-text'}`}
            onClick={() => setSelectedSource(s.id)}
          >
            <span className="text-xs text-set-dim mr-2 uppercase">{s.kind}</span>{s.name}
          </button>
        ))}
        {sources.length === 0 && <p className="text-xs text-set-dim p-2">No sources yet.</p>}
      </div>
      <div className="min-w-0 min-h-0 flex-1 overflow-y-auto p-4 md:p-6 space-y-3">
        <div className="text-xs text-set-dim mb-2">Inspect and correct chunks — edits clear the stale embedding; re-embed after editing.</div>
        {chunks.map((c) => (
          <div key={c.id} className="set-card p-3">
            <div className="flex items-center gap-2 text-xs text-set-dim mb-1">
              <span className="set-chip border-set-border">#{c.idx}</span>
              {c.heading && <span className="font-medium text-set-text">{c.heading}</span>}
              {c.page_label && <span>{c.page_label}</span>}
              <button className="ml-auto set-btn-ghost" onClick={() => {
                if (editing === c.id) {
                  api.patch(`/chunks/${c.id}`, { content: editText }).then(() => {
                    setChunks((cs) => cs.map((x) => (x.id === c.id ? { ...x, content: editText } : x)));
                    setEditing(null);
                  });
                } else {
                  setEditing(c.id);
                  setEditText(c.content);
                }
              }}>{editing === c.id ? 'Save' : 'Edit'}</button>
              {editing !== c.id && (
                <button className="set-btn-ghost" title="Re-embed" onClick={() => api.post(`/chunks/${c.id}/reembed`)}></button>
              )}
            </div>
            {editing === c.id ? (
              <textarea className="set-input h-40 text-xs" value={editText} onChange={(e) => setEditText(e.target.value)} />
            ) : (
              <pre className="text-xs whitespace-pre-wrap text-set-text/90">{c.content}</pre>
            )}
          </div>
        ))}
        {chunks.length === 0 && <p className="text-sm text-set-dim">No chunks (source may still be indexing).</p>}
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

function StudyGenerator({ notebookId, spaceId }: { notebookId: string; spaceId: string }) {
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
      <div className="set-card p-4 mb-4">
        <div className="text-sm font-medium text-white mb-2">Generate study material from this notebook</div>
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
      </div>
      <div className="text-[11px] uppercase text-set-dim font-semibold mb-2">Existing decks</div>
      {decks.map((d) => (
        <button key={d.id} className="set-card p-3 w-full text-left mb-2 hover:border-set-accent/40 flex items-center justify-between"
          onClick={() => navigate(`/app/space/${spaceId}/notebook/${notebookId}/deck/${d.id}`)}>
          <span className="text-sm text-white">{d.title}</span>
          <span className="text-xs text-set-dim">{d.kind} · {d.item_count} items</span>
        </button>
      ))}
      {decks.length === 0 && <p className="text-sm text-set-dim">Nothing generated yet.</p>}
    </div>
  );
}
