import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, CalendarPlus, Repeat2 } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { lessonUrl, nextLesson, pathUrl, practiceTime, practiceUrl, type LearningPath, type PracticeSummary } from '../lib/learningPaths';
import { practiceCalendar } from '../lib/practiceCalendar';
import PracticeQuestion from '../components/PracticeQuestion';
import ExtraPractice from '../components/ExtraPractice';
import { extraQuestions, type PracticePrompt } from '../lib/extraPractice';
import { useApiResource } from '../lib/useApiResource';
import { useApp } from '../stores/app';

const ratings = ['again', 'good', 'easy'] as const;
type Rating = typeof ratings[number];
interface Card extends PracticePrompt {
  version: string;
  intervals: Record<Rating, number>;
}
interface Queue extends PracticeSummary {
  cards: Card[];
  path?: { id: string; title: string };
  otherDue?: number;
}

function interval(minutes: number) {
  if (minutes < 1440) return minutes + ' min';
  return minutes === 1440 ? '1 day' : minutes / 1440 + ' days';
}

export default function PracticeView() {
  const { spaceId } = useParams();
  const userId = useApp(s => s.user?.id);
  const [search] = useSearchParams();
  const paths = search.getAll('path');
  const scope = paths.length ? '?' + new URLSearchParams(paths.map(id => ['path', id])) : '';
  return spaceId && userId ? <Practice key={spaceId + userId + scope} spaceId={spaceId} scope={scope} /> : null;
}

function Practice({ spaceId, scope }: { spaceId: string; scope: string }) {
  const { data, loading, error, reload, update } = useApiResource<Queue>('/spaces/' + spaceId + '/practice' + scope);
  const [extra, setExtra] = useState<PracticePrompt[]>();
  const [reviewed, setReviewed] = useState(0);
  const [lastPath, setLastPath] = useState<string>();
  const [message, setMessage] = useState('');
  const card = data?.cards[0];
  const dueAt = data?.nextDueAt;
  const unavailable = error instanceof ApiError && [400, 403, 404].includes(error.status);
  const missingPath = scope && data && !data.path;

  // A learner may leave this tab open for a ten-minute retry. Never replace
  // an active answer or turn a clock difference into a tight polling loop.
  useEffect(() => {
    if (extra || card || !dueAt || loading || error) return;
    const wait = Math.max(30_000, Date.parse(dueAt) - Date.now() + 500);
    const timer = window.setTimeout(reload, Math.min(wait, 2_000_000_000));
    return () => window.clearTimeout(timer);
  }, [extra, card, dueAt, loading, error, reload]);

  function advance(next?: string) {
    if (!next) {
      setMessage('This question changed or was already reviewed. Your practice list has been refreshed.');
      reload();
      return;
    }
    setReviewed(n => n + 1);
    setLastPath(card?.pathId);
    setMessage('Review saved. This question returns ' + practiceTime(next) + '.');
    if (data && data.cards.length > 1) {
      update(current => ({ ...current, due: current.due - 1, cards: current.cards.slice(1) }));
    } else reload();
  }

  if (extra) return <ExtraPractice spaceId={spaceId} questions={extra} onEnd={() => {
    setExtra(undefined);
    setMessage('Extra practice ended. Review times are unchanged.');
    reload();
  }} />;

  return <div className="mx-auto w-full max-w-2xl p-4 sm:p-8 text-set-text">
    <Link className="inline-flex min-h-11 items-center gap-1.5 text-sm text-set-dim hover:text-set-text"
      to={scope ? practiceUrl(spaceId) : '/app/space/' + spaceId + '/tasks'}>
      <ArrowLeft size={15} aria-hidden />
      {scope ? 'All practice' : 'My Tasks'}
      {!!scope && !!data?.otherDue && !error && !loading && <span>· {data.otherDue} due elsewhere</span>}
    </Link>
    <header className="mt-4 flex flex-wrap items-baseline justify-between gap-2 border-b border-set-border pb-4">
      <h1 className="text-2xl font-bold">Practice</h1>
      {!!data && !error && !loading && !missingPath && <span className="text-sm tabular-nums text-set-dim">
        {reviewed > 0 && <>{reviewed} reviewed · </>}{data.due} due
      </span>}
    </header>
    <p role="status" className="sr-only">{message}</p>
    {loading ? <p className="py-6 text-sm text-set-dim" role="status">Loading practice…</p>
      : error || missingPath ? <p className="mt-5 text-sm" role="alert">
        {scope && (unavailable || missingPath) ? 'Practice is unavailable for this path.'
          : unavailable ? 'Practice is unavailable in this workspace.' : 'Could not load practice.'}
        <button className="ml-2 min-h-11 underline" onClick={reload}>Retry</button>
      </p>
      : card ? <Question key={card.version} card={card} spaceId={spaceId} advance={advance} />
      : data && <section className="py-8" aria-labelledby="practice-finished">
        {data.path && <p className="mb-2 break-words text-sm text-set-dim">{data.path.title}</p>}
        <h2 id="practice-finished" className="text-xl font-semibold" tabIndex={-1} autoFocus>
          {reviewed ? (data.path ? 'You’re caught up on this path' : 'You’re caught up') : 'No questions due'}
        </h2>
        <p className="mt-2 text-set-dim">
          {dueAt ? <>Your next review is <time dateTime={dueAt}>{practiceTime(dueAt)}</time>.</>
            : 'Complete a lesson with a recall question to start practicing.'}
        </p>
        {dueAt && Date.parse(dueAt) > Date.now() &&
          <button type="button" className="mt-1 flex min-h-11 items-center gap-2 text-left text-sm font-medium hover:underline underline-offset-4"
            onClick={() => {
              const file = practiceCalendar(spaceId, dueAt, window.location.origin, new Date(), data.path?.id);
              if (!file) { reload(); return; }
              const link = document.createElement('a');
              link.href = URL.createObjectURL(new Blob([file], { type: 'text/calendar;charset=utf-8' }));
              link.download = 'set-practice.ics';
              link.click();
              window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
            }}>
            <CalendarPlus size={16} className="shrink-0" aria-hidden /> Download one-time calendar reminder
          </button>}
        <ContinueLearning spaceId={spaceId} pathId={data.path?.id ?? lastPath}
          onExtra={data.path && data.upcoming ? setExtra : undefined} />
      </section>}
  </div>;
}

