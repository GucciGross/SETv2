import { useId, useMemo, useState } from 'react';
import { ArrowLeft, ChevronRight, LockKeyhole, Search } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useApiResource } from '../lib/useApiResource';
import { uuid } from '../lib/utils';
import ListFilter from '../components/ListFilter';
import { Sheet } from '../components/WorkspaceSheet';
import { errorText, normalize } from './model';
import {
  describeImport, groupNotes, noteCount, noteStatuses,
  type GroupedNotes, type ImportRecord, type ImportReview, type ReviewNote, type Status,
} from './importRecords';

type Batch = ReturnType<typeof describeImport>;
type Batches = { batches: ImportRecord[]; nextOffset: number | null };
const matchCount = (n: number) => n + (n === 1 ? ' match' : ' matches');
const undoGroups = {
  ready: 'Move to Trash',
  edited: 'Keep · edited',
  in_use: 'Keep · still in use',
  trashed: 'Already in Trash',
  unknown: 'Status unknown',
};
const pageSize = 20;

function ImportSummary({ batch }: { batch: Batch }) {
  return (
    <span className="min-w-0">
      <strong className="block"><bdi>{batch.firstNote}</bdi></strong>
      <span className="block text-sm text-set-dim tabular-nums">
        {batch.date ? <time dateTime={batch.date.value}>{batch.date.label}</time> : 'Date unknown'}
      </span>
      <span className="block text-sm">
        {batch.count === undefined ? 'Note count unknown' : noteCount(batch.count) + ' imported'}
        {' · '}{batch.status}
      </span>
    </span>
  );
}

