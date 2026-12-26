import { useLayoutEffect, useRef, useState } from 'react';
import { Bell, BookOpen, Check, FileWarning, RefreshCw, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { ApiError } from '../../lib/api';
import { hasAgentWork } from '../../lib/inbox';
import { checkedList, readingQuery } from '../../lib/readingList';
import { useApp } from '../../stores/app';
import WatchSources from '../connections/WatchSources';
import { useApiResource } from '../../lib/useApiResource';
import GuideMark from '../onboarding/GuideMark';
import type { H5PActivity } from './api';
import type { Review } from './SourceCards';

type ReviewMode = 'review' | 'publish' | 'watch';
type Origin = NonNullable<H5PActivity['cardSource']>;
function reference({ kind, id, sourceId, chunkId }: Origin): Record<string, string> {
  if (kind === 'page' || !sourceId) return { kind, id };
  return chunkId ? { kind, id, sourceId, chunkId } : { kind, id, sourceId };
}
const link = (space: string, origin: Origin) => '/app/space/' + space + '/' + origin.kind + '/' + origin.id +
  (origin.sourceId ? '?source=' + origin.sourceId : '') + (origin.chunkId ? '&chunk=' + origin.chunkId : '');

export function useCardReview(activity: H5PActivity | null) {
  const origin = activity?.canEdit && !activity.archived ? activity.cardSource : undefined;
  const url = activity && origin ? '/spaces/' + activity.spaceId + '/h5p/card-source?' +
    new URLSearchParams(reference(origin)) : null;
  const { data, error, loading, reload } = useApiResource<Review>(url);
  // Hide a previous read immediately if the next one fails, including lost access.
  const latest = origin && !loading && !error ? data : undefined;
  const published = activity?.publishedRevision ? activity.publishedSourceRevision : undefined;
  const saved = latest?.origin.revision;
  const changed = !!saved && (saved !== (published ?? origin?.revision) ||
    (!!activity?.hasUnpublishedChanges && saved !== origin?.revision));
  const [dialog, show] = useState<ReviewMode>();
  const open = (name: ReviewMode) => { show(name); reload(); };
  const needsReview = !!origin && !loading && (!latest || changed);
  const expectedSource = latest && { source: reference(latest.origin), revision: latest.origin.revision };
  return { origin, latest, changed, published, loading, error, reload, needsReview, expectedSource, dialog, open, close: () => show(undefined) };
}

type Props = {
  activity: H5PActivity; review: ReturnType<typeof useCardReview>; busy: boolean; dirty: boolean;
  publish: () => void; remake: () => void;
};

export default function CardSourceReview(props: Props) {
  const { activity, review: r, busy } = props;
  const canWatch = useApp(s => s.currentSpaceId === activity.spaceId && hasAgentWork(s.spaces.find(w => w.id === activity.spaceId)));
  if (!r.origin) return null;
  const Icon = r.loading ? RefreshCw : r.needsReview ? FileWarning : Check;
  const label = r.loading ? 'Checking source…' : !r.latest ? 'Source check failed' : r.changed ? 'Source changed' :
    r.published ? 'Source unchanged since publishing' : 'Source unchanged';
  return <aside className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 border-y border-set-border py-1 text-sm [overflow-wrap:anywhere]" aria-label="Card source">
    <span role="status" className={'inline-flex items-center gap-1.5 font-medium ' + (r.needsReview ? 'text-set-warn' : '')}>
      <Icon size={16} aria-hidden/>{label}
    </span>
    <span className="min-w-0 flex-1 basis-40 text-set-dim">
      {r.origin.releaseId ? 'Approved lesson · ' : r.origin.chunkId ? 'Indexed passage · ' : r.origin.kind === 'notebook' ? 'Original text · ' : ''}
      <Link className="underline underline-offset-4" to={link(activity.spaceId, r.origin)}>{r.origin.title}</Link>
    </span>
    <button type="button" className="inline-flex min-h-11 items-center gap-1.5 font-medium hover:underline"
      aria-haspopup="dialog" disabled={busy} onClick={e => { e.currentTarget.focus(); r.open('review'); }}>
      <BookOpen size={16} aria-hidden/>Review source
    </button>
    {canWatch && <button type="button" className="inline-flex min-h-11 items-center gap-1.5 font-medium hover:underline disabled:opacity-50"
      aria-haspopup="dialog" disabled={busy || props.dirty} title={props.dirty ? 'Save your draft first' : undefined}
      onClick={e => { e.currentTarget.focus(); r.open('watch'); }}>
      <Bell size={16} aria-hidden/>Watch changes
    </button>}
    {r.dialog && (canWatch || r.dialog !== 'watch') && <ReviewDialog {...props} original={r.origin}/>}
  </aside>;
}

function ReviewDialog({ activity, original, review: r, busy, dirty, publish, remake }: Props & { original: Origin }) {
  const ref = useRef<HTMLDialogElement>(null);
  const confirming = r.dialog === 'publish';
  const watching = r.dialog === 'watch';
  const current = r.latest;
  const denied = r.error instanceof ApiError && [403, 404, 422].includes(r.error.status);
  useLayoutEffect(() => {
    const el = ref.current!;
    el.showModal();
    el.querySelector('h2')?.focus({ preventScroll: true });
    return () => el.close();
  }, []);
  return <dialog ref={ref} aria-labelledby="review-cards" onKeyDown={e => e.stopPropagation()} onCancel={r.close}
    onClick={e => { if (e.currentTarget === e.target) r.close(); }}
    className="set-card m-auto max-h-[calc(100dvh-1.5rem)] w-[min(38rem,calc(100%-1.5rem))] max-w-none overflow-y-auto overscroll-contain p-0 text-left text-set-text backdrop:bg-black/60">
    <div className="space-y-4 p-4 text-sm [overflow-wrap:anywhere] sm:p-6">
      <header className="flex items-start gap-3">
        <GuideMark goal={watching ? "agent" : "read"}/>
        <div className="min-w-0 flex-1">
          <h2 id="review-cards" tabIndex={-1} className="set-display text-2xl focus:outline-none">
            {confirming ? 'Review before publishing' : watching ? original.kind === 'page' ? 'Page updates' : 'Notebook updates' : 'Card source'}
          </h2>
          <p className="mt-1 text-set-dim">{activity.title} · Revision {activity.draftRevision}</p>
        </div>
        <button type="button" className="set-btn-ghost grid min-h-11 min-w-11 place-items-center"
          aria-label="Close source review" onClick={r.close}><X size={18} aria-hidden/></button>
      </header>
      {r.loading ? <p role="status">Checking source…</p> : !current ? <div className="space-y-2">
        <p role="alert">{denied ? 'The source is missing, unreadable or no longer accessible.' : 'Couldn’t check the source.'}
          {!watching && ' Check the saved answers before sharing them with learners.'}</p>
        <button type="button" className="set-btn-primary min-h-11" onClick={r.reload}>Retry check</button>
      </div> : watching ? <CardWatch current={current} spaceId={activity.spaceId}/> : <>
        {r.changed && <p role="status" className="flex items-start gap-2 font-medium">
          <FileWarning className="mt-0.5 shrink-0 text-set-warn" size={17} aria-hidden/>
          The source changed. Your cards still use the saved answers.
        </p>}
        <div className="border-l-2 border-set-accent pl-3">
          <Link to={link(activity.spaceId, current.origin)} className="font-medium underline underline-offset-4">
            {current.origin.title}
          </Link>
          <p className="mt-1 text-xs text-set-dim">
            {current.origin.releaseId ? 'Approved lesson' : current.origin.chunkId ? 'Indexed passage' :
              current.origin.kind === 'notebook' ? 'Original text' : 'Latest saved text'}
            {current.origin.locator && ' · ' + current.origin.locator}{current.truncated && ' · First 20,000 characters'}
          </p>
          <blockquote tabIndex={0} className="mt-2 max-h-[min(32dvh,18rem)] overflow-auto whitespace-pre-wrap leading-relaxed">{current.excerpt}</blockquote>
        </div>
      </>}
      {!watching && <details className="text-set-dim">
        <summary className="cursor-pointer py-2">Source revision</summary>
        <p>{original.title} · Original</p>
        <code className="select-all text-xs">{original.revision}</code>
        {r.published && <><p className="mt-2">At publication · Revision {activity.publishedRevision}</p>
          <code className="select-all text-xs">{r.published}</code></>}
        {current && r.changed && <><p className="mt-2">Latest</p><code className="select-all text-xs">{current.origin.revision}</code></>}
      </details>}
      {confirming && <p>Learners will see this draft everywhere the activity appears.</p>}
      <div className="flex flex-wrap gap-2">
        {confirming && !r.loading && <button className={(current ? 'set-btn-primary' : 'set-btn') + ' min-h-11'}
          disabled={busy || dirty} onClick={() => { r.close(); publish(); }}>
          {current ? 'Publish saved cards' : 'Publish without source check'}
        </button>}
        <button className="set-btn min-h-11" onClick={r.close}>Back to activity</button>
        {current && !dirty && !watching && <button className="set-btn min-h-11" disabled={busy}
          onClick={() => { r.close(); remake(); }}>Start separate draft</button>}
      </div>
    </div>
  </dialog>;
}

function CardWatch({ current, spaceId }: { current: Review; spaceId: string }) {
  const { kind, id, title } = current.origin;
  const selected = [{ kind, id, title: kind === 'page' ? title : current.notebook || 'Notebook' }];
  const { data, loading, error, reload } = useApiResource<unknown>(readingQuery(spaceId, selected));
  if (loading && !data) return <p role="status">Checking access…</p>;
  const options = checkedList(selected, data);
  if (!options || error) return <p role="alert">Couldn’t check agent access.{' '}
    <button className="set-btn min-h-11" onClick={reload}>Retry</button>
  </p>;
  return <>
    <WatchSources selected={selected} spaceId={spaceId} loading={loading} reload={reload}
      options={options.mcp === 'enabled' ? options.localSearch : undefined}/>
    {kind === 'notebook' && <p className="text-set-dim">This watch covers the entire notebook.</p>}
  </>;
}
