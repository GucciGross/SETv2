import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Search, ShieldCheck } from 'lucide-react';
import { api } from '../lib/api';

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
    confidencePercentage: number;
    distinctRelevantSources: number;
    flags: { type: string; left: number; right: number; reason: string }[];
  };
};
export default function Intelligence({ spaceId }: { spaceId: string }) {
  const path = '/spaces/' + spaceId + '/intelligence';
  const [query, type] = useState(''),
    [data, show] = useState<Results>(),
    [status, set] = useState<Status>(),
    [busy, lock] = useState(false),
    [message, notify] = useState('');
  type ResponseData = {
    answer: string;
    mode: string;
    indexingPercentage: number;
    confidencePercentage: number;
    confidenceBasis: string;
    degraded: boolean;
    sources: { marker: number; title: string; excerpt: string; locator: string; url?: string }[];
  };
  const [answer, displayAnswer] = useState<ResponseData>();
  async function ask() {
    show(undefined);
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
  async function run(task: () => Promise<void>) {
    lock(true);
    notify('');
    try {
      await task();
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Unable to reach SET Intelligence.');
    } finally {
      lock(false);
    }
  }
  async function reload() {
    const s = await api.get<Status>(path);
    set(s);
  }
  async function search() {
    displayAnswer(undefined);
    show(await api.post(path, { query: query.trim(), limit: 12 }));
  }
  async function review(h: Hit, decision: string) {
    await api.post(path + '/review', { kind: h.kind, id: h.id, revision: h.revision, decision });
    await search();
    notify('Saved for this revision.');
  }
  return (
    <>
      <button
        className="set-btn mr-2 inline-flex min-h-11 items-center gap-2"
        onClick={() => {
          dialog.current?.showModal();
          void run(reload);
        }}
      >
        <Search size={16} />
        SET Intelligence
      </button>
      <dialog
        aria-label="SET Intelligence"
        ref={dialog}
        className="set-card m-auto max-h-[88dvh] w-[min(95vw,720px)] overflow-y-auto rounded-2xl border border-set-border bg-set-bg p-5 text-set-text shadow-xl backdrop:bg-black/50"
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold">SET Intelligence</h2>
          <button className="set-btn" onClick={() => dialog.current?.close()}>
            Close
          </button>
        </div>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void run(search);
          }}
        >
          <input
            autoFocus
            aria-label="Search workspace knowledge"
            placeholder="Find a policy, lesson or passage…"
            className="min-w-0 flex-1 rounded-lg border border-set-border bg-transparent px-3 py-2"
            value={query}
            disabled={busy}
            onChange={(e) => {
              type(e.target.value);
              displayAnswer(undefined);
              show(undefined);
            }}
            maxLength={500}
          />
          <button disabled={busy || query.trim().length < 2} className="set-btn-primary">
            Search
          </button>
          <button
            type="button"
            disabled={busy || query.trim().length < 2}
            className="set-btn"
            onClick={() => run(ask)}
          >
            Ask
          </button>
        </form>
        {answer && (
          <section className="mt-4 space-y-3 text-sm">
            <p className="whitespace-pre-wrap break-words text-base">{answer.answer}</p>
            <p className="text-set-dim">
              {answer.mode} · {answer.confidencePercentage}% evidence score · {answer.indexingPercentage}%
              indexed
            </p>
            <small>{answer.confidenceBasis}</small>
            {answer.degraded && <p>Model unavailable. Showing available evidence.</p>}
            {answer.sources.map((h) => (
              <details className="border-t border-set-border pt-2" key={h.marker}>
                <summary className="cursor-pointer">
                  [{h.marker}] {h.title} {h.locator}
                </summary>
                <p className="my-2 break-words">{h.excerpt}</p>
                {h.url && (
                  <Link className="underline" to={h.url}>
                    Open source
                  </Link>
                )}
              </details>
            ))}
          </section>
        )}
        <div role="status" className="my-3 text-sm">
          {busy ? 'Working…' : message}
        </div>
        {data && (
          <>
            <p className="text-sm">
              <strong className="capitalize">{data.evidence.confidence} evidence</strong> ·{' '}
              {data.evidence.confidencePercentage}% evidence score · {data.evidence.distinctRelevantSources}{' '}
              relevant sources · {data.ms} ms · {data.semantic ? 'Hybrid' : 'Keyword'}
              {data.reranked ? ' + reranker' : ''}
            </p>
            {data.degraded && <p>Model unavailable. Showing available search results.</p>}
            {!data.hits.length && (
              <p className="my-5">No matching evidence. Try fewer keywords or add a source.</p>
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
                <div className="flex items-center gap-2 font-semibold">
                  {h.verified && <ShieldCheck size={16} />} [{h.marker}]{' '}
                  {h.url ? (
                    <Link to={h.url} className="underline">
                      {h.title}
                    </Link>
                  ) : (
                    h.title
                  )}
                </div>
                <small>
                  {h.kind} · {h.locator} · {new Date(h.updated_at).toLocaleDateString()} ·{' '}
                  {h.revision.slice(0, 8)}
                </small>
                <p className="my-2 max-h-44 overflow-auto whitespace-pre-wrap break-words text-sm">
                  {h.excerpt}
                </p>
                <p className="mb-2 text-xs text-set-dim">{h.reasons.join(' · ')}</p>
                {!['collection', 'linked'].includes(h.kind) && (
                  <div className="flex flex-wrap gap-2">
                    {['useful', 'irrelevant', ...(status?.owner || status?.verifySources ? ['verified', 'superseded'] : [])].map(
                      (v) => (
                        <button
                          key={v}
                          disabled={busy}
                          className="set-btn text-xs capitalize"
                          onClick={() => {
                            if (
                              (v === 'verified' || v === 'superseded') &&
                              !window.confirm('Mark this exact revision as ' + v + ' for the workspace?')
                            )
                              return;
                            void run(() => review(h, v));
                          }}
                        >
                          {v}
                        </button>
                      ),
                    )}
                  </div>
                )}
              </article>
            ))}
          </>
        )}
        <div className="my-4 border-t border-set-border pt-3">
          <button
            disabled={busy}
            className="set-btn"
            onClick={() => (queue ? reviewQueue(undefined) : run(() => loadQueue(0)))}
          >
            {queue ? 'Hide review queue' : 'Review duplicates and stale pages'}
          </button>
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
                <button className="set-btn" disabled={busy} onClick={() => run(() => loadQueue(offset - 50))}>
                  Previous
                </button>
              )}
              {queue.more && (
                <button className="set-btn" disabled={busy} onClick={() => run(() => loadQueue(offset + 50))}>
                  Next
                </button>
              )}
            </div>
          )}
        </div>
        {status && (
          <details className="mt-5 border-t border-set-border pt-3 text-sm">
            <summary className="cursor-pointer">Index and evaluation · {status.state.total} records</summary>
            <p className="my-3">
              {status.state.indexingPercentage}% indexed · {status.state.indexed} embedded ·{' '}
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
            {(status.owner || status.manageModels) && (
              <Link className="set-btn" to={'/app/space/' + spaceId + '/settings?tab=intelligence'}>
                Manage models
              </Link>
            )}
            <button className="set-btn" disabled={busy} onClick={() => run(reload)}>
              Refresh status
            </button>
          </details>
        )}
      </dialog>
    </>
  );
}