// Refresh progress after the session, including completions in another tab.
function ContinueLearning({ spaceId, pathId, onExtra }: {
  spaceId: string;
  pathId?: string;
  onExtra?: (cards: PracticePrompt[]) => void;
}) {
  const pages = useApp(s => s.pages);
  const { data } = useApiResource<{
    path: LearningPath; progress: { item_index: number; done: boolean }[];
  }>(pathId ? '/paths/' + pathId : null);
  let questions: PracticePrompt[] = [];
  let destination = pathUrl(spaceId, pathId);
  let label = pathId ? 'Back to path' : 'Learning Paths';
  if (data?.path?.space_id === spaceId && data.path.id === pathId) {
    const titles = new Map(pages.map(p => [p.id, p.title || 'Untitled']));
    const done = new Set(data.progress.filter(p => p.done).map(p => p.item_index));
    if (onExtra) questions = extraQuestions(data.path, done, titles);
    const index = nextLesson(data.path.items, done, titles);
    if (index >= 0) {
      const pageId = data.path.items[index].pageId;
      label = 'Continue to ' + titles.get(pageId);
      destination = lessonUrl(spaceId, pathId, pageId, index);
    }
  }
  return <div className="mt-4">
    <Link className="inline-flex min-h-11 max-w-full items-center gap-2 text-sm font-medium hover:underline"
      to={destination}><span className="min-w-0 break-words">{label}</span><ArrowRight size={15} className="shrink-0" aria-hidden /></Link>
    {onExtra && questions.length > 0 && <div className="mt-4 border-t border-set-border pt-4">
      <button className="set-btn inline-flex min-h-11 items-center gap-2 text-sm" type="button" onClick={() => onExtra(questions)}>
        <Repeat2 size={16} aria-hidden /> Extra practice
      </button>
      <p className="mt-2 text-sm text-set-dim">Revisit completed lessons without changing your review times.</p>
    </div>}
  </div>;
}

function Question({ card, spaceId, advance }: { card: Card; spaceId: string; advance: (next?: string) => void }) {
  const [pending, setPending] = useState<Rating>();
  const [failed, setFailed] = useState<Rating>();
  const saving = useRef(false);
  const retry = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => { if (failed) retry.current?.focus(); }, [failed]);

  async function rate(rating: Rating) {
    if (saving.current) return;
    saving.current = true;
    setPending(rating);
    try {
      const { index, pageId, version } = card;
      const { dueAt } = await api.post<{ dueAt: string }>('/paths/' + card.pathId + '/practice',
        { index, pageId, version, rating });
      advance(dueAt);
    } catch (error) {
      if (error instanceof ApiError && [403, 404, 409].includes(error.status)) {
        advance();
        return;
      }
      saving.current = false;
      setPending(undefined);
      setFailed(rating);
    }
  }

  return <PracticeQuestion card={card} spaceId={spaceId}>
    <fieldset className="mt-6 min-w-0" disabled={!!pending || !!failed}>
      <legend className="font-medium">How well did you remember?</legend>
      <p className="mt-1 text-sm text-set-dim">Choose when to practice this question again.</p>
      <div className="mt-3 grid grid-cols-3 gap-2">
        {ratings.map(rating => <button key={rating} type="button" aria-busy={pending === rating}
          className="group rounded-lg border border-set-border bg-set-panel p-2 sm:p-3 text-sm enabled:hover:border-set-accent motion-safe:transition-colors disabled:opacity-60 aria-busy:border-set-accent"
          onClick={() => void rate(rating)}>
          <span className="font-medium capitalize">{rating}</span>
          <span className="mt-0.5 block text-xs text-set-dim tabular-nums">{interval(card.intervals[rating])}</span>
        </button>)}
      </div>
    </fieldset>
    {pending && <p className="mt-3 text-sm" role="status">Saving review…</p>}
    {failed && !pending && <div className="mt-3 text-sm" role="alert">
      Could not confirm your review.
      <button ref={retry} className="ml-2 min-h-11 underline" onClick={() => void rate(failed)}>Retry review</button>
    </div>}
  </PracticeQuestion>;
}
