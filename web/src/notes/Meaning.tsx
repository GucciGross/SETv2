import { useEffect, useState } from 'react';
import { api, ApiError } from '../lib/api';
import { useApiResource } from '../lib/useApiResource';
import { Sheet } from '../components/WorkspaceSheet';
import type { Entry } from './model';

type Preferences = { available: boolean; id: string | null; enabled: boolean; stored: boolean };
type Hit = { id: string; revision: string; excerpt: string };
type State = { term: string; busy?: boolean; error?: boolean; hits?: Hit[] };

export default function Meaning({
  root,
  term,
  all,
  exclude,
  render,
}: {
  root: string;
  term: string;
  all: Entry[];
  exclude: Entry[];
  render: (notes: Entry[]) => React.ReactNode;
}) {
  const path = root + '/similarity';
  const { data, update, reload, error } = useApiResource<Preferences>(path);
  const [open, show] = useState(false);
  const [saving, save] = useState(false);
  const [issue, report] = useState('');
  const [state, set] = useState<State>({ term: '' });
  const [attempt, retry] = useState(0);
  const indexId = data?.available && data.enabled && !error ? data.id : null;
  useEffect(() => {
    if (!indexId || term.length < 2) return;
    const controller = new AbortController();
    const signal = controller.signal;
    set({ term, busy: true });
    async function search() {
      try {
        // Work is requested only while an opted-in search is on screen.
        // A batch is idempotent and can resume after navigation or restart.
        for (let i = 0; !signal.aborted; i++) {
          const { more } = await api.post<{ more: boolean }>(path + '/advance', { indexId }, signal);
          if (signal.aborted) return;
          if (i === 0 || !more || i % 5 === 0) {
            const { matches } = await api.post<{ matches: Hit[] }>(path, { indexId, query: term }, signal);
            if (!signal.aborted) set({ term, hits: matches, busy: more });
          }
          if (!more) break;
        }
      } catch (e) {
        if (signal.aborted) return;
        set({ term, error: true });
        if (e instanceof ApiError && [401, 403, 404, 409].includes(e.status)) reload();
      }
    }
    const timer = setTimeout(search, 360);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [path, term, indexId, attempt, reload]);

  async function toggle() {
    if (!data || saving) return;
    save(true);
    report('');
    try {
      const next = await api.put<Preferences>(path, { expected: data.id, enabled: !data.stored });
      set({ term: '' });
      update(() => next);
      show(false);
    } catch {
      report('Couldn’t confirm this change. Check the current setting and try again.');
      reload();
    } finally {
      save(false);
    }
  }
  if (!data || (!data.available && !data.stored)) return null;
  const live = state.term === term && indexId ? state : undefined;
  const exact = new Set(exclude.map((n) => n.id));
  const library = new Map(all.map((n) => [n.id, n]));
  const extra = (live?.hits ?? []).flatMap((hit) => {
    const n = library.get(hit.id);
    return n && n.baseId === hit.revision && !exact.has(hit.id) ? [{ ...n, preview: hit.excerpt }] : [];
  });
  return (
    <section className="mt-3 text-sm" aria-label="Meaning search">
      <div className="flex items-center gap-x-4 gap-y-1 flex-wrap">
        <button
          className="underline underline-offset-4 min-h-11 text-set-dim"
          onClick={() => {
            show(true);
            report('');
          }}
        >
          {data.stored ? 'Meaning search settings' : 'Search by meaning'}
        </button>
        {live?.busy && (
          <span role="status" className="text-set-dim">
            {live.hits ? 'Indexing more notes…' : 'Checking related passages…'}
          </span>
        )}
      </div>
      {live?.error || error || (data.stored && !indexId) ? (
        <p role="status" className="text-set-dim">
          Meaning search is unavailable. Showing text matches.{' '}
          <button
            className="underline min-h-11"
            onClick={() => {
              retry((n) => n + 1);
              reload();
            }}
          >
            Retry
          </button>
        </p>
      ) : extra.length ? (
        <>
          <h2 className="mt-3 font-semibold">Suggested by meaning</h2>
          {render(extra)}
        </>
      ) : live?.hits && !live.busy && !exclude.length ? (
        <p className="text-set-dim">No similar passages found.</p>
      ) : null}
      {open && (
        <Sheet title="Search by meaning" close={() => show(false)} busy={saving}>
          <div className="set-sheet-form">
            <p>
              SET Local compares your search with passages in your private notes on this server. Other members
              and connected agents can’t search this index.
            </p>
            <p className="text-set-dim">
              {data.stored
                ? 'Turning it off deletes the private search index. Your notes and text search stay available.'
                : 'This creates a private index as you search. Turn it off here to delete the index.'}
            </p>
            {issue && <p role="alert">{issue}</p>}
            <footer>
              <button className="set-btn" disabled={saving} onClick={() => show(false)}>
                Cancel
              </button>
              <button className="set-btn-primary" disabled={saving} onClick={toggle}>
                {saving ? 'Saving…' : data.stored ? 'Turn off and delete index' : 'Turn on for my notes'}
              </button>
            </footer>
          </div>
        </Sheet>
      )}
    </section>
  );
}
