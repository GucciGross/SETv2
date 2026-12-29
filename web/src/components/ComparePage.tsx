import { useMemo, useState } from 'react';
import { useApiResource } from '../lib/useApiResource';
import {
  comparePage,
  type DraftCopy,
  type PageBase,
  type PageChange,
  type Resolution,
} from '../lib/pageChanges';
import type { PageData } from '../lib/usePageDraft';
import { Sheet } from './WorkspaceSheet';

type Live = PageData & PageBase;

export function ComparePage({
  copy,
  pageId,
  spaceId,
  close,
  apply,
}: {
  copy: DraftCopy;
  pageId: string;
  spaceId: string;
  close: () => void;
  apply: (latest: Live, change: PageChange) => void;
}) {
  const { data, loading, error, reload } = useApiResource<{ page: Live }>('/pages/' + pageId);
  const live = data?.page;
  const available = live?.history_id && live.id === pageId && live.space_id === spaceId;
  return (
    <Sheet title="Review edits" close={close}>
      {loading ? (
        <p role="status">Opening the latest version…</p>
      ) : error || !available ? (
        <p role="alert">
          Couldn’t open this page.{' '}
          <button className="set-btn" onClick={reload}>
            Retry
          </button>
        </p>
      ) : (
        <Decide key={live.history_id} live={live} copy={copy} apply={apply} close={close} />
      )}
    </Sheet>
  );
}

function Decide({
  live,
  copy,
  close,
  apply,
}: {
  live: Live;
  copy: DraftCopy;
  close: () => void;
  apply: (latest: Live, change: PageChange) => void;
}) {
  const [picks, choose] = useState<Resolution>({});
  const [confirmed, confirm] = useState(false);
  const { title, markdown, differences, change, resolved } = useMemo(
    () => comparePage(copy, live, picks),
    [copy, live, picks],
  );
  const writing = Object.keys(change).length > 0;
  const changedRelease = copy.base.activeReleaseId !== live.activeReleaseId;
  return (
    <div className="set-sheet-form">
      {changedRelease ? (
        <p role="alert" className="text-set-warn">
          The approved procedure changed while you were editing.
        </p>
      ) : (
        live.activeReleaseId && <p>These edits affect the working copy only.</p>
      )}
      {differences.length ? (
        <p>Choose which version to keep for each overlapping edit.</p>
      ) : (
        <p>
          {writing
            ? 'The edits fit together. Review the combined page before saving.'
            : 'The saved page already includes your edits.'}
        </p>
      )}
      {differences.map((diff) => (
        <fieldset key={diff.id} className="min-w-0">
          <legend className="mb-1 font-semibold">{diff.label}</legend>
          <div className="grid gap-2">
            {(['saved', 'draft'] as const).map((side) => (
              <label
                key={side}
                className="cursor-pointer rounded-lg border border-set-border p-3 has-[:checked]:border-set-accent"
              >
                <span className="flex items-center gap-2">
                  <input
                    type="radio"
                    name={diff.id}
                    checked={picks[diff.id] === side}
                    className="size-4 accent-set-accent"
                    onChange={() => choose({ ...picks, [diff.id]: side })}
                  />
                  {side === 'saved' ? 'Latest version' : 'My draft'}
                </span>
                <span className="whitespace-pre-wrap font-normal leading-relaxed">
                  {diff[side] || '(empty)'}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      ))}
      {resolved && (
        <section aria-label="Page preview" className="rounded-lg border border-set-border p-3">
          <h3 className="set-display mb-2 text-lg">{title || 'Untitled'}</h3>
          <div className="whitespace-pre-wrap leading-relaxed">{markdown}</div>
        </section>
      )}
      {changedRelease && writing && (
        <label className="cursor-pointer">
          <span className="flex min-h-11 items-center gap-2">
            <input
              type="checkbox"
              checked={confirmed}
              className="size-4 accent-set-accent"
              onChange={(e) => confirm(e.target.checked)}
            />
            Save to the current working copy
          </span>
        </label>
      )}
      <footer>
        <button className="set-btn" onClick={close}>
          Keep editing
        </button>
        <button
          className="set-btn-primary"
          disabled={!resolved || (changedRelease && writing && !confirmed)}
          onClick={() => apply(live, change)}
        >
          {!resolved || writing ? 'Save edits' : 'Use saved page'}
        </button>
      </footer>
    </div>
  );
}
