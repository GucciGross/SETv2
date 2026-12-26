import { useEffect, useRef, useState } from 'react';
import { ArrowRight, Trash2 } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useApiResource } from '../lib/useApiResource';
import { practicePath, practiceSummary, resumedPractice, type PracticeCard } from '../lib/sourceRound';
import { confirmDialog } from './Confirm';
import GuideMark from './onboarding/GuideMark';
import { PracticeSession } from './SourcePractice';
import { toast } from './Toast';

type Session = { revision: number; error?: string; currentBrief?: string; retry?: boolean; cards?: PracticeCard[]; remaining?: number[] };

export default function SavedPractice({ spaceId }: { spaceId: string }) {
  const base = practicePath(spaceId);
  const { data, reload, loading, error } = useApiResource<unknown>(base + '/saved');
  const current = practiceSummary.safeParse(data).data;
  const [session, open] = useState<Session>();
  const [removing, remove] = useState(false);
  const [problem, report] = useState('');
  const pending = useRef<AbortController | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; pending.current?.abort(); };
  }, []);
  useEffect(() => {
    if (session || removing) return;
    window.addEventListener('focus', reload);
    return () => window.removeEventListener('focus', reload);
  }, [session, removing, reload]);

  function finish() {
    pending.current?.abort();
    open(undefined);
    reload();
  }

  async function resume(revision: number) {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    const { signal } = controller;
    report('');
    open({ revision });
    try {
      const response = await api.post(base + '/resume', { revision }, signal);
      if (signal.aborted) return;
      const round = resumedPractice(spaceId, response);
      if (!round) throw Error('Invalid round');
      open({ revision, ...round });
    } catch (e) {
      if (signal.aborted) return;
      const status = e instanceof ApiError ? e.status : 0;
      if (status === 412) open({ revision, error: 'Saved practice changed. Close this window to refresh My Tasks.' });
      else if ([403, 404, 409].includes(status)) open(current?.brief ? { revision,
        error: 'Your tasks, sources or access changed. This round is out of date.',
        currentBrief: '/app/space/' + spaceId + '/tasks?brief=1',
      } : { revision, error: 'A source changed or access ended. Remove this round from My Tasks or start a new one.' });
      else open({ revision, retry: true, error: 'Couldn’t load saved practice.' });
    }
  }

  async function discard(revision: number) {
    if (removing || session) return;
    remove(true);
    report('');
    try {
      const confirmed = await confirmDialog({ title: 'Remove saved practice?', confirmLabel: 'Remove',
        body: 'You’ll lose your place in this round. Your assignments stay the same.', danger: true });
      if (!confirmed || !mounted.current) return;
      const result = practiceSummary.parse(await api.put(base + '/saved', { revision, remove: true }));
      if (result.left || result.revision !== revision + 1) throw Error('Unconfirmed removal');
      if (mounted.current) toast('Saved practice removed.', 'ok');
    } catch (e) {
      if (mounted.current) report(e instanceof ApiError && e.status === 412
        ? 'Saved practice changed. Check the latest round.' : 'Couldn’t confirm removal. Check the round and try again.');
    } finally {
      if (mounted.current) { remove(false); reload(); }
    }
  }

  return <>
    {(error || problem) && <p role="alert" className="mb-3 text-sm">
      {error ? 'Couldn’t check for saved practice.' : problem}
      <button type="button" className="set-btn-ghost ml-1 min-h-11 underline" disabled={loading}
        onClick={() => { report(''); reload(); }}>Refresh</button>
    </p>}
    {current && current.left > 0 && <section aria-label="Saved practice" className="mb-7 border-y border-set-border py-2">
      <div className="flex items-center gap-1">
        <button type="button" disabled={removing} aria-haspopup="dialog" onClick={() => void resume(current.revision)}
          className="group flex min-h-14 min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1 py-1 text-left">
          <GuideMark goal="read"/>
          <span className="flex-1">
            <span className="block font-semibold">Quick practice</span>
            <span className="text-sm text-set-dim">{current.left} {current.left === 1 ? 'card' : 'cards'} left</span>
          </span>
          <span className="inline-flex items-center gap-1 text-sm font-medium text-set-accent group-hover:underline">
            Resume<ArrowRight size={15} aria-hidden/>
          </span>
        </button>
        <button type="button" className="set-btn-ghost grid size-11 shrink-0 place-items-center p-0"
          aria-label="Remove saved practice" title="Remove saved practice" disabled={removing}
          onClick={() => void discard(current.revision)}><Trash2 aria-hidden size={16}/></button>
      </div>
    </section>}
    {session && <PracticeSession currentBrief={session.currentBrief} cards={session.cards} error={session.error} finish={finish}
      target={session.remaining ? { revision: session.revision, remaining: session.remaining } : undefined}
      retry={session.retry ? () => void resume(session.revision) : undefined}
      saved={() => { finish(); toast('Practice saved in My Tasks.', 'ok'); }}/>}
  </>;
}
