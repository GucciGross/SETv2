import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useBlocker, useSearchParams } from 'react-router-dom';
import { ArrowRight, BookOpen, ClipboardPaste, FilePlus2, Files, FileText, FolderOpen, LockKeyhole, PenLine,
  ShieldCheck, Sparkles, Trash2, TriangleAlert, Undo2, Upload, X } from 'lucide-react';
import { useApp } from '../stores/app';
import { ApiError } from '../lib/api';
import { pauseEditorBridge } from '../lib/editorBridge';
import { pageDrafts, type Draft, type DraftConfig, type DraftSummary, type Source } from '../lib/pageDrafts';
import { addSources, appendSources, draftLimit, maxSources, sourceSize, startReview, type Review } from '../lib/draftReview';
import { connectGoogle, createGoogleDoc, disconnectGoogle, exportGoogleCopy, googleConnected, pickGoogleDocs, pickGoogleFiles } from '../lib/googleWorkspace';
import { confirmDialog } from './Confirm';
import type { NoteGuard } from './StudyNotes';
import { DraftCopilot, DraftSuggestions } from './DraftCopilot';
import { DraftSheet, PageChoices, PasteSource, SourcePreview } from './DraftSheets';
import { GoogleExport, GoogleItems, GoogleSources, type Destination, type DriveSource, type EventTimes } from './DraftGoogle';
import './pageDraftReview.css';

type Props = { spaceId: string; pageId?: string; draftId?: string; guard: NoteGuard; disabled: boolean };
type Panel = 'Sources' | 'Draft' | 'Copilot';
type Sheet = 'Add SET pages' | 'Paste text' | 'My drafts' | 'Source preview' | 'Browse Gmail' | 'Browse Calendar';
const labels = { page: 'SET pages', google: 'Google Docs', sheet: 'Google Sheets', slides: 'Google Slides',
  gmail: 'Gmail', calendar: 'Google Calendar', upload: 'Files', paste: 'Pasted text' };
const errorText = (e: unknown) => e instanceof Error ? e.message : 'Something went wrong. Try again.';
const empty = (): Draft => ({ id: crypto.randomUUID(), version: 0, title: '', text: '', sources: [], updatedAt: '', publishedPageId: null });

// An author can start with Google or local files in an empty workspace.
// Private links resolve against the current login. They never initiate OAuth,
// send material to a model, or publish a page.
export function StartPageDraft({ spaceId }: { spaceId: string }) {
  const [search, setSearch] = useSearchParams();
  const id = search.get('draft') ?? '';
  const guard = useRef<(() => Promise<boolean>) | null>(null);
  const blocker = useBlocker(() => !!guard.current);
  useEffect(() => {
    if (blocker.state !== 'blocked') return;
    if (!guard.current) return blocker.proceed();
    void guard.current().then(ok => ok ? blocker.proceed() : blocker.reset());
  }, [blocker]);
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (guard.current) { event.preventDefault(); event.returnValue = ''; }
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, []);
  return <PageDraftReview key={spaceId + id} spaceId={spaceId} disabled={false} guard={guard}
    draftId={id === 'new' || /^[a-f0-9-]{36}$/i.test(id) ? id : undefined}
    onClosed={() => {
      if (!id || blocker.state === 'blocked') return;
      guard.current = null;
      search.delete('draft');
      setSearch(search, { replace: true });
    }} />;
}

export default function PageDraftReview(props: Props & { onClosed?: () => void }) {
  const [open, setOpen] = useState(!!props.draftId);
  return <>
    <button type="button" className="set-btn-ghost inline-flex items-center gap-1.5" aria-haspopup="dialog"
      disabled={props.disabled} title={props.disabled ? 'Save your current edits first.' : 'Work on a private copy'}
      onClick={e => { e.currentTarget.focus({ preventScroll: true }); setOpen(true); }}>
      <PenLine size={15} aria-hidden /> Draft &amp; review
    </button>
    {open && createPortal(<Workspace {...props} close={() => { setOpen(false); props.onClosed?.(); }} />, document.body)}
  </>;
}

