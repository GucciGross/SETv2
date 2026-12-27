import { useEffect, useState } from 'react';
import { Link, useBlocker, useParams, useSearchParams } from 'react-router-dom';
import CodeMirror, { EditorView } from '@uiw/react-codemirror';
import { javascript } from '@codemirror/lang-javascript';
import { FilePlus, Play, Trash2, X } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useApiResource } from '../lib/useApiResource';
import { useApp } from '../stores/app';
import WorkspaceDialog from '../components/WorkspaceDialog';
import { confirmDialog } from '../components/Confirm';

const extensions = [javascript(), EditorView.contentAttributes.of({ 'aria-label': 'JavaScript code' })];
const setup = { lineNumbers: true, foldGutter: true, highlightActiveLine: true };
type Files = { files: { path: string }[]; runnerEnabled: boolean };
type Output = { logs: string[]; result: string; ok: boolean };

export default function CodingView() {
  const { spaceId } = useParams();
  const user = useApp(s => s.user?.id);
  return spaceId && user ? <CodeFiles key={user + '/' + spaceId} spaceId={spaceId} /> : null;
}

function CodeFiles({ spaceId }: { spaceId: string }) {
  const space = useApp(s => s.currentSpaceId === spaceId ? s.spaces.find(item => item.id === spaceId) : undefined);
  const granted = (name: string) => space?.role === 'owner' || space?.role === 'editor' || !!space?.permissions?.includes(name);
  const [query, setQuery] = useSearchParams();
  const path = query.get('file');
  const root = '/spaces/' + spaceId + '/code';
  const files = useApiResource<Files>(space ? root + '/files' : null);
  const [name, setName] = useState('');
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const edit = granted('code');
  const run = granted('runCode') && !!files.data?.runnerEnabled;

  async function create() {
    const file = name.trim();
    if (!edit || busy || !file) return;
    if (!/^[\w./ -]+$/.test(file) || file.includes('..') || file.endsWith('/')) {
      setError('Use letters A–Z, numbers, spaces, dots, hyphens, underscores and / between folders. Avoid two dots in a row.');
      return;
    }
    setBusy(true);
    try {
      await api.put(root + '/file', { path: file, content: '', createOnly: true });
      setCreating(false);
      files.reload();
      setQuery({ file });
    } catch (e) {
      setError(e instanceof ApiError && e.status === 409
        ? 'This file already exists. Choose another name.'
        : 'Couldn’t confirm creation. Check the file list before trying again.');
      files.reload();
    } finally { setBusy(false); }
  }

  return <div className="flex h-full min-h-0 flex-col md:flex-row">
    <section className="shrink-0 overflow-y-auto border-set-border bg-set-panel max-md:max-h-[32%] max-md:border-b md:w-56 md:border-r">
      <header className="flex min-h-14 items-center justify-between gap-1 px-3">
        <h1 className="text-sm font-semibold">Code files</h1>
        {edit && <button type="button" className="set-btn-ghost inline-flex min-h-11 items-center gap-1.5 px-2 text-sm" aria-haspopup="dialog"
          onClick={e => { e.currentTarget.focus(); setName(''); setError(''); setCreating(true); }}>
          <FilePlus size={16} aria-hidden /> New file
        </button>}
      </header>
      {files.loading && !files.data && <p role="status" className="px-3 pb-3 text-sm text-set-dim">Loading files…</p>}
      {files.error && <p role="alert" className="px-3 pb-2 text-sm text-set-err">Couldn’t load the file list.{' '}
        <button className="min-h-11 underline" onClick={files.reload}>Retry</button></p>}
      {files.data && !files.data.files.length && <p className="px-3 pb-4 text-sm text-set-dim">No files yet.</p>}
      <nav aria-label="Code files" className="px-2 pb-2">
        {files.data?.files.map(f => <Link key={f.path} to={{ search: '?' + new URLSearchParams({ file: f.path }) }}
          aria-current={path === f.path ? 'page' : undefined}
          className="flex min-h-11 items-center rounded-lg px-2 py-1 font-mono text-sm hover:bg-set-panel2 aria-[current=page]:bg-set-accent/10 aria-[current=page]:text-set-accent">
          <span className="min-w-0 break-words">{f.path}</span>
        </Link>)}
      </nav>
    </section>
    <section className="flex min-h-0 min-w-0 flex-1 flex-col text-sm">
      {path && space
        ? <CodeDocument key={path} root={root} file={path} edit={edit} run={run}
            removed={() => { files.reload(); setQuery({}, { replace: true }); }} />
        : files.data && !!files.data.files.length &&
          <p className="m-auto px-5 py-8 text-set-dim">Choose a file to {edit ? 'edit' : 'read'}.</p>}
      {granted('runCode') && files.data && <p className="shrink-0 border-t border-set-border px-4 py-2 text-xs leading-relaxed text-set-dim">
        {run ? 'Run only trusted JavaScript. It runs on this server for up to 3 seconds without file or network APIs.'
          : 'JavaScript execution is disabled on this server.'}
      </p>}
    </section>
    {creating && edit && <WorkspaceDialog title="New file" busy={busy} close={() => setCreating(false)}>
      <form className="space-y-3 text-sm" onSubmit={e => { e.preventDefault(); void create(); }}>
        <label className="block font-medium">File path
          <input className="set-input mt-1 min-h-11 font-mono" data-initial-focus required maxLength={300} value={name}
            autoCapitalize="none" autoComplete="off" spellCheck={false} placeholder="notes/proof.js" disabled={busy}
            onChange={e => { setName(e.target.value); setError(''); }} />
        </label>
        {error && <p role="alert" className="text-set-err">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" disabled={busy} className="set-btn-ghost min-h-11" onClick={() => setCreating(false)}>Cancel</button>
          <button className="set-btn-primary min-h-11" disabled={busy || !name.trim()}>{busy ? 'Creating…' : 'Create file'}</button>
        </div>
      </form>
    </WorkspaceDialog>}
  </div>;
}

function CodeDocument({ root, file, edit, run, removed }: {
  root: string; file: string; edit: boolean; run: boolean; removed: () => void;
}) {
  const url = root + '/file?path=' + encodeURIComponent(file);
  const { data, update, error, reload } = useApiResource<{ path: string; content: string }>(url);
  const [draft, setDraft] = useState<string>();
  const content = draft ?? data?.content ?? '';
  const dirty = content !== data?.content && !!data;
  const [busy, setBusy] = useState<'saving' | 'running' | 'deleting'>();
  const [problem, setProblem] = useState('');
  const [output, setOutput] = useState<Output>();
  const blocker = useBlocker(({ currentLocation, nextLocation }) =>
    (dirty || busy === 'saving') && (nextLocation.pathname !== currentLocation.pathname ||
      new URLSearchParams(nextLocation.search).get('file') !== file));
  useEffect(() => {
    if (blocker.state === 'blocked' && !dirty && !busy) blocker.proceed();
  }, [blocker, dirty, busy]);
  useEffect(() => {
    if (!dirty && busy !== 'saving') return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = true; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, busy]);

  async function save() {
    if (!edit || busy || !dirty) return;
    setBusy('saving');
    setProblem('');
    try {
      await api.put(root + '/file', { path: file, content });
      // Keep edits made during the request. Only this snapshot has been confirmed.
      update(previous => ({ ...previous, content }));
    } catch {
      setProblem('Couldn’t confirm the save. Your edits are still here.');
    } finally { setBusy(undefined); }
  }

  async function remove() {
    if (!edit || busy || !await confirmDialog({ title: 'Delete “' + file + '”?',
      body: dirty ? 'This permanently deletes the file and your unsaved changes.' : 'This permanently deletes the file.',
      danger: true, confirmLabel: 'Delete file' })) return;
    setBusy('deleting');
    setProblem('');
    try {
      await api.del(url);
      setDraft(undefined);
      removed();
    } catch { setProblem('Couldn’t confirm deletion. Check the file list before trying again.'); }
    finally { setBusy(undefined); }
  }

  async function execute() {
    if (!run || busy || !content.trim()) return;
    setBusy('running');
    setOutput(undefined);
    try {
      // Run the visible buffer even when someone else has updated the stored file.
      setOutput(await api.post<Output>(root + '/run', { code: content }));
    } catch {
      setOutput({ logs: [], result: 'Couldn’t get the result. Check the server connection and your run permission.', ok: false });
    } finally { setBusy(undefined); }
  }

  if (error) return <p role="alert" className="p-4 text-set-err">Couldn’t open “{file}”.{' '}
    <button className="min-h-11 underline" onClick={reload}>Retry</button></p>;
  if (!data) return <p role="status" className="p-4 text-set-dim">Opening file…</p>;
  const leaving = blocker.state === 'blocked';
  return <>
    <header className="flex shrink-0 flex-wrap items-center gap-x-2 border-b border-set-border px-3 py-1.5">
      <h2 className="min-w-0 flex-1 basis-24 truncate font-mono" title={file}>{file}</h2>
      <span role="status" className="text-xs text-set-dim">{busy === 'saving' ? 'Saving…' : dirty ? 'Unsaved' : edit ? 'Saved' : 'Read only'}</span>
      <div className="ml-auto flex items-center gap-1">
        {edit && <>
          <button aria-label={'Delete ' + file} title="Delete file" type="button" disabled={!!busy}
            className="set-btn-ghost grid size-11 place-items-center p-0 text-set-dim hover:text-set-err"
            onClick={remove}><Trash2 size={16} aria-hidden /></button>
          <button className="set-btn min-h-11 text-sm" disabled={!dirty || !!busy} aria-keyshortcuts="Control+s Meta+s"
            title="Save (Ctrl or ⌘ + S)" onClick={save}>Save</button>
        </>}
        {run && <button className="set-btn-primary inline-flex min-h-11 items-center gap-1.5 text-sm"
          disabled={!!busy || !content.trim()} onClick={execute}>
          <Play size={15} aria-hidden />{busy === 'running' ? 'Running…' : 'Run'}
        </button>}
      </div>
    </header>
    {problem && !leaving && <p role="alert" className="px-4 py-2 text-set-err">{problem}</p>}
    <div className="min-h-32 flex-1 overflow-hidden" onKeyDownCapture={e => {
      if (edit && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void save();
      }
    }}>
      <CodeMirror className="h-full" value={content} height="100%" extensions={extensions} basicSetup={setup}
        theme={document.documentElement.classList.contains('light') ? 'light' : 'dark'}
        readOnly={!edit} onChange={setDraft} indentWithTab={false} />
    </div>
    {output && <section className="max-h-[35%] shrink-0 overflow-auto border-t border-set-border bg-set-panel px-4 pb-3"
      aria-label="Output" tabIndex={0}>
      <div className="flex items-center justify-between">
        <h3 className="font-medium">{output.ok ? 'Output' : 'Run failed'}</h3>
        <button className="set-btn-ghost -mr-2 grid size-11 place-items-center p-0" aria-label="Close output"
          onClick={() => setOutput(undefined)}><X size={16} aria-hidden /></button>
      </div>
      <pre role="status" className={'whitespace-pre-wrap break-words font-mono text-sm ' + (output.ok ? '' : 'text-set-err')}>
        {[...output.logs, output.result].filter(Boolean).join('\n') || 'Finished without output.'}
      </pre>
    </section>}
    {leaving && <WorkspaceDialog title="Save changes?" busy={!!busy} close={blocker.reset}>
      <p className="break-words text-sm">“{file}” has unsaved changes.</p>
      {problem && <p role="alert" className="mt-2 text-sm text-set-err">{problem}</p>}
      <div className="mt-4 flex flex-wrap items-center justify-end gap-2 text-sm">
        <button className="set-btn-ghost mr-auto min-h-11 text-set-err" disabled={!!busy} onClick={blocker.proceed}>Discard</button>
        <button className="set-btn-ghost min-h-11" data-initial-focus disabled={!!busy} onClick={blocker.reset}>Keep editing</button>
        {edit && <button className="set-btn-primary min-h-11" disabled={!!busy} onClick={save}>{busy === 'saving' ? 'Saving…' : 'Save'}</button>}
      </div>
    </WorkspaceDialog>}
  </>;
}
