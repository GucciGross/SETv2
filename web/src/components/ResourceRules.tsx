import { useEffect, useState } from 'react';
import { api } from '../lib/api';

type Resource = { id: string; label: string; collection_id: string | null; governed_by: string | null };
export default function ResourceRules({ url, id }: { url: string; id: string }) {
  const [kind, select] = useState('pages'),
    [search, find] = useState(''),
    [offset, skip] = useState(0);
  const [rows, setRows] = useState<Resource[]>(),
    [error, fail] = useState(''),
    [busy, lock] = useState(false),
    [revision, reload] = useState(0);
  const [open, toggle] = useState(false);
  useEffect(() => {
    if (!open) return;
    let active = true;
    setRows(undefined);
    fail('');
    const timer = setTimeout(() => {
      api
        .get(url + '/resources?' + new URLSearchParams({ kind, search, offset: String(offset) }))
        .then((data) => {
          if (active) setRows(data.resources);
        })
        .catch(() => {
          if (active) fail('Could not load workspace items.');
        });
    }, 150);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [open, url, kind, search, offset, revision]);
  async function change(row: Resource) {
    lock(true);
    try {
      await api.post(url + '/resources', { kind, id: row.id, protect: !row.collection_id });
      reload((n) => n + 1);
    } catch {
      fail('Could not change permissions. Refresh and check the current rule.');
    } finally {
      lock(false);
    }
  }
  return (
    <details onToggle={(e) => toggle(e.currentTarget.open)}>
      <summary className="cursor-pointer">Workspace editing rules</summary>
      <p className="text-set-dim text-sm my-2">
        Require this collection’s Edit permission to change a shared item. Workspace members keep read access.
        Owners retain control. File rules apply to indexing.
      </p>
      <div className="flex flex-wrap gap-2 mb-3">
        <select
          aria-label="Resource type"
          className="set-input"
          value={kind}
          disabled={busy}
          onChange={(e) => {
            select(e.target.value);
            skip(0);
            find('');
          }}
        >
          <option value="pages">Pages</option>
          <option value="databases">Databases</option>
          <option value="learning_paths">Learning paths</option>
          <option value="files">Files</option>
        </select>
        <input
          className="set-input min-w-0 flex-1"
          value={search}
          maxLength={200}
          placeholder="Find a workspace item"
          onChange={(e) => {
            find(e.target.value);
            skip(0);
          }}
        />
      </div>
      {error && <p role="alert">{error}</p>}
      {!error && !rows && <p role="status">Loading…</p>}
      {rows?.length === 0 && <p>No matching items.</p>}
      {rows?.map((row) => (
        <div key={row.id} className="flex flex-wrap gap-2 items-center border-t border-set-border py-2">
          <div className="flex-1 min-w-32 break-words">
            <div>{row.label || 'Untitled'}</div>
            <div className="text-sm text-set-dim">{row.governed_by || 'Workspace editors'}</div>
          </div>
          {(!row.collection_id || row.collection_id === id) && (
            <button className="set-btn" disabled={busy} onClick={() => change(row)}>
              {row.collection_id ? 'Allow workspace editors' : 'Limit editing'}
            </button>
          )}
        </div>
      ))}
      {offset > 0 && (
        <button className="set-btn" onClick={() => skip(offset - 30)}>
          Previous
        </button>
      )}
      {rows?.length === 30 && (
        <button className="set-btn" onClick={() => skip(offset + 30)}>
          Next
        </button>
      )}
    </details>
  );
}
