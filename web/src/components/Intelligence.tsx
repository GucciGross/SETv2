import { Fragment, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Search, ShieldCheck } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useApp } from '../stores/app';
import { confirmDialog } from './Confirm';

type Status = {
  owner: boolean;
  manageModels?: boolean;
  verifySources?: boolean;
  enabled: boolean;
  model?: string;
  provider?: string;
  reranker?: string;
  state: { indexingPercentage: number; total: number; indexed: number; stale: number; failed: boolean };
  metrics?: { searches: number; latency: number; gaps: number; conflicts: number; reranked: number };
};
type Hit = {
  id: string;
  revision: string;
  kind: string;
  marker: number;
  title: string;
  url?: string;
  excerpt: string;
  locator: string;
  updated_at: string;
  reasons: string[];
  verified: boolean;
  superseded: boolean;
};
type Results = {
  ms: number;
  hits: Hit[];
  degraded: boolean;
  semantic: boolean;
  reranked: boolean;
  evidence: {
    confidence: string;
    confidenceBasis: string;
    confidencePercentage: number;
    distinctRelevantSources: number;
    flags: { type: string; left: number; right: number; reason: string }[];
  };
};
type Request = 'status' | 'search' | 'ask' | 'review' | 'queue';
const pending = {
  status: 'Checking the index…', search: 'Searching…', ask: 'Checking sources…',
  review: 'Saving feedback…', queue: 'Checking for duplicates and stale pages…',
};
const failed = {
  status: 'Couldn’t check the index.', search: 'Search failed. Try again.',
  ask: 'Couldn’t get an answer. Try again or search for a passage.',
  review: 'Couldn’t confirm your feedback. Check the revision and try again.',
  queue: 'Couldn’t load the review queue. Try again.',
};
const labels = {
  extractive: 'From the source', generated: 'Generated answer', insufficient: 'No supporting sources',
  conflicting: 'Conflicting sources',
};

function Passage({ text, page }: { text: string; page: boolean }) {
  // Preserve literal text, including untrusted links and HTML. Only style page headings.
  if (!page) return <>{text}</>;
  return <>{text.split('\n').map((line, i) => {
    const heading = /^#{1,6}\s+(.+)$/.exec(line);
    return <Fragment key={i}>{i > 0 && '\n'}{heading ? <strong>{heading[1]}</strong> : line}</Fragment>;
  })}</>;
}

