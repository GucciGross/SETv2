import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AudioLines, ClipboardPaste, FileText, Link as LinkIcon, Trash2, Upload } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useNotebookCatalog } from '../lib/notebookCatalog';
import { memoAccept, memoOrigin, memoUpload, type MemoOrigin } from '../lib/voiceMemo';
import { confirmDialog } from './Confirm';
import ListFilter from './ListFilter';

type Source = {
  id: string; name: string; kind: string; chunk_count: number | string; status: string; retryable?: boolean;
  tags?: string[];
  meta?: { notes_page_id?: string; ocr?: boolean; scanned?: boolean; memo?: { origin: MemoOrigin; pageId: string | null } };
};
type Props = {
  spaceId: string; nbId: string; sources: Source[]; cloud: boolean; canEdit: boolean;
  onRead: (id: string) => void; onRecord: (file?: File) => void; reload: () => Promise<void>;
  draftSource?: string; returnToEdit: () => void;
};

function sourceName(text: string) {
  const first = text.trim().split(/\r?\n/, 1)[0].replace(/^#+\s*/, '').trim();
  return first.length > 80 ? first.slice(0, 79).trimEnd() + '…' : first || 'Pasted text';
}

function details(source: Source, canEdit: boolean) {
  if (source.status === 'error' && source.retryable === false) {
    return <span className="text-set-err">No readable text.{canEdit && ' Upload a text copy or paste the text.'}</span>;
  }
  if (source.status === 'error') return <span className="text-set-err">Indexing failed</span>;
  if (source.status !== 'ready') return <span className="text-set-warn">{source.status}…</span>;
  if (!Number(source.chunk_count)) return 'No indexed text';
  return <>{source.chunk_count} {Number(source.chunk_count) === 1 ? 'chunk' : 'chunks'} · <span className="text-set-ok">ready</span></>;
}

export default function NotebookSources({ spaceId, nbId, sources, cloud, canEdit, onRead, onRecord, reload, draftSource, returnToEdit }: Props) {
  const { allNotebooks } = useNotebookCatalog();
  const [form, setForm] = useState<'text' | 'url'>();
  const [url, setUrl] = useState('');
  const [text, setText] = useState('');
  const [name, setName] = useState('');
  const [query, setQuery] = useState('');
  const [pending, setPending] = useState('');
  const [error, setError] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const picker = useRef<HTMLInputElement>(null);
  const body = useRef<HTMLTextAreaElement>(null);
  const address = useRef<HTMLInputElement>(null);
  const problem = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement>();
  const busy = !!pending;
  const endpoint = '/notebooks/' + nbId + '/sources';
  useEffect(() => {
    if (form === 'text') body.current?.focus();
    if (form === 'url') address.current?.focus();
  }, [form]);
  useEffect(() => {
    if (error && !busy) problem.current?.scrollIntoView({ block: 'nearest' });
  }, [error, busy]);

  function toggle(next: typeof form, button?: HTMLButtonElement) {
    if (busy) return;
    setError('');
    setFiles([]);
    if (next === form || !next) {
      setForm(undefined);
      opener.current?.focus();
    } else {
      opener.current = button;
      setForm(next);
    }
  }

  async function submit(kind: 'url' | 'text' | 'files', uploads: File[] = []) {
    if (busy || !canEdit) return;
    if (kind === 'url' && (cloud || !/^https?:\/\//i.test(url.trim()))) {
      setError('Enter a web address starting with https:// or http://.');
      return;
    }
    if (kind === 'text' && !text.trim()) return;
    setError('');
    setFiles([]);
    setPending(kind === 'files' ? 'Uploading…' : kind === 'url' ? 'Fetching page…' : 'Adding text…');
    let index = 0;
    try {
      if (kind === 'files') {
        // Keep only the unconfirmed part of a batch if the connection drops.
        for (; index < uploads.length; index++) {
          if (uploads.length > 1) setPending('Uploading file ' + (index + 1) + ' of ' + uploads.length + '…');
          await api.upload(endpoint, [uploads[index]]);
        }
      } else if (kind === 'text') {
        await api.post(endpoint, { name: name.trim() || sourceName(text), text, kind: 'transcript' });
        setName('');
        setText('');
      } else {
        await api.post(endpoint, { url: url.trim() });
        setUrl('');
      }
      setQuery('');
      if (kind !== 'files') setForm(undefined);
    } catch (error) {
      if (kind === 'files') setFiles(uploads.slice(index));
      setError(error instanceof ApiError && error.status === 413 ? 'The file exceeds the upload limit. Choose a smaller file.'
        : error instanceof ApiError && error.status === 403 ? 'Check your access to add sources to this notebook.'
        : kind === 'url' && error instanceof ApiError && error.status === 400 ? 'Couldn’t fetch this page. Check the address or paste the text.'
        : 'Couldn’t confirm the new source. Check the list before trying again.');
    } finally {
      await reload();
      allNotebooks.reload();
      setPending('');
    }
  }

  async function retry(source: Source) {
    if (busy || !canEdit || !source.retryable || !await confirmDialog({
      title: 'Retry indexing “' + source.name + '”?',
      body: 'SET uses the saved text. If an embedding provider is configured, it receives the text and may charge for indexing.',
      confirmLabel: 'Retry indexing',
    })) return;
    setError('');
    setPending('Retrying indexing…');
    try {
      await api.post('/sources/' + source.id + '/retry');
    } catch (reason) {
      setError(reason instanceof ApiError && reason.status === 403 ? 'You need permission to manage sources.'
        : reason instanceof ApiError && reason.status === 409 ? 'The source changed. Check its current status.'
        : 'Couldn’t confirm the retry. Check the source status before trying again.');
    } finally {
      await reload();
      setPending('');
    }
  }

  async function remove(source: Source) {
    if (busy || !canEdit || !await confirmDialog({ title: 'Remove “' + source.name + '”?',
      body: 'This also removes its indexed chunks.' + (source.meta?.memo?.pageId ? ' The follow-up page and tasks will stay in the workspace.' : ''),
      danger: true, confirmLabel: 'Remove' })) return;
    setError('');
    setPending('Removing source…');
    try { await api.del('/sources/' + source.id); }
    catch { setError('Couldn’t confirm removal. Check the sources before trying again.'); }
    finally {
      await reload();
      allNotebooks.reload();
      setPending('');
    }
  }

  const find = query.trim().toLocaleLowerCase();
  const matches = sources.filter(s => s.name.toLocaleLowerCase().includes(find) ||
    s.tags?.some(tag => tag.includes(find.replace(/^#/, ''))));
  const action = 'inline-flex min-h-11 items-center justify-center gap-2 max-sm:px-2';
  return <div className="mx-auto w-full max-w-[60rem] px-4 pb-24 pt-5 sm:px-8 sm:pt-6">
    {canEdit && <>
      <div className="flex flex-wrap items-center gap-2 max-sm:grid max-sm:grid-cols-2">
        <input ref={picker} type="file" multiple hidden accept={'.pdf,' + memoAccept} disabled={busy}
          onChange={e => {
            const selected = Array.from(e.target.files ?? []);
            e.target.value = '';
            if (selected.some(memoUpload)) {
              if (selected.length !== 1) return setError('Choose one recording or subtitle file at a time. No files were uploaded.');
              setError('');
              return onRecord(selected[0]);
            }
            if (selected.length) void submit('files', selected);
          }} />
        <button type="button" className={'set-btn-primary ' + action} disabled={busy} onClick={() => picker.current?.click()}>
          <Upload size={16} aria-hidden /> Upload files
        </button>
        <button type="button" className={'set-btn ' + action} disabled={busy} aria-expanded={form === 'text'}
          onClick={e => toggle('text', e.currentTarget)}><ClipboardPaste size={16} aria-hidden /> Paste text</button>
        {!cloud && <button type="button" className={'set-btn-ghost ' + action} disabled={busy} aria-expanded={form === 'url'}
          onClick={e => toggle('url', e.currentTarget)}><LinkIcon size={16} aria-hidden /> Web page</button>}
        <button type="button" className={'set-btn-ghost ' + action} disabled={busy} aria-haspopup="dialog" onClick={() => onRecord()}>
          <AudioLines size={16} aria-hidden /> Voice memo
        </button>
      </div>
      {form && <form className="mt-4 border-t border-set-border pt-4" aria-label={form === 'text' ? 'Paste text' : 'Web page'}
        onKeyDown={e => { if (e.key === 'Escape' && !e.nativeEvent.isComposing) toggle(undefined); }}
        onSubmit={e => { e.preventDefault(); void submit(form); }}>
        {form === 'text' ? <>
          <label className="block text-sm font-medium">Source title
            <input className="set-input mb-3 mt-1 min-h-11" disabled={busy} value={name}
              onChange={e => setName(e.target.value)} placeholder={text.trim() ? sourceName(text) : 'Use the first line'} />
          </label>
          <label className="block text-sm font-medium">Source text
            <textarea className="set-input mt-1 h-36" ref={body} placeholder="Paste notes or a transcript…" disabled={busy}
              value={text} onChange={e => setText(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void submit('text');
                }
              }}/>
          </label>
        </> : <label className="block text-sm font-medium">Web address
          <input ref={address} type="url" inputMode="url" className="set-input mt-1 min-h-11" disabled={busy}
            placeholder="https://" value={url} onChange={e => setUrl(e.target.value)} />
        </label>}
        <div className="mt-3 flex items-center gap-2">
          <button className="set-btn-primary min-h-11" disabled={busy || !(form === 'text' ? text : url).trim()}>
            {form === 'text' ? 'Add as source' : 'Fetch page'}
          </button>
          <button type="button" className="set-btn-ghost min-h-11" disabled={busy} onClick={() => toggle(undefined)}>Cancel</button>
        </div>
      </form>}
      {busy && <p className="mt-3 text-sm text-set-dim" role="status">{pending}</p>}
      {error && <div ref={problem} role="alert" className="mt-3 scroll-mb-5 break-words text-sm text-set-err">
        {error}
        {files.length > 0 && <div className="mt-1 flex flex-wrap items-center gap-x-3">
          <span>{files.map(file => file.name).join(', ')}</span>
          <button type="button" className="min-h-11 underline" onClick={() => submit('files', files)}>Retry upload</button>
          <button type="button" className="min-h-11 underline" onClick={() => { setFiles([]); setError(''); }}>Dismiss</button>
        </div>}
      </div>}
    </>}
    {sources.length === 0 ? !form && !busy && <p className="mt-4 border-t border-set-border py-6 text-sm text-set-dim">
      {canEdit ? 'Add a document or voice memo to search it here.' : 'This notebook has no sources yet.'}
    </p> : <>
      {(sources.length > 5 || query) && <div className={canEdit ? 'mt-5 flex' : 'flex'}>
        <ListFilter label="Filter sources" value={query} change={setQuery}/>
      </div>}
      {matches.length === 0 && <p role="status" className="py-6 text-set-dim">No matching sources.</p>}
      <ul className={'divide-y divide-set-border border-y border-set-border empty:hidden ' + (canEdit || query ? 'mt-4' : '')}>
        {matches.map(s => <li key={s.id} className="flex min-w-0 items-center gap-1 py-2 sm:gap-2">
          <button type="button" className="group flex min-h-12 min-w-0 flex-1 items-center gap-3 rounded-md py-2 text-left hover:bg-set-panel2/60 sm:px-2"
            aria-haspopup="dialog" aria-label={'Read ' + s.name} onClick={event => {
              event.currentTarget.focus({ preventScroll: true });
              onRead(s.id);
            }}>
            {s.meta?.memo ? <AudioLines size={17} aria-hidden className="shrink-0 text-set-dim group-hover:text-set-accent" />
              : <FileText size={17} aria-hidden className="shrink-0 text-set-dim group-hover:text-set-accent" />}
            <span className="min-w-0 flex-1 break-words">
              <span className="block text-[0.9375rem] font-semibold">{s.name}</span>
              <span role="status" className="mt-1 block text-xs leading-relaxed text-set-dim">
                {s.meta?.memo && <>{memoOrigin[s.meta.memo.origin]} · </>}
                {details(s, canEdit)}
                {s.meta?.ocr && <span title="Text extracted with Firecrawl AnyDoc OCR"> · OCR</span>}
                {s.meta?.scanned && <> · Scanned PDF{!cloud && '. Set up Firecrawl in Deep Research settings for OCR.'}</>}
              </span>
              {!!s.tags?.length && <span className="mt-1 block text-xs text-set-dim">{s.tags.map(tag => '#' + tag).join('  ')}</span>}
            </span>
            <span className="text-sm font-medium text-set-accent">Read</span>
          </button>
          {canEdit && s.status === 'error' && s.retryable && <button type="button"
            className="set-btn min-h-11 text-sm" aria-label={'Retry indexing ' + s.name} disabled={busy}
            onClick={() => retry(s)}>Retry</button>}
          {s.meta?.notes_page_id && <Link className="set-btn-ghost inline-flex min-h-11 items-center text-sm" aria-label={'Notes for ' + s.name}
            to={'/app/space/' + spaceId + '/page/' + s.meta.notes_page_id}>Notes</Link>}
          {s.meta?.memo?.pageId && <Link className="set-btn-ghost inline-flex min-h-11 items-center text-sm" aria-label={'Tasks for ' + s.name}
            to={'/app/space/' + spaceId + '/page/' + s.meta.memo.pageId}>Tasks</Link>}
          {canEdit && (draftSource === s.id
            ? <button type="button" className="set-btn min-h-11 text-sm" onClick={returnToEdit}>Return to edit</button>
            : <button type="button" className="set-btn-ghost grid size-11 shrink-0 place-items-center p-0 hover:text-set-err"
              aria-label={'Remove ' + s.name} disabled={busy} onClick={() => remove(s)}><Trash2 size={16} aria-hidden /></button>)}
        </li>)}
      </ul>
    </>}
  </div>;
}
