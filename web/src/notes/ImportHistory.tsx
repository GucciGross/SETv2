import { useState } from 'react';
import { ArrowLeft, ChevronRight } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useApiResource } from '../lib/useApiResource';
import { uuid } from '../lib/utils';
import { Sheet } from '../components/WorkspaceSheet';
import { errorText } from './model';

type Batch = {
  batchId: string;
  createdAt: string;
  title: string;
  folder: string;
  count: number;
  undone: boolean;
};
type Batches = { batches: Batch[]; nextOffset: number | null };
type Review = {
  digest: string;
  notes: { id: string; name: string; status: 'ready' | 'edited' | 'in_use' | 'trashed' }[];
};
const count = (n: number) => n + (n === 1 ? ' note' : ' notes');
const groups = {
  ready: 'Move to Trash',
  edited: 'Keep · edited',
  in_use: 'Keep · still in use',
  trashed: 'Already in Trash',
};

export default function ImportHistory({
  root,
  close,
  undone,
}: {
  root: string;
  close: () => void;
  undone: (ids: string[]) => void;
}) {
  const [offset, page] = useState(0);
  const [batch, select] = useState<Batch>();
  const [requestId, renew] = useState(uuid);
  const [busy, wait] = useState(false);
  const [error, report] = useState('');
  const [stale, changed] = useState(false);
  const path = root + '/imports';
  const recent = useApiResource<Batches>(batch ? null : path + '?offset=' + offset);
  const review = useApiResource<Review>(batch ? path + '/' + batch.batchId : null);
  const current = batch ? review : recent;
  const total = review.data?.notes.filter((n) => n.status === 'ready').length ?? 0;
  function open(value?: Batch) {
    select(value);
    renew(uuid());
    report('');
    changed(false);
  }
  async function undo() {
    if (busy || !batch || !total || !review.data || stale) return;
    wait(true);
    report('');
    try {
      const result = await api.post<{ ids: string[] }>(path + '/' + batch.batchId + '/undo', {
        digest: review.data.digest,
        requestId,
      });
      undone(result.ids);
    } catch (err) {
      changed(err instanceof ApiError && err.status === 409);
      report(errorText(err, 'Couldn’t confirm the undo. Reconnect and retry.'));
    } finally {
      wait(false);
    }
  }
  return (
    <Sheet title={batch ? 'Undo import' : 'Recent imports'} close={close} busy={busy}>
      <div className="set-sheet-form">
        {current.error ? (
          <p role="alert">
            {errorText(current.error, 'Couldn’t check this import.')}{' '}
            <button className="underline" onClick={current.reload}>
              Retry
            </button>
          </p>
        ) : current.loading ? (
          <p role="status">Checking notes…</p>
        ) : batch && review.data ? (
          <>
            <p>
              {total
                ? 'Only unchanged notes move to Trash. You can restore them with their attachments.'
                : 'No unchanged, unused notes remain in this import.'}
            </p>
            <div className="note-review">
              {(Object.keys(groups) as (keyof typeof groups)[]).map((status) => {
                const rows = review.data!.notes.filter((n) => n.status === status);
                return (
                  rows.length > 0 && (
                    <details key={status} open={rows.length <= 8}>
                      <summary>
                        {groups[status]} ({rows.length})
                      </summary>
                      <ul>
                        {rows.map((n) => (
                          <li key={n.id}>{n.name}</li>
                        ))}
                      </ul>
                    </details>
                  )
                );
              })}
            </div>
            {review.data.notes.some((n) => n.status === 'in_use') && (
              <p className="text-set-dim text-sm">
                Notes with links from other notes, shared passages, memory or agent access stay in your
                library.
              </p>
            )}
          </>
        ) : (
          recent.data && (
            <>
              {!recent.data.batches.length && <p>You haven’t imported any notes here.</p>}
              <div>
                {recent.data.batches.map((entry) => (
                  <button
                    key={entry.batchId}
                    disabled={entry.undone}
                    className="note-batch"
                    onClick={() => open(entry)}
                  >
                    <span>
                      <strong>{[entry.folder, entry.title].filter(Boolean).join('/')}</strong>
                      <small>
                        {new Date(entry.createdAt).toLocaleString()} · {count(entry.count)}
                        {entry.undone && ' · Undone'}
                      </small>
                    </span>
                    {!entry.undone && <ChevronRight size={16} aria-hidden />}
                  </button>
                ))}
              </div>
              <div className="flex gap-2">
                {offset > 0 && (
                  <button className="set-btn" onClick={() => page(offset - 10)}>
                    Newer
                  </button>
                )}
                {recent.data.nextOffset != null && (
                  <button className="set-btn" onClick={() => page(recent.data!.nextOffset!)}>
                    Older
                  </button>
                )}
              </div>
            </>
          )
        )}
        {error && <p role="alert">{error}</p>}
        <footer>
          <button className="set-btn" disabled={busy} onClick={() => (batch ? open() : close())}>
            <ArrowLeft size={16} aria-hidden /> {batch ? 'Imports' : 'Back'}
          </button>
          {stale ? (
            <button
              className="set-btn-primary"
              onClick={() => {
                open(batch);
                review.reload();
              }}
            >
              Review again
            </button>
          ) : (
            !!total &&
            !current.error &&
            !current.loading && (
              <button className="set-btn-primary" disabled={busy} onClick={undo}>
                {busy ? 'Moving…' : 'Move ' + count(total) + ' to Trash'}
              </button>
            )
          )}
        </footer>
      </div>
    </Sheet>
  );
}