export default function Intelligence({ spaceId, fromSettings = false }: { spaceId: string; fromSettings?: boolean }) {
  const path = '/spaces/' + spaceId + '/intelligence';
  const space = useApp(s => s.spaces.find(item => item.id === spaceId));
  const canAsk = space?.role === 'owner' || !space?.permissions || space.permissions.includes('aiUse');
  const [query, type] = useState('');
  const [data, show] = useState<Results>();
  const [status, set] = useState<Status>();
  const [loading, lock] = useState<Request>();
  const [message, notify] = useState<{ text: string; error?: boolean; action: Request }>();
  const busy = !!loading;
  const valid = query.trim().length >= 2;
  type ResponseData = {
    answer: string;
    mode: keyof typeof labels;
    indexingPercentage: number;
    confidencePercentage: number;
    confidenceBasis: string;
    degraded: boolean;
    sources: { kind: string; marker: number; title: string; excerpt: string; locator: string; url?: string }[];
  };
  const [answer, displayAnswer] = useState<ResponseData>();
  async function ask() {
    show(undefined);
    displayAnswer(undefined);
    displayAnswer(await api.post(path + '/ask', { query: query.trim() }));
  }
  const [queue, reviewQueue] = useState<{
      findings: { id: string; title: string; reason: string; compare?: string; compare_title?: string }[];
      more: boolean;
    }>(),
    [offset, page] = useState(0);
  async function loadQueue(start: number) {
    reviewQueue(await api.get(path + '/maintenance?offset=' + start));
    page(start);
  }
  const dialog = useRef<HTMLDialogElement>(null);
  async function run(action: Request, task: () => Promise<void>) {
    if (busy) return;
    lock(action);
    notify(undefined);
    try {
      await task();
    } catch (e) {
      if (action === 'status') set(undefined);
      const text = e instanceof ApiError && e.status === 409 ? e.message
        : e instanceof ApiError && [403, 404].includes(e.status) ? 'Access changed. Check your workspace permissions.'
        : failed[action];
      notify({ action, text, error: true });
    } finally {
      lock(undefined);
    }
  }

  async function reload() {
    set(await api.get<Status>(path));
  }

  async function search() {
    show(undefined);
    displayAnswer(undefined);
    show(await api.post(path, { query: query.trim(), limit: 12 }));
  }

  async function review(h: Hit, decision: string) {
    await api.post(path + '/review', { kind: h.kind, id: h.id, revision: h.revision, decision });
    try {
      await search();
      notify({ action: 'review', text: 'Feedback saved for this revision.' });
    } catch {
      notify({ action: 'review', text: 'Feedback saved. Search again to refresh the results.', error: true });
    }
  }
  const feedback = <>
    <div role="status">{loading ? pending[loading] : !message?.error && message?.text}</div>
    {message?.error && <div role="alert" className="text-set-err">
      {message.text}
      {message.action === 'status' && <button type="button" className="set-btn ml-2 min-h-11" onClick={() => run('status', reload)}>
        Retry
      </button>}
    </div>}
  </>;
  const queueMessage = (loading ?? message?.action) === 'queue';
  return (
    <>
      <button
        type="button"
        className="set-btn mr-2 inline-flex min-h-11 items-center gap-2"
        aria-haspopup="dialog"
        onClick={() => {
          if (!busy) {
            set(undefined);
            reviewQueue(undefined);
            show(undefined);
            displayAnswer(undefined);
            void run('status', reload);
          }
          dialog.current?.showModal();
          dialog.current?.querySelector('input')?.focus();
        }}
      >
        <Search size={16} aria-hidden />
        {fromSettings ? 'Try search' : 'SET Intelligence'}
      </button>
      <dialog
        aria-label="SET Intelligence"
        ref={dialog}
        className="set-card m-auto max-h-[88dvh] w-[min(95vw,720px)] overflow-y-auto rounded-2xl border border-set-border bg-set-bg p-4 text-set-text shadow-xl backdrop:bg-black/50 sm:p-5 [overflow-wrap:anywhere]"
      >
        <div className="mb-4 flex items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">SET Intelligence</h2>
          <button className="set-btn min-h-11" onClick={() => dialog.current?.close()}>Close</button>
        </div>
        <form
          className="flex flex-wrap gap-2 sm:flex-nowrap"
          onSubmit={e => {
            e.preventDefault();
            if (valid) void run('search', search);
          }}
        >
          <input
            aria-label="Search workspace knowledge"
            placeholder="Find a policy, lesson or passage…"
            className="set-input min-h-11 min-w-0 basis-full text-base sm:flex-1"
            value={query}
            readOnly={busy && loading !== 'status'}
            onChange={e => {
              type(e.target.value);
              displayAnswer(undefined);
              show(undefined);
              if (message?.action !== 'status') notify(undefined);
            }}
            maxLength={500}
          />
          <button disabled={busy || !valid} className="set-btn-primary min-h-11 max-sm:flex-1">Search</button>
          {canAsk && <button
            type="button"
            disabled={busy || !valid}
            className="set-btn min-h-11 max-sm:flex-1"
            onClick={() => run('ask', ask)}
          >Ask</button>}
        </form>
        {!queueMessage && <div className="mt-3 text-sm">{feedback}</div>}
        {answer && (
          <section className="mt-4 space-y-3 text-sm" aria-label="Answer">
            <h3 className="font-semibold">{labels[answer.mode]}</h3>
            <p className="whitespace-pre-wrap text-base">
              <Passage text={answer.answer} page={answer.mode === 'extractive' && answer.sources[0]?.kind === 'page'} />
            </p>
            {answer.degraded && <p>Model unavailable. Showing available evidence.</p>}
            <details className="text-set-dim">
              <summary className="cursor-pointer py-2">Evidence score · {answer.confidencePercentage}%</summary>
              <p>{answer.confidenceBasis}</p>
              <p>{answer.indexingPercentage}% indexed</p>
            </details>
            {answer.sources.map(h => (
              <details className="border-t border-set-border" key={h.marker}>
                <summary className="cursor-pointer py-3 font-medium">
                  [{h.marker}] {h.title} {h.locator}
                </summary>
                <p className="whitespace-pre-wrap">{h.excerpt}</p>
                {h.url && <Link className="inline-flex min-h-11 items-center underline" to={h.url}>Open source</Link>}
              </details>
            ))}
          </section>
        )}
        {data && (
          <>
            {!!data.hits.length && <details className="mt-3 text-sm text-set-dim">
              <summary className="cursor-pointer py-2">
                <strong className="capitalize">{data.evidence.confidence} evidence</strong> · Score {data.evidence.confidencePercentage}%
              </summary>
              <p>{data.evidence.confidenceBasis}</p>
              <p>{data.evidence.distinctRelevantSources} relevant {data.evidence.distinctRelevantSources === 1 ? 'source' : 'sources'} · {data.ms} ms · {data.semantic ? 'Hybrid' : 'Keyword'}
                {data.reranked ? ' + reranker' : ''}</p>
            </details>}
            {data.degraded && <p>Model unavailable. Showing available search results.</p>}
            {!data.hits.length && (
              <p role="status" className="my-5">No matches. Try fewer keywords.</p>
            )}
            {data.evidence.flags.slice(0, 8).map((f, i) => (
              <div key={i} className="my-2 rounded-lg border border-amber-500/50 p-3 text-sm">
                <b className="capitalize">
                  {f.type} [{f.left}] [{f.right}]
                </b>
                <p>{f.reason}</p>
              </div>
            ))}
            {data.hits.map((h) => (
              <article key={h.kind + h.id} className="my-4 border-t border-set-border pt-4">
                {h.superseded ? <strong className="mb-1 block text-sm text-set-warn">Superseded revision</strong>
                  : h.verified && <span className="mb-1 flex items-center gap-1 text-sm font-medium">
                    <ShieldCheck size={16} aria-hidden />Verified revision
                  </span>}
                <h3 className="font-semibold">
                  [{h.marker}] {h.url ? <Link to={h.url} className="underline">{h.title}</Link> : h.title}
                </h3>
                <small>{[h.kind, h.locator, new Date(h.updated_at).toLocaleDateString()].filter(Boolean).join(' · ')}</small>
                <p className="my-2 max-h-44 overflow-auto whitespace-pre-wrap text-sm">
                  <Passage text={h.excerpt} page={h.kind === 'page'} />
                </p>
                <details className="text-sm">
                  <summary className="cursor-pointer py-2 text-set-dim">
                    {['collection', 'linked'].includes(h.kind) ? 'Match details' : 'Details and feedback'}
                  </summary>
                  <p className="mb-2 text-xs text-set-dim">Revision {h.revision.slice(0, 8)} · {h.reasons.join(' · ')}</p>
                  {!['collection', 'linked'].includes(h.kind) && (
                    <div className="flex flex-wrap gap-2">
                      {['useful', 'irrelevant', ...(status?.owner || status?.verifySources ? ['verified', 'superseded'] : [])].map(
                        decision => (
                          <button
                            key={decision}
                            disabled={busy}
                            className="set-btn min-h-11 text-xs"
                            onClick={async () => {
                              const verify = decision === 'verified';
                              if ((verify || decision === 'superseded') && !await confirmDialog({
                                title: verify ? 'Verify this revision?' : 'Mark this revision superseded?',
                                body: 'This marks revision ' + h.revision.slice(0, 8) + ' of “' + h.title + '” for the workspace.',
                                confirmLabel: verify ? 'Verify' : 'Mark superseded', danger: !verify,
                              })) return;
                              void run('review', () => review(h, decision));
                            }}
                          >
                            {decision === 'verified' ? 'Verify' : decision === 'superseded' ? 'Mark superseded'
                              : decision === 'useful' ? 'Useful' : 'Irrelevant'}
                          </button>
                        ),
                      )}
                    </div>
                  )}
                </details>
              </article>
            ))}
          </>
        )}
        <div className="my-4 border-t border-set-border pt-3">
          <button
            disabled={busy}
            className="set-btn min-h-11"
            aria-expanded={!!queue}
            onClick={() => {
              if (queue) { reviewQueue(undefined); notify(undefined); }
              else void run('queue', () => loadQueue(0));
            }}
          >
            {queue ? 'Hide review queue' : 'Review duplicates and stale pages'}
          </button>
          {queueMessage && <div className="mt-2 text-sm">{feedback}</div>}
          {queue && (
            <div className="mt-2 text-sm">
              {!queue.findings.length && <p>No page issues detected.</p>}
              {queue.findings.map((f) => (
                <div className="my-3" key={f.id}>
                  <strong className="capitalize">{f.reason}</strong> ·{' '}
                  <Link className="underline" to={'/app/space/' + spaceId + '/page/' + f.id}>
                    {f.title || 'Untitled'}
                  </Link>
                  {f.compare && (
                    <>
                      {' '}
                      · Compare with{' '}
                      <Link className="underline" to={'/app/space/' + spaceId + '/page/' + f.compare}>
                        {f.compare_title}
                      </Link>
                    </>
                  )}
                </div>
              ))}
              {offset > 0 && (
                <button className="set-btn min-h-11" disabled={busy} onClick={() => run('queue', () => loadQueue(offset - 50))}>
                  Previous
                </button>
              )}
              {queue.more && (
                <button className="set-btn min-h-11" disabled={busy} onClick={() => run('queue', () => loadQueue(offset + 50))}>
                  Next
                </button>
              )}
            </div>
          )}
        </div>
        {status && (
          <details className="mt-5 border-t border-set-border pt-3 text-sm">
            <summary className="cursor-pointer py-2">Search index · {status.state.total} records</summary>
            <p className="my-3">
              {status.enabled ? status.state.indexingPercentage + '% indexed · ' + status.state.indexed + ' embedded' : 'Indexing off'} ·{' '}
              {status.state.stale} over one year old{' '}
              {status.state.failed && '· Indexing failed, retry scheduled'}
            </p>
            {status.metrics && (
              <p>
                Shared results, last 30 days · {status.metrics.searches || 0} searches ·{' '}
                {status.metrics.gaps || 0} empty · {status.metrics.conflicts || 0} conflicts ·{' '}
                {status.metrics.latency || 0} ms average · {status.metrics.reranked || 0} reranked
              </p>
            )}
            {!fromSettings && (status.owner || status.manageModels) && (
              <Link className="set-btn min-h-11" to={'/app/space/' + spaceId + '/settings?tab=intelligence'}>
                Manage models
              </Link>
            )}
            <button className="set-btn min-h-11" disabled={busy} onClick={() => run('status', reload)}>
              Refresh status
            </button>
          </details>
        )}
      </dialog>
    </>
  );
}