function ReviewGroup({
  label,
  total,
  rows,
  filtered,
  openNote,
}: {
  label: string;
  total: number;
  rows: ReviewNote[];
  filtered: boolean;
  openNote?: (id: string) => void;
}) {
  const [start, setStart] = useState(0);
  const end = Math.min(start + pageSize, rows.length);
  const hasPrevious = start > 0;
  const hasNext = end < rows.length;
  return (
    <details open={filtered ? rows.length > 0 : total <= 8}>
      <summary>
        {label} ({total})
        {filtered && <span className="text-sm text-set-dim"> · {matchCount(rows.length)}</span>}
      </summary>
      {rows.length > pageSize && (
        <nav aria-label={label + ' pages'} className="mb-2 flex flex-wrap items-center gap-2 text-sm">
          {/* Keep focus on the pressed button when it reaches either end. */}
          <button
            type="button"
            className="set-btn aria-disabled:opacity-50"
            aria-label={'Previous page · ' + label}
            aria-disabled={!hasPrevious}
            tabIndex={hasPrevious ? 0 : -1}
            onClick={() => hasPrevious && setStart(start - pageSize)}
          >
            Previous
          </button>
          <button
            type="button"
            className="set-btn aria-disabled:opacity-50"
            aria-label={'Next page · ' + label}
            aria-disabled={!hasNext}
            tabIndex={hasNext ? 0 : -1}
            onClick={() => hasNext && setStart(end)}
          >
            Next
          </button>
          <span role="status" aria-atomic="true" className="text-set-dim tabular-nums">
            <span className="sr-only">{label}, </span>
            {start + 1 === end ? end : `${start + 1}–${end}`} of {rows.length}
          </span>
        </nav>
      )}
      {rows.length ? (
        <ul aria-label={label} className={openNote && 'note-import-list'}>
          {rows.slice(start, end).map(({ name, openId }, index) => (
            <li key={start + index}>
              {openNote && openId ? (
                <button type="button" className="note-batch" onClick={() => openNote(openId)}>
                  <span className="sr-only">Open note </span>
                  <bdi>{name}</bdi>
                  <ChevronRight size={16} aria-hidden />
                </button>
              ) : <bdi>{name || 'Note name unknown'}</bdi>}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-set-dim">No matching notes in this group.</p>
      )}
    </details>
  );
}

function ReviewNotes({ grouped, hint, openNote }: {
  grouped: GroupedNotes;
  hint: string;
  openNote?: (id: string) => void;
}) {
  const [term, search] = useState('');
  const query = normalize(term);
  const groups = openNote ? noteStatuses : undoGroups;
  const sections = (Object.keys(groups) as Status[]).map((status) => {
    const notes = grouped[status];
    const rows = query ? notes.filter((note) => normalize(note.name).includes(query)) : notes;
    return { status, total: notes.length, rows };
  });
  const matches = sections.reduce((sum, section) => sum + section.rows.length, 0);
  return (
    <div className="note-review">
      <ListFilter
        label={openNote ? 'Search this import by name or folder' : 'Search notes by name'}
        placeholder={openNote ? 'Search current names or folders' : undefined}
        value={term}
        change={search}
      />
      {!openNote && (
        <p id={hint} className="my-2 text-sm text-set-dim">
          Search filters this review only.
          {grouped.ready.length > 0 && ' Undo moves all eligible notes, even those on other pages.'}
        </p>
      )}
      <p role="status" aria-atomic="true" className="mt-2 text-sm">
        {query && (matches ? matchCount(matches) : 'No matching notes.')}
      </p>
      {sections.map(({ status, total, rows }) =>
        total > 0 && (
          <ReviewGroup
            key={status + ':' + query}
            label={groups[status]}
            total={total}
            rows={rows}
            filtered={!!query}
            openNote={openNote}
          />
        ),
      )}
    </div>
  );
}

function ImportList({ data, offset, page, open }: {
  data: Batches;
  offset: number;
  page: (offset: number) => void;
  open: (batch: Batch) => void;
}) {
  const { batches, nextOffset } = data;
  const older = nextOffset !== null && Number.isSafeInteger(nextOffset) && nextOffset > offset;
  return (
    <>
      <p className="flex items-center gap-2 text-sm text-set-dim">
        <LockKeyhole size={15} aria-hidden /> Your private notes in this workspace
      </p>
      {batches.length ? (
        <div>
          <p className="text-sm">History shows the first note’s original path. Source filenames aren’t recorded here.</p>
          <ul>
            {batches.map((record, index) => {
              const entry = describeImport(record);
              return (
                <li key={index}>
                  {entry.id ? (
                    <button type="button" className="note-batch" onClick={() => open(entry)}>
                      <ImportSummary batch={entry} />
                      <span className="flex items-center text-sm font-semibold text-set-accent">
                        View notes <ChevronRight size={16} aria-hidden />
                      </span>
                    </button>
                  ) : (
                    <div className="note-batch">
                      <ImportSummary batch={entry} />
                      <span className="text-sm text-set-dim">
                        {record?.undone === true ? 'Check Trash for moved notes.' : 'Details unavailable'}
                      </span>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ) : <p>{offset ? 'No older imports found.' : 'You have no recorded imports here.'}</p>}
      {(offset > 0 || older) && (
        <nav aria-label="Import history" className="flex gap-2">
          {offset > 0 && (
            <button className="set-btn" onClick={() => page(Math.max(0, offset - 10))}>Newer</button>
          )}
          {older && (
            <button className="set-btn" onClick={() => page(nextOffset)}>Older</button>
          )}
        </nav>
      )}
    </>
  );
}

export default function ImportHistory({
  root,
  close,
  openNote,
  findNote,
  undone,
}: {
  root: string;
  close: () => void;
  openNote: (id: string) => void;
  findNote: () => void;
  undone: (ids: string[]) => void;
}) {
  const [offset, page] = useState(0);
  const [batch, select] = useState<Batch>();
  const [requestId, renew] = useState<string>();
  const [busy, wait] = useState(false);
  const [error, report] = useState('');
  const [stale, changed] = useState(false);
  const scopeHint = useId();
  const path = root + '/imports';
  const recent = useApiResource<Batches>(batch ? null : path + '?offset=' + offset);
  const review = useApiResource<ImportReview>(batch?.id ? path + '/' + batch.id : null);
  const current = batch ? review : recent;
  const details = useMemo(
    () => review.data && Array.isArray(review.data.notes) ? groupNotes(review.data, batch?.count) : undefined,
    [review.data, batch],
  );
  const total = details?.grouped.ready.length ?? 0;
  const missing = batch ? !details : !Array.isArray(recent.data?.batches);
  const canUndo = details?.complete && total > 0 && !current.error && !current.loading;
  const title = requestId ? 'Undo import' : batch ? 'Imported notes' : 'Recent imports';
  function resetReview(id?: string) {
    renew(id);
    report('');
    changed(false);
  }
  function back() {
    if (!batch) return close();
    select(undefined);
    resetReview();
  }
  async function undo() {
    if (busy || !batch?.id || !requestId || !canUndo || !review.data || stale) return;
    wait(true);
    report('');
    try {
      const result = await api.post<{ ids: string[] }>(path + '/' + batch.id + '/undo', {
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
    <Sheet key={title + offset} title={title} close={close} busy={busy}>
      <div className="set-sheet-form">
        {current.loading ? (
          <p role="status">{batch ? 'Checking notes…' : 'Loading import history…'}</p>
        ) : current.error || missing ? (
          <p role="alert">
            {errorText(current.error, batch ? 'Couldn’t check this import.' : 'Couldn’t load import history.')}{' '}
            <button className="underline" onClick={current.reload}>
              Retry
            </button>
          </p>
        ) : batch && details ? (
          <>
            <div>
              <p className="text-sm text-set-dim">First note at import</p>
              <ImportSummary batch={batch} />
            </div>
            {!details.complete ? (
              <p role="status">Some details are unavailable. Undo requires a complete review.</p>
            ) : requestId && (
              <p>
                {total
                  ? 'Only unchanged notes move to Trash. You can restore them with their attachments.'
                  : 'No unchanged, unused notes remain in this import.'}
              </p>
            )}
            {review.data?.notes.length ? (
              <ReviewNotes
                key={review.data.digest}
                grouped={details.grouped}
                hint={scopeHint}
                openNote={requestId ? undefined : openNote}
              />
            ) : <p>No notes listed for this import.</p>}
            {requestId && details.grouped.in_use.length > 0 && (
              <p className="text-set-dim text-sm">
                Notes with links from other notes, shared passages, memory or agent access stay in your
                library.
              </p>
            )}
          </>
        ) : recent.data && <ImportList data={recent.data} offset={offset} page={page} open={select} />}
        {error && <p role="alert">{error}</p>}
        <footer>
          <button className="set-btn" disabled={busy} onClick={back}>
            <ArrowLeft size={16} aria-hidden /> {batch ? 'Imports' : 'Back'}
          </button>
          {!requestId && !current.loading && !current.error && (!batch || !details?.complete) && (
            <button className="set-btn" onClick={findNote}><Search size={16} aria-hidden /> Find a note</button>
          )}
          {stale ? (
            <button
              className="set-btn-primary"
              onClick={() => {
                resetReview(uuid());
                review.reload();
              }}
            >
              Review again
            </button>
          ) : canUndo && (
            requestId ? (
              <button className="set-btn-primary" aria-describedby={scopeHint} disabled={busy} onClick={undo}>
                {busy ? 'Moving…' : 'Move ' + noteCount(total) + ' to Trash'}
              </button>
            ) : (
              <button className="set-btn" onClick={() => renew(uuid())}>Review undo</button>
            )
          )}
        </footer>
      </div>
    </Sheet>
  );
}
