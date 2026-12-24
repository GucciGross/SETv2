import { useEffect, useState } from 'react';
import { api, ApiError } from '../lib/api';
import { uuid } from '../lib/utils';
import { confirmDialog } from './Confirm';
import { History, X } from 'lucide-react';

type WorkspaceFile = { id: string; name: string; series_id: string; history_id: string };
type FileRevision = { id: string; operation: string; current: boolean; source: string; author?: string;
  agent_name?: string; created_at: string; file: { id: string; name: string; size_bytes: number; sha256?: string } };

function FileHistory({ url, file, saved, close }: {
  url: string; file: WorkspaceFile; saved: (f: WorkspaceFile) => void; close: () => void;
}) {
  const path = url + '/files/' + file.series_id;
  const [versions, setVersions] = useState<FileRevision[]>([]);
  const [more, setMore] = useState(false);
  const [upload, setUpload] = useState<File>();
  const [requestId, setKey] = useState(uuid);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [stale, setStale] = useState(false);
  async function load(offset = 0) {
    try {
      const response = await api.get(path + '/revisions?offset=' + offset);
      setVersions(old => offset ? [...old, ...response.versions] : response.versions);
      setMore(response.versions.length === 50);
      if (!offset && response.versions[0]?.id !== file.history_id) setStale(true);
    } catch {
      setMessage('File history unavailable. Check your editing access.');
    }
  }
  useEffect(() => { void load(); }, [file.history_id]);
  async function change(version?: FileRevision) {
    if (busy || stale || (!upload && !version)) return;
    if (version && !await confirmDialog({ title: 'Restore ' + version.file.name + '?',
      body: 'The current file will stay in history. Existing links keep their original version.', confirmLabel: 'Restore' })) return;
    const check = { baseId: file.history_id, requestId };
    setBusy(true);
    try {
      const result = version ? await api.post(path + '/restore', { ...check, versionId: version.id })
        : await api.upload(path + '/replace?' + new URLSearchParams(check), [upload!]);
      saved(result.file);
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) setStale(true);
      setMessage(error instanceof Error ? error.message : 'Could not save this file. Try again.');
    } finally { setBusy(false); }
  }
  return <section aria-label="File history" className="my-2 rounded-xl border border-set-border p-3 text-sm">
    <div className="flex items-center justify-between">
      <h3 className="font-semibold">File history</h3>
      <button className="set-btn" aria-label="Close file history" disabled={busy} onClick={close}><X size={16}/></button>
    </div>
    <p className="mb-3 text-set-dim">Existing links keep their original version. Index the new file to search its text.</p>
    {versions.length > 0 && !stale && <div className="flex flex-wrap items-center gap-2">
      <input className="min-w-0 max-w-full flex-1" aria-label="New file version" type="file" disabled={busy}
        onChange={e => { setKey(uuid()); setUpload(e.target.files?.[0]); }} />
      <button className="set-btn" disabled={!upload || busy} onClick={() => change()}>Replace file</button>
    </div>}
    {message && <p role="alert" className="my-2">{message}</p>}
    {stale && <p role="alert">The current file changed. Close and reopen the file list to compare.</p>}
    <ol className="mt-3 divide-y divide-set-border">
      {versions.map(v => <li key={v.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
        <div className="min-w-0 flex-1">
          <a className="break-all font-medium underline" href={'/api/files/' + v.file.id} download={v.file.name}>{v.file.name}</a>
          <p className="text-xs text-set-dim">{v.file.size_bytes.toLocaleString()} bytes · {v.agent_name || v.author || 'Unknown author'} · {v.source} · {new Date(v.created_at).toLocaleString()}</p>
          {v.file.sha256 && <details><summary className="cursor-pointer text-xs text-set-dim">SHA-256</summary><code className="break-all text-xs">{v.file.sha256}</code></details>}
        </div>
        {v.current ? <span className="font-medium">Current</span> : v.file.id !== file.id &&
          <button className="set-btn" disabled={busy || stale} onClick={() => change(v)}>Restore</button>}
      </li>)}
    </ol>
    {more && <button className="set-btn" onClick={() => load(versions.length)}>Load older versions</button>}
  </section>;
}

export default function MediaIndex({ spaceId, editor, filesAllowed }: { spaceId: string; editor: boolean; filesAllowed: boolean }) {
  const url = '/spaces/' + spaceId;
  const [selected, select] = useState('');
  const [files, setFiles] = useState<WorkspaceFile[]>([]),
    [matches, setMatches] = useState<any[]>([]);
  const [text, setText] = useState(''),
    [status, setStatus] = useState(''),
    [busy, setBusy] = useState(false);
  async function search() {
    try {
      const results = await api.get(url + '/media?search=' + encodeURIComponent(text.trim()));
      setMatches(results.matches);
      setStatus(results.matches.length ? '' : 'No indexed text found.');
    } catch {
      setStatus('Could not load matches.');
    }
  }
  async function index(id: string) {
    setBusy(true);
    setStatus('Extracting text…');
    try {
      const result = await api.post(url + '/media/' + id, {});
      setStatus('Indexed ' + result.indexed + ' segments · ' + result.kinds.join(', '));
    } catch (e: any) {
      setStatus(e.message || 'Could not index file.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <details
      className="set-card mb-4 p-4"
      onToggle={(e) => {
        if (e.target !== e.currentTarget) return;
        select('');
        if (e.currentTarget.open)
          api
            .get(url + '/files')
            .then((r) => setFiles(r.files))
            .catch(() => setStatus('Files unavailable.'));
      }}
    >
      <summary className="cursor-pointer font-semibold">Search files and recordings</summary>
      <form
        className="my-3 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void search();
        }}
      >
        <input
          className="set-input min-w-0 flex-1"
          placeholder="Find words in indexed files"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <button className="set-btn">Search</button>
      </form>
      <p role="status" className="text-sm">
        {status}
      </p>
      {matches.map((m, i) => (
        <article key={i} className="border-b border-set-border py-3">
          <strong>{m.name}</strong> · {m.kind}{' '}
          {m.page
            ? 'p. ' + m.page
            : m.seconds != null
              ? Math.floor(m.seconds / 60) + ':' + String(Math.floor(m.seconds % 60)).padStart(2, '0')
              : ''}
          <p className="break-words text-sm">{m.excerpt}</p>
        </article>
      ))}
      {(editor || filesAllowed) && (
        <>
          <p className="my-3 text-sm text-set-dim">
            Index a shared file for workspace search. Audio, scans, images and video require the local
            indexer. Video samples up to 80 frames and speech covers up to 30 minutes.
          </p>
          <div className="max-h-[55vh] overflow-auto">
            {files.map((f) => (
              <div key={f.id}>
              <div className="flex flex-wrap items-center justify-between gap-2 py-1">
                <span className="min-w-0 flex-1 break-all">{f.name}</span>
                {filesAllowed && f.series_id && <button className="set-btn flex items-center gap-1.5" aria-expanded={selected === f.series_id}
                  onClick={() => select(selected === f.series_id ? '' : f.series_id)}><History size={15}/> History</button>}
                {editor && <button className="set-btn" disabled={busy} onClick={() => index(f.id)}>
                  Index
                </button>}
              </div>
              {selected === f.series_id && <FileHistory url={url} file={f} close={() => select('')}
                saved={next => { setFiles(old => old.map(item => item.series_id === f.series_id ? next : item)); setMatches([]); setStatus('File version saved.'); }} />}
              </div>
            ))}
          </div>
        </>
      )}
    </details>
  );
}
