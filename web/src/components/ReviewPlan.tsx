import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Repeat2 } from 'lucide-react';
import { ApiError } from '../lib/api';
import type { PracticePrompt } from '../lib/extraPractice';
import { lessonUrl, practiceTime, practiceUrl, reviewPlanUrl } from '../lib/learningPaths';
import { useApiResource } from '../lib/useApiResource';
import ExtraPractice from './ExtraPractice';

interface Entry extends PracticePrompt {
  ready: boolean;
  dueAt: string;
  lastRating: 'again' | 'good' | 'easy' | null;
}
interface Plan {
  path?: { id: string; title: string };
  total: number;
  again: number;
  due: number;
  items: Entry[];
}
interface Props {
  spaceId: string;
  paths: string[];
  startAgain: boolean;
}

const pageSize = 20;

export default function ReviewPlan({ spaceId, paths, startAgain }: Props) {
  const [again, setAgain] = useState(startAgain);
  const [page, setPage] = useState(1);
  const [session, setSession] = useState<Entry[]>();
  const [message, setMessage] = useState('');
  const params = new URLSearchParams(paths.map(id => ['path', id]));
  if (again) params.set('filter', 'again');
  if (page > 1) params.set('page', String(page));
  const { data, loading, error, reload } = useApiResource<Plan>(
    // Reopen with a fresh snapshot before restoring the keyboard focus.
    session ? null : '/spaces/' + spaceId + '/practice/plan' + (params.size ? '?' + params : '')
  );
  const missing = !!paths.length && (!data?.path || paths.length !== 1 || data.path.id !== paths[0].toLowerCase());
  const unavailable = error instanceof ApiError && [400, 403, 404].includes(error.status);
  const count = (again ? data?.again : data?.total) ?? 0;
  const last = Math.max(1, Math.ceil(count / pageSize));
  const dueAt = data?.items.find(item => !item.ready)?.dueAt;
  const selected = useRef<HTMLButtonElement>(null);
  const rehearse = useRef<HTMLButtonElement>(null);
  const focus = useRef<'filter' | 'session'>();

  // The next review can become due while this page is open. Never replace
  // a rehearsal or its private answer, even after a course update.
  useEffect(() => {
    if (!dueAt || session || loading || error || missing) return;
    const wait = Math.min(2_000_000_000, Math.max(30_000, Date.parse(dueAt) - Date.now() + 500));
    const timer = window.setTimeout(reload, wait);
    return () => window.clearTimeout(timer);
  }, [dueAt, session, loading, error, missing, reload]);

  useLayoutEffect(() => {
    if (session || loading || error || !data || missing) return;
    if (page > last) { setPage(last); return; }
    if (focus.current) {
      const target = focus.current === 'session' ? rehearse.current ?? selected.current : selected.current;
      target?.focus();
      focus.current = undefined;
    }
  }, [data, error, last, loading, missing, page, session]);

  function show(filter: boolean, next = 1) {
    if (filter === again && next === page) return;
    focus.current = 'filter';
    setMessage('');
    setPage(next);
    setAgain(filter);
  }

  if (session) return <ExtraPractice spaceId={spaceId} questions={session} onEnd={() => {
    focus.current = 'session';
    setSession(undefined);
    setMessage('Rehearsal finished. Review times are unchanged.');
  }} />;

  const destination = practiceUrl(spaceId, paths.length === 1 ? paths[0] : undefined);
  return <div className="set-view !max-w-[63rem] text-set-text">
    <Link to={paths.length ? reviewPlanUrl(spaceId) : '/app/space/' + spaceId + '/tasks'}
      className="inline-flex min-h-11 items-center gap-2 text-sm text-set-dim hover:text-set-text">
      <ArrowLeft size={15} aria-hidden /> {paths.length ? 'All review plans' : 'My Tasks'}
    </Link>
    <header className="mt-3 flex flex-wrap items-center justify-between gap-x-6 gap-y-3 sm:mt-5">
      <div className="min-w-0">
        <h1 className="set-display text-4xl sm:text-[2.625rem]">Review plan</h1>
        {!missing && !error && data?.path && <p className="mt-1 break-words text-set-dim">{data.path.title}</p>}
      </div>
      {data && !missing && !error && data.due > 0 && <Link to={destination}
        className="set-btn-primary inline-flex min-h-11 items-center gap-2 text-sm tabular-nums">
        Practice now · {data.due} due <ArrowRight size={16} aria-hidden />
      </Link>}
    </header>
    {error || (!loading && missing) ? <p role="alert" className="mt-6 text-sm">
      {unavailable || missing && !error ? 'This review plan is unavailable.' : 'Could not load your review plan.'}
      <button type="button" className="ml-3 min-h-11 underline" onClick={() => { focus.current = 'filter'; reload(); }}>Retry</button>
    </p> : !data || missing ? <p className="mt-6 text-sm text-set-dim" role="status">Loading review plan…</p> : <>
      <div role="group" aria-label="Filter reviews" className="mt-5 flex flex-wrap gap-x-6 border-b border-set-border text-sm">
        {[false, true].map(filter => <button key={String(filter)} ref={filter === again ? selected : undefined}
          className="group relative min-h-11 font-medium text-set-dim hover:text-set-text aria-pressed:text-set-text"
          type="button" aria-pressed={filter === again} onClick={() => show(filter)}>
          {filter ? 'Rated Again' : 'Schedule'} <span className="ml-1 tabular-nums">{filter ? data.again : data.total}</span>
          <span aria-hidden className="absolute inset-x-0 -bottom-px h-0.5 bg-set-accent [clip-path:inset(0_100%_0_0)] group-aria-pressed:[clip-path:inset(0)] motion-safe:group-hover:transition-[clip-path] ease-out" />
        </button>)}
      </div>
      <p className="sr-only" role="status">{message}</p>
      {count === 0 ? <p className="max-w-prose py-7 leading-relaxed text-set-dim">{again
        ? 'No questions were last rated Again. Choose Schedule to see every review.'
        : 'Complete a lesson with a recall question to start your review plan.'}</p> :
        <div aria-busy={loading}>
          <div className="flex flex-wrap items-center justify-between gap-x-7 gap-y-3 py-5 text-sm">
            <p className="min-w-0 flex-1 basis-60 leading-relaxed text-set-dim">
              {again ? 'These are the questions you last rated Again. ' : ''}
              Rehearse {last > 1 ? 'this page' : 'these questions'} without changing your review times.
            </p>
            <button type="button" ref={rehearse} disabled={!data.items.length || loading}
              className="set-btn inline-flex min-h-11 items-center gap-2" onClick={() => setSession(data.items)}>
              <Repeat2 size={16} aria-hidden /> Rehearse {data.items.length} {data.items.length === 1 ? 'question' : 'questions'}
            </button>
          </div>
          <ol aria-label="Scheduled questions" className="divide-y divide-set-border border-y border-set-border">
            {data.items.map(item => <li key={item.pathId + ':' + item.index}
              className="flex flex-wrap items-baseline justify-between gap-x-7 gap-y-1 py-4 sm:py-5">
              <div className="min-w-0 flex-1 basis-80 break-words">
                <p className="max-w-prose whitespace-pre-wrap text-base font-medium leading-relaxed sm:text-lg">{item.question}</p>
                <Link to={lessonUrl(spaceId, item.pathId, item.pageId, item.index)}
                  className="inline-flex min-h-11 max-w-full items-center text-sm text-set-dim underline decoration-set-dim/50 underline-offset-4 hover:text-set-text hover:decoration-current">
                  <span className="min-w-0">{!data.path && <>{item.pathTitle} · </>}Step {item.index + 1} · {item.pageTitle}</span>
                </Link>
              </div>
              <div className="flex flex-wrap items-baseline gap-x-4 text-sm sm:block sm:min-w-36 sm:text-right">
                {item.ready ? <span className="font-semibold text-set-accent">Ready now</span>
                  : <time className="font-medium tabular-nums" dateTime={item.dueAt}>{practiceTime(item.dueAt)}</time>}
                <p className="text-set-dim sm:mt-3">{item.lastRating
                  ? 'Rated ' + item.lastRating[0].toUpperCase() + item.lastRating.slice(1) : 'First review'}</p>
              </div>
            </li>)}
          </ol>
          {last > 1 && <nav aria-label="Review plan pages" className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm">
            <button type="button" aria-label="Previous page" className="inline-flex min-h-11 items-center gap-1 disabled:opacity-50"
              disabled={page <= 1} onClick={() => show(again, page - 1)}><ArrowLeft size={15} aria-hidden /> Previous</button>
            <span className="text-set-dim tabular-nums">{page} of {last}</span>
            <button type="button" aria-label="Next page" className="inline-flex min-h-11 items-center gap-1 disabled:opacity-50"
              disabled={page >= last} onClick={() => show(again, page + 1)}>Next <ArrowRight size={15} aria-hidden /></button>
          </nav>}
        </div>}
    </>}
  </div>;
}
