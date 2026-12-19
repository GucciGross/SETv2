import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useApp } from '../stores/app';
import { api } from '../lib/api';
import { confirmDialog } from './Confirm';

type Merge = {
  id: string;
  title: string;
  sponsor: string;
  agent_name?: string;
  explanation: string;
  markdown: string;
  sources: { id: string; title: string }[];
  state: 'pending' | 'approved';
  result_id?: string;
};

export default function MergeReview({ spaceId, onChange }: { spaceId: string; onChange: () => void }) {
  const owner = useApp((s) => s.spaces.some((w) => w.id === spaceId && (w.role === 'owner' || w.permissions?.includes('merge'))));
  const [items, setItems] = useState<Merge[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const url = '/spaces/' + spaceId + '/merges';
  useEffect(() => {
    if (!owner) return;
    let current = true;
    api
      .get(url)
      .then((r) => {
        if (current) setItems(r.merges);
      })
      .catch(() => {
        if (current) setError('Could not load merge proposals.');
      });
    return () => {
      current = false;
    };
  }, [owner, url]);
  if (!owner) return null;
  async function decide(m: Merge, state: 'approved' | 'rejected' | 'undone') {
    if (
      state !== 'rejected' &&
      !(await confirmDialog({
        title: state === 'approved' ? 'Merge these pages?' : 'Undo merge?',
        body:
          state === 'approved'
            ? 'Create the combined page and move the originals to Trash. Check the draft for missing information first.'
            : 'Restore all original pages and move the merged page to Trash.',
        confirmLabel: state === 'approved' ? 'Merge pages' : 'Undo merge',
      }))
    )
      return;
    setBusy(true);
    setError('');
    try {
      await api.post(url + '/' + m.id, { state });
      setItems((await api.get(url)).merges);
      onChange();
    } catch (e: any) {
      setError(e.message || 'Could not confirm the decision. Refresh Activity to check.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="mb-4 space-y-2">
      {!!error && (
        <p role="alert" className="text-set-err">
          {error}
        </p>
      )}
      {items.map((m) => (
        <details key={m.id} className="set-card p-4 text-sm">
          <summary className="cursor-pointer font-semibold">
            {m.state === 'pending' ? 'Review merge' : 'Merged'} · {m.sources.length} pages → {m.title}
          </summary>
          <p className="mt-3 text-set-dim">
            Proposed by {m.agent_name ? m.agent_name + ' via ' : ''}
            {m.sponsor}
          </p>
          <p className="my-2 whitespace-pre-wrap break-words">{m.explanation}</p>
          <ul>
            {m.sources.map((source) => (
              <li key={source.id}>
                {m.state === 'pending' ? (
                  <Link className="underline" to={`/app/space/${spaceId}/page/${source.id}`}>
                    {source.title}
                  </Link>
                ) : (
                  source.title
                )}
              </li>
            ))}
          </ul>
          <pre className="my-3 max-h-80 overflow-auto whitespace-pre-wrap break-words bg-set-panel2 p-3">
            {m.markdown}
          </pre>
          <div className="flex flex-wrap gap-2">
            {m.state === 'pending' ? (
              <>
                <button className="set-btn-primary" disabled={busy} onClick={() => decide(m, 'approved')}>
                  Merge and move originals to Trash
                </button>
                <button className="set-btn" disabled={busy} onClick={() => decide(m, 'rejected')}>
                  Reject
                </button>
              </>
            ) : (
              <>
                <Link className="set-btn" to={`/app/space/${spaceId}/page/${m.result_id}`}>
                  Open merged page
                </Link>
                <button className="set-btn" disabled={busy} onClick={() => decide(m, 'undone')}>
                  Undo merge
                </button>
              </>
            )}
          </div>
        </details>
      ))}
    </section>
  );
}