function Workspace({ spaceId, pageId, draftId, guard, disabled, close }: Props & { close: () => void }) {
  const client = useMemo(() => pageDrafts(spaceId), [spaceId]);
  const workspace = useApp(s => s.spaces.find(item => item.id === spaceId)?.name);
  const scope = useApp(s => s.user!.id + ':' + spaceId);
  const modal = useRef<HTMLDialogElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const running = useRef(false);
  const [busy, setBusy] = useState('Reading page…');
  const [config, setConfig] = useState<DraftConfig | null>(null);
  const [draft, setDraft] = useState<Draft>(empty);
  const [saved, setSaved] = useState(draft);
  const [panel, setPanel] = useState<Panel>(pageId ? 'Draft' : 'Sources');
  const [sheet, setSheet] = useState<Sheet>();
  const [list, setList] = useState<DraftSummary[]>([]);
  const [preview, setPreview] = useState<{ source: Source; quote?: string }>();
  const [pasteDirty, setPasteDirty] = useState(false);
  const [selection, setSelection] = useState<{ from: number; to: number } | null>(null);
  const [review, setReview] = useState<Review | null>(null);
  const [proof, setProof] = useState(false);
  const [undo, setUndo] = useState<string>();
  const [error, setError] = useState('');
  const [conflict, setConflict] = useState(false);
  const [notice, setNotice] = useState('');
  const [copies, setCopies] = useState<Partial<Record<Destination, string>>>({});
  const dirty = draft !== saved;
  const published = draft.publishedPageId;
  const protectedWork = dirty || !!review || pasteDirty;
  const connected = googleConnected(scope);
  const limitReached = draft.sources.length >= maxSources;
  const tooLong = draft.text.length > draftLimit;
  const missing = draft.sources.filter(s => s.text.trim() && !draft.text.includes(s.text));

  useLayoutEffect(() => {
    const el = modal.current!;
    const opener = document.activeElement;
    const resume = pauseEditorBridge();
    el.showModal();
    return () => {
      el.close();
      resume();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);
  useEffect(() => {
    let stopped = false;
    void client.config().then(value => { if (!stopped) setConfig(value); }).catch(() => {});
    async function initialDraft() {
      if (draftId && draftId !== 'new') {
        const value = await client.get(draftId);
        if (!stopped) restore(value);
      } else if (pageId) {
        const [source] = await client.pages([pageId]);
        if (stopped) return;
        const initial = { ...empty(), title: source.title, text: source.text, sources: [source] };
        setDraft(initial);
        setSaved(initial);
      }
    }
    void initialDraft().catch(e => { if (!stopped) setError(errorText(e)); }).finally(() => { if (!stopped) setBusy(''); });
    return () => { stopped = true; };
  }, [client, pageId, draftId]);

  async function canLeave() {
    return !busy && !running.current && (!protectedWork || await confirmDialog({
      title: 'Leave without saving?', body: 'Unsaved draft changes and pending suggestions will be lost. Your original pages stay unchanged.',
      confirmLabel: 'Leave without saving', cancelLabel: 'Keep editing', danger: true,
    }));
  }
  async function requestClose() {
    if (!await canLeave()) return false;
    close();
    return true;
  }
  // PageView owns the router's single navigation guard. The modal and the
  // study note dialog are mutually exclusive.
  useLayoutEffect(() => {
    guard.current = busy || protectedWork ? requestClose : null;
    return () => { guard.current = null; };
  });

  async function run(message: string, task: () => Promise<void>) {
    if (busy || running.current) return;
    running.current = true;
    setBusy(message);
    setError('');
    setNotice('');
    try { await task(); }
    catch (reason) { setError(errorText(reason)); }
    finally { running.current = false; setBusy(''); }
  }
  function edit(patch: Partial<Draft>) {
    setDraft({ ...draft, ...patch });
    setNotice('');
    setCopies({});
    setSelection(null);
    setUndo(undefined);
  }
  function restore(value: Draft) {
    setSaved(value);
    setDraft(value);
    setConflict(false);
    setSelection(null);
    setUndo(undefined);
    if (value.id !== draft.id || value.title !== draft.title || value.text !== draft.text) setCopies({});
    setReview(null);
    setProof(!!value.publishedPageId);
    setPanel('Draft');
    setSheet(undefined);
  }
  async function save(copy = false) {
    if (!copy && draft.version && !dirty) return draft;
    try {
      const value = await client.save(copy ? crypto.randomUUID() : draft.id, copy ? 0 : draft.version, draft);
      setSaved(value);
      setDraft(value);
      setConflict(false);
      return value;
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 409) setConflict(true);
      throw reason;
    }
  }
  async function discard() {
    if (!await confirmDialog({ title: 'Discard draft?', body: 'Deletes this private draft and its source copies. Published pages and original files stay unchanged.',
      confirmLabel: 'Discard draft', danger: true })) return;
    void run('Discarding…', async () => {
      if (draft.version) await client.discard(draft.id, draft.version);
      close();
    });
  }
  function showSheet(value: Sheet) {
    setError('');
    setSheet(value);
  }
  async function closeSheet() {
    if (pasteDirty && !await confirmDialog({ title: 'Discard pasted text?', confirmLabel: 'Discard text', danger: true })) return;
    setPasteDirty(false);
    setError('');
    setSheet(undefined);
  }
  function inspect(source: Source, quote?: string) {
    setPreview({ source, quote });
    showSheet('Source preview');
  }
  function include(additions: Source[]) {
    if (!additions.length) return;
    edit({ sources: addSources(draft.sources, additions) });
    setSheet(undefined);
    setPasteDirty(false);
    setNotice('Sources added. Open a source to check its text.');
  }
  function append(sources: Source[]) {
    try {
      edit({ text: appendSources(draft.text, sources) });
      setUndo(draft.text);
      setPanel('Draft');
      setSheet(undefined);
      setError('');
    } catch (e) { setError(errorText(e)); }
  }
  function upload(files: File[]) {
    if (!files.length) return;
    void run('Reading files…', async () => {
      if (files.length + draft.sources.length > maxSources) throw Error('Choose up to 12 sources.');
      if (files.some(f => f.size > 10 * 1024 * 1024)) throw Error('Choose files no larger than 10 MiB each.');
      const items: Source[] = [];
      for (const f of files) items.push(await client.upload(f));
      include(items);
    });
  }
  async function pick(kind: DriveSource, range?: string) {
    if (!config?.google) return;
    // Picker mounts outside SET. Use a modeless dialog while Picker owns
    // focus, keeping the underlying live workspace inert.
    const el = modal.current!;
    const root = document.getElementById('root')!;
    const prior = root.inert;
    root.inert = true;
    el.close();
    el.show();
    try {
      const limit = maxSources - draft.sources.length;
      const docs = kind === 'google' ? await pickGoogleDocs(config.google, scope, limit)
        : await pickGoogleFiles(config.google, scope, limit, kind, range);
      if (el.isConnected) include(docs.map(s => ({ ...s, kind })));
    } finally {
      root.inert = prior;
      if (el.isConnected) { el.close(); el.showModal(); }
    }
  }
  async function publish() {
    const stored = await save();
    const { pageId: created } = await client.publish(stored.id, stored.version);
    restore({ ...stored, publishedPageId: created });
    void useApp.getState().loadPages(spaceId).catch(() => {});
  }
  async function exportGoogle(kind: Destination, times?: EventTimes) {
    if (!config?.google) return;
    if ((kind === 'gmail' && !config.gmailEnabled) || (kind === 'calendar' && (!config.calendarEnabled || !times))) return;
    await connectGoogle(config.google, scope, kind);
    if (!modal.current) return;
    const stored = await save();
    const checked = kind === 'docs' ? await client.review(stored.id, stored.version)
      : await client.review(stored.id, stored.version, kind);
    if (!modal.current) return;
    if (!googleConnected(scope)) throw Error('Google access expired. Connect again.');
    if (checked.title !== draft.title || checked.text !== draft.text) throw Error('This draft changed. Check My drafts before exporting.');
    const result = kind === 'docs' ? await createGoogleDoc(config.google, scope, checked.title, checked.text)
      : await exportGoogleCopy(config.google, scope, kind, checked.title, checked.text, times);
    setCopies(previous => ({ ...previous, [kind]: result.url }));
  }

  const draftList = () => run('Loading drafts…', async () => {
    setList(await client.list());
    showSheet('My drafts');
  });
  const resume = async (id: string) => {
    if (await canLeave()) void run('Opening draft…', async () => restore(await client.get(id)));
  };
  const problem = error && <p role="alert" className="text-set-err">{error}</p>;
  const disconnect = connected && <button className="set-btn-ghost" onClick={() => run('Disconnecting…', () => disconnectGoogle(scope))}>
    Disconnect Google</button>;
  const saveCopy = conflict && <button className="set-btn" onClick={() => run('Saving a copy…', async () => {
    await save(true); setNotice('Private copy saved.');
  })}>Save as new draft</button>;
  return <dialog ref={modal} className="draft-room" aria-label="Draft & review"
    onCancel={e => { e.preventDefault(); void requestClose(); }}
    onKeyDown={e => e.stopPropagation()}>
    <fieldset className="draft-frame" disabled={!!busy}>
      <header className="draft-header">
        <span className="hidden font-serif text-2xl font-bold tracking-tight text-set-accent sm:inline">SET</span>
        <span className="hidden max-w-44 truncate text-set-dim lg:inline">{workspace}</span>
        <h2 className="mr-auto flex items-center gap-1.5 font-semibold"><LockKeyhole size={15} aria-hidden />Private draft</h2>
        {!review && <button className="set-btn-ghost" onClick={draftList}><FolderOpen size={15} />My drafts</button>}
        {proof ? <button className="set-btn" onClick={() => { setProof(false); setError(''); }} disabled={!!published}>Back to draft</button>
          : !review && <>
            <button className="set-btn" disabled={tooLong || (!!draft.version && !dirty)} onClick={() => run('Saving…', async () => {
              await save(); setNotice('Private draft saved.');
            })}>Save draft</button>
            <button className="set-btn-primary" disabled={tooLong || !draft.title.trim() || !draft.text.trim()}
              onClick={() => { setProof(true); setError(''); setNotice(''); }}>Review &amp; share <ArrowRight size={15} /></button>
          </>}
        <button className="set-btn-ghost draft-close" aria-label="Close draft" onClick={requestClose}><X size={18} /></button>
      </header>
      {!sheet && (busy || notice || error || conflict) && <div className="draft-message">
        {problem || <p role="status">{busy || notice}</p>}{saveCopy}
      </div>}
      {proof ? <div className="draft-proof">
        <article className="draft-paper">
          <p className="set-kicker mb-3">Text and Markdown only</p>
          <h3 className="set-display mb-6 text-4xl">{draft.title.trim()}</h3>
          <p className="whitespace-pre-wrap text-base leading-relaxed">{draft.text}</p>
        </article>
        <aside className="draft-rail space-y-5">
          <h3 className="text-lg font-semibold">Review &amp; share</h3>
          {published ? <div className="space-y-3">
            <p role="status">Published a new page in {workspace}. This draft is now read-only.</p>
            <Link className="set-btn-primary" to={`/app/space/${spaceId}/page/${published}`}
              onClick={e => { if (disabled) e.preventDefault(); }}>Open new page <ArrowRight size={15} /></Link>
          </div> : <div className="space-y-3">
            <p>Everyone in <strong>{workspace}</strong> can read this new page. Check the text, links and any private details before publishing.</p>
            <p className="text-set-dim">SET saves this draft privately. Only the title and text shown here go on the new page. Publishing locks the draft.</p>
            <button className="set-btn-primary w-full" onClick={() => run('Publishing…', publish)}>
              <FilePlus2 size={16} />Publish new page</button>
          </div>}
          {config?.google && <div className="space-y-3 border-t border-set-border pt-4">
            <GoogleExport config={config} links={copies} clearError={() => setError('')}
              create={(kind, times) => run('Creating a copy…', () => exportGoogle(kind, times))} />
            {disconnect}
          </div>}
          {!!published && <button className="set-btn-ghost" onClick={discard}>Discard draft</button>}
        </aside>
      </div> : <>
        <nav aria-label="Draft panels" className="draft-panels">
          {(['Sources', 'Draft', 'Copilot'] as const).map(p => <button className="set-btn-ghost" key={p}
            aria-pressed={p === panel} onClick={() => setPanel(p)}>{p}{p === 'Sources' && ' · ' + draft.sources.length}</button>)}
        </nav>
        <div className="draft-floor">
          <aside className="draft-sources" aria-label="Sources" data-current={panel === 'Sources'}>
            <div className="flex items-center justify-between gap-1">
              <h3 className="font-semibold">Sources</h3><span className="text-xs tabular-nums text-set-dim">{draft.sources.length} / {maxSources}</span>
            </div>
            {(Object.keys(labels) as Source['kind'][]).map(kind => {
              const items = draft.sources.filter(s => s.kind === kind);
              return !!items.length && <div className="mt-4" key={kind}>
                <h4 className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-set-dim">
                  {kind === 'page' ? <BookOpen size={14} /> : <FileText size={14} />}{labels[kind]}</h4>
                {items.map(s => <button className="draft-source" key={s.id} onClick={() => inspect(s)}>
                  <span className="draft-number">{draft.sources.indexOf(s) + 1}</span>
                  <span className="line-clamp-2">{s.title}</span>
                  {!!s.warnings.length && <TriangleAlert size={15} className="ml-auto text-set-warn" aria-label="Check source warnings" />}
                </button>)}
              </div>;
            })}
            {!review && <div className="mt-4 border-t border-set-border pt-2">
              <p className="mb-2 text-xs tabular-nums text-set-dim">{sourceSize(draft.sources).toLocaleString()} / 60,000 characters</p>
              {!!missing.length && <button className="set-btn w-full" onClick={() => append(missing)}>
                <Files size={15} />Append {missing.length} {missing.length === 1 ? 'source' : 'sources'}</button>}
              <button className="draft-source" disabled={limitReached} onClick={() => showSheet('Add SET pages')}><BookOpen size={15} />Add SET pages</button>
              <button className="draft-source" disabled={limitReached} onClick={() => file.current?.click()}><Upload size={15} />Upload files</button>
              <input type="file" multiple hidden ref={file} aria-label="Upload files" accept=".docx,.pptx,.pdf,.md,.markdown,.txt"
                onChange={e => { upload(Array.from(e.currentTarget.files ?? [])); e.currentTarget.value = ''; }} />
              <p className="text-xs text-set-dim">DOCX, PPTX, PDF, Markdown or TXT. Up to 10 MiB per file.</p>
              <button className="draft-source" disabled={limitReached} onClick={() => showSheet('Paste text')}><ClipboardPaste size={15} />Paste text</button>
              {config?.google ? <div className="mt-2 space-y-1 border-t border-set-border pt-3">
                <GoogleSources config={config} disabled={limitReached}
                  pick={(kind, range) => run('Choosing files…', () => pick(kind, range))}
                  browse={service => showSheet(service === 'gmail' ? 'Browse Gmail' : 'Browse Calendar')} />
                {disconnect}
              </div> : config?.googleConfigured && <p className="text-xs text-set-dim">An owner can enable Google Drive in Settings → Workspace.</p>}
            </div>}
          </aside>
          <section className="draft-paper flex flex-col" data-current={panel === 'Draft'}>
            <div className="mb-3 flex flex-wrap items-center gap-2 text-xs text-set-dim">
              <PenLine className="text-set-accent" size={14} />{review ? 'Before suggestions' : 'Text and Markdown only'}
              {undo !== undefined && !review && <button className="set-btn-ghost" onClick={() => edit({ text: undo })}><Undo2 size={14} />Undo</button>}
            </div>
            <input className="draft-title set-display" aria-label="Draft title" value={draft.title} readOnly={!!review}
              placeholder="Untitled" maxLength={160} onChange={e => edit({ title: e.target.value })} />
            <textarea aria-label="Draft text" className="draft-body" value={draft.text} readOnly={!!review}
              placeholder="Start writing or append text from your sources." onChange={e => edit({ text: e.target.value })}
              onSelect={e => {
                const { selectionStart: from, selectionEnd: to } = e.currentTarget;
                setSelection(previous => from === to ? null : previous?.from === from && previous.to === to ? previous : { from, to });
              }} />
            <div className="mt-2 flex flex-wrap items-center justify-between gap-1 text-xs text-set-dim">
              <span className={tooLong ? 'text-set-err' : ''}>{draft.text.length.toLocaleString()} / 100,000 characters</span>
              {!review && <button className="set-btn-ghost" onClick={discard}><Trash2 size={14} />Discard draft</button>}
            </div>
          </section>
          <aside className="draft-rail" data-current={panel === 'Copilot'} aria-label="Copilot">
            <h3 className="mb-4 flex items-center gap-2 font-semibold"><Sparkles size={16} className="text-set-accent" />Copilot</h3>
            {review ? <DraftSuggestions review={review} draft={draft} inspect={inspect} change={setReview}
              apply={text => { edit({ text }); setUndo(draft.text); setReview(null); setPanel('Draft'); }} />
              : config ? <DraftCopilot key={draft.id} draft={draft} provider={config.provider} selection={selection}
                suggest={(input, range) => run('Preparing suggestions…', async () => {
                  const result = await client.suggest(input);
                  setReview(startReview(result, input.mode, draft, range.from, range.to));
                  setPanel('Copilot');
                })} />
                : <button className="set-btn" onClick={() => run('Loading…', async () => setConfig(await client.config()))}>Load draft settings</button>}
          </aside>
        </div>
      </>}
      <footer className="draft-footer">
        <span className="flex items-center gap-1.5"><ShieldCheck size={14} />Originals unchanged</span>
        <span>{published ? 'Published copy' : dirty ? 'Unsaved changes' : draft.version ? 'Saved privately' : 'Only in this tab'}</span>
      </footer>
    </fieldset>
    {sheet && <DraftSheet title={sheet} close={closeSheet} busy={busy} error={error}>
      {(sheet === 'Browse Gmail' || sheet === 'Browse Calendar') && config?.google &&
        <GoogleItems config={config.google} scope={scope} service={sheet === 'Browse Gmail' ? 'gmail' : 'calendar'}
          sources={draft.sources} run={run} add={include} />}
      {sheet === 'Add SET pages' && <PageChoices sources={draft.sources}
        add={ids => run('Reading pages…', async () => include(await client.pages(ids)))} />}
      {sheet === 'Paste text' && <PasteSource protect={setPasteDirty} add={s => run('Adding text…', async () => include([s]))} />}
      {sheet === 'Source preview' && preview && <SourcePreview {...preview} locked={!!review}
        append={() => append([preview.source])}
        remove={() => { edit({ sources: draft.sources.filter(s => s !== preview.source) }); setSheet(undefined); }} />}
      {sheet === 'My drafts' && (list.length ? list.map(d => <button key={d.id} className="draft-source justify-between"
        aria-label={`Resume ${d.title || 'Untitled'}`} onClick={() => resume(d.id)}>
        <span>{d.title || 'Untitled'}<span className="block text-xs text-set-dim">
          {d.publishedPageId ? 'Published' : 'Private'} · {new Date(d.updatedAt).toLocaleString()}</span></span><ArrowRight size={16} />
      </button>) : <p>No saved drafts in this workspace.</p>)}
    </DraftSheet>}
  </dialog>;
}
