import { useState } from 'react';
import { api } from '../lib/api';

export default function MediaIndex({ spaceId, editor }: { spaceId: string; editor: boolean }) {
  const url = '/spaces/' + spaceId;
  const [files, setFiles] = useState<{ id: string; name: string }[]>([]),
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
      {editor && (
        <>
          <p className="my-3 text-sm text-set-dim">
            Index a shared file for workspace search. Audio, scans, images and video require the local
            indexer. Video samples up to 80 frames and speech covers up to 30 minutes.
          </p>
          <div className="max-h-60 overflow-auto">
            {files.map((f) => (
              <div key={f.id} className="flex items-center justify-between gap-3 py-1">
                <span className="break-all">{f.name}</span>
                <button className="set-btn" disabled={busy} onClick={() => index(f.id)}>
                  Index
                </button>
              </div>
            ))}
          </div>
        </>
      )}
    </details>
  );
}
