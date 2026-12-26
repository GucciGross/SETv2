import { useLayoutEffect, useRef, useState } from 'react';
import { FileDiff, X } from 'lucide-react';
import { ApiError } from '../../lib/api';
import { useApiResource } from '../../lib/useApiResource';
import { useInboxRefresh } from '../../lib/useInboxRefresh';
import RevisionComparison from '../RevisionComparison';
import { action } from './useAssignments';

type Snapshot = { title: string; markdown: string; at: string };
type Props = { spaceId: string; workId: string; version: number; index: number; title: string };
const time = (value: string) => new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' });

export default function WatchComparison(props: Props) {
  const [open, show] = useState(false);
  return <>
    <button type="button" aria-haspopup="dialog" className={action} onClick={() => show(true)}>
      <FileDiff size={15} aria-hidden/>View changes<span className="sr-only"> to {props.title}</span>
    </button>
    {open && <Comparison {...props} close={() => show(false)}/>}
  </>;
}

function Comparison({ spaceId, workId, version, index, close }: Props & { close: () => void }) {
  const modal = useRef<HTMLDialogElement>(null);
  const [view, select] = useState<'Changes' | 'Before' | 'After'>('Changes');
  const { data, error, loading, reload } = useApiResource<{ before: Snapshot; after: Snapshot }>(
    '/spaces/' + spaceId + '/mcp/mine/handoffs/' + workId + '/changes/' + index + '?version=' + version);
  useInboxRefresh(true, null, reload);
  useLayoutEffect(() => {
    const dialog = modal.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  const blocked = error instanceof ApiError && [403, 404, 409].includes(error.status);
  const snapshot = view === 'Before' ? data?.before : data?.after;
  return <dialog ref={modal} aria-label="Page changes" onCancel={close} onKeyDown={e => e.stopPropagation()}
    className="set-card m-auto max-h-[86dvh] w-[min(40rem,calc(100%-1.5rem))] max-w-none overflow-y-auto overscroll-contain p-0 text-left text-set-text backdrop:bg-black/60"
    onClick={e => { if (e.target === e.currentTarget) close(); }}>
    <div className="min-w-0 p-4 text-sm leading-relaxed [overflow-wrap:anywhere] sm:p-6">
      <header className="flex items-start justify-between gap-4">
        <h2 className="pt-1 text-xl font-semibold">{error ? 'Page changes' : snapshot?.title || 'Page changes'}</h2>
        <button type="button" className="set-btn-ghost -mr-2 -mt-2 grid size-11 shrink-0 place-items-center p-0"
          aria-label="Close changes" onClick={close}><X size={19} aria-hidden/></button>
      </header>
      {loading && !data ? <p role="status" className="mt-3">Loading versions…</p>
        : error ? <div role="alert" className="mt-3">{blocked ? 'These versions are no longer available.' : 'Couldn’t load both versions.'}{' '}
          <button type="button" className={action} disabled={loading} onClick={reload}>Retry</button>
        </div>
        : data && snapshot && <>
          <div className="mt-3 flex rounded-lg border border-set-border bg-set-bg p-1" role="group" aria-label="Compare versions">
            {(['Changes', 'Before', 'After'] as const).map(option => <button key={option} type="button"
              aria-pressed={view === option} onClick={() => select(option)}
              className="min-h-11 flex-1 rounded-md font-medium text-set-dim aria-pressed:bg-set-panel aria-pressed:text-set-accent aria-pressed:shadow-sm">
              {option}
            </button>)}
          </div>
          <div className="mt-3" aria-live="polite">
            {view === 'Changes' ? <>
              {data.before.title !== data.after.title && <p className="mb-2">Previously “{data.before.title}”</p>}
              {data.before.markdown === data.after.markdown ? <p>Only the title changed.</p>
                : <RevisionComparison before={data.before.markdown} after={data.after.markdown}/>}
            </> : <>
              <time className="text-xs text-set-dim" dateTime={snapshot.at}>{time(snapshot.at)}</time>
              <p className="mt-2 whitespace-pre-wrap">{snapshot.markdown || 'Empty page'}</p>
            </>}
          </div>
        </>}
    </div>
  </dialog>;
}
