import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, useBlocker, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, ChevronRight, FilePlus2, FolderOpen, LockKeyhole, PenLine,
  ShieldCheck, X } from 'lucide-react';
import SetMark, { SetWordmark } from './SetMark';
import { DraftSwitch } from './DraftSwitch';
import { DraftDocument, ReviewedText } from './DraftDocument';
import { DraftSources } from './DraftSources';
import SelectedSources from './connections/SelectedSources';
import { useApp } from '../stores/app';
import { ApiError } from '../lib/api';
import { pauseEditorBridge } from '../lib/editorBridge';
import { pageDrafts, type Draft, type DraftConfig, type DraftSummary, type Source } from '../lib/pageDrafts';
import { addSources, appendSources, draftLimit, maxSources, startReview, type Review } from '../lib/draftReview';
import { connectGoogle, createGoogleDoc, disconnectGoogle, exportGoogleCopy, googleConnected, pickGoogleDocs, pickGoogleFiles } from '../lib/googleWorkspace';
import { confirmDialog } from './Confirm';
import type { NoteGuard } from './StudyNotes';
import { DraftCopilot, DraftSuggestions } from './DraftCopilot';
import { DraftSheet, PageChoices, PasteSource, SourcePreview } from './DraftSheets';
import { GoogleExport, GoogleItems, type Destination, type DriveSource, type EventTimes } from './DraftGoogle';
import './pageDraftReview.css';

type Props = { spaceId: string; pageId?: string; draftId?: string; guard: NoteGuard; disabled: boolean };
type Panel = 'Sources' | 'Draft' | 'Copilot';
type Sheet = 'Add SET pages' | 'Paste text' | 'My drafts' | 'Source preview' | 'Browse Gmail' | 'Browse Calendar';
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
      <PenLine size={15} aria-hidden /> <span>Draft<span className={props.pageId ? 'max-sm:sr-only' : ''}> &amp; review</span></span>
    </button>
    {open && createPortal(<Workspace {...props} close={() => { setOpen(false); props.onClosed?.(); }} />, document.body)}
  </>;
}

function Workspace({ spaceId, pageId, draftId, guard, disabled, close }: Props & { close: () => void }) {
  const client = useMemo(() => pageDrafts(spaceId), [spaceId]);
  const workspace = useApp(s => s.spaces.find(item => item.id === spaceId)?.name);
  const scope = useApp(s => s.user!.id + ':' + spaceId);
  const modal = useRef<HTMLDialogElement>(null);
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
  const tooLong = draft.text.length > draftLimit;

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
  const select = useCallback((range: { from: number; to: number } | null) => {
    setSelection(previous => range?.from === previous?.from && range?.to === previous?.to ? previous : range);
  }, []);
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
        <div className="draft-location">
          <span className="draft-brand"><SetMark size={26} /><SetWordmark /></span>
          <span className="draft-space">{workspace}</span>
          <ChevronRight className="draft-divider" size={14} aria-hidden />
          <h2><LockKeyhole size={15} aria-hidden />Private draft</h2>
        </div>
        {!review && <button className="set-btn-ghost" onClick={draftList}><FolderOpen size={15} />My drafts</button>}
        {proof ? <button className="set-btn" onClick={() => { setProof(false); setError(''); }} disabled={!!published}><ArrowLeft size={15} aria-hidden />Back to draft</button>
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
        <ReviewedText draft={draft} />
        <aside className="draft-rail draft-share" aria-label="Sharing options">
          <h3>Review &amp; share</h3>
          <SelectedSources sources={draft.replyLinks} label="Assignment sources"/>
          {published ? <div className="space-y-3">
            <p role="status">Published a new page in {workspace}. This draft is now read-only.</p>
            <Link className="set-btn-primary" to={`/app/space/${spaceId}/page/${published}`}
              onClick={e => { if (disabled) e.preventDefault(); }}>Open new page <ArrowRight size={15} /></Link>
          </div> : <div className="space-y-3">
            <p>Everyone in <strong>{workspace}</strong> can read the new page. Check for private details first.</p>
            <p className="text-set-dim">Publishing locks this draft. The title and text become a new page. Source copies stay private.</p>
            <button className="set-btn-primary w-full" onClick={() => run('Publishing…', publish)}>
              <FilePlus2 size={16} />Publish new page</button>
          </div>}
          {config?.google && <div className="draft-share-google">
            <GoogleExport config={config} links={copies} clearError={() => setError('')}
              create={(kind, times) => run('Creating a copy…', () => exportGoogle(kind, times))} />
            {disconnect}
          </div>}
          {!!published && <button className="set-btn-ghost" onClick={discard}>Discard draft</button>}
        </aside>
      </div> : <>
        <nav aria-label="Draft panels" className="draft-panels">
          <DraftSwitch<Panel> label="Show panel" value={panel} onChange={setPanel} options={[
            { id: 'Sources', label: draft.replyLinks?.length ? 'Sources' : 'Sources (' + draft.sources.length + ')' },
            { id: 'Draft', label: 'Draft' }, { id: 'Copilot', label: 'Copilot' },
          ]} />
        </nav>
        <div className="draft-floor">
          <aside className="draft-sources" aria-label="Sources" data-current={panel === 'Sources'}>
            <DraftSources draft={draft} reviewing={!!review} config={config} inspect={inspect}
              append={append} upload={upload} pages={() => showSheet('Add SET pages')} paste={() => showSheet('Paste text')}
              pick={(kind, range) => run('Choosing files…', () => pick(kind, range))}
              browse={service => showSheet(service === 'gmail' ? 'Browse Gmail' : 'Browse Calendar')}
              disconnect={disconnect} />
          </aside>
          <section className="draft-paper" aria-label="Working document" data-current={panel === 'Draft'}>
            <DraftDocument key={draft.id} draft={draft} review={review} undo={undo} edit={edit} select={select}
              replaceText={text => { edit({ text }); setUndo(draft.text); }} discard={discard} />
          </section>
          <aside className="draft-rail" data-current={panel === 'Copilot'} aria-label="Copilot">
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
        {draft.replyId ? <Link className="-my-2 inline-flex min-h-11 items-center gap-1.5 font-medium text-set-accent hover:underline"
          to={'/app/space/' + spaceId + '/inbox?view=agents&requestId=' + encodeURIComponent(draft.replyId)}>
          <ArrowLeft size={15} aria-hidden/> Original reply
        </Link> : <span className="flex items-center gap-1.5"><ShieldCheck size={14} />Originals unchanged</span>}
        <span aria-live="polite">{published ? 'Published copy' : dirty ? 'Unsaved changes' : draft.version ? 'Saved privately' : 'Only in this tab'}</span>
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
