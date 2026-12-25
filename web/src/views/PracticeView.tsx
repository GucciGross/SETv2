import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, ArrowRight, CalendarPlus, Check, Repeat2 } from 'lucide-react';
import { ApiError } from '../lib/api';
import { lessonUrl, nextLesson, pathUrl, practiceTime, practiceUrl, reviewPlanUrl, type LearningPath, type PracticeSummary } from '../lib/learningPaths';
import { challengeUrl, ratings, type PlanHint, type Rating, type ScheduledCard } from '../lib/DailyRound';
import { practiceCalendar } from '../lib/practiceCalendar';
import { ScheduledQuestion } from '../components/PracticeQuestion';
import DailyChallenge from '../components/DailyChallenge';
import LearningMilestone from '../components/LearningMilestone';
import ReviewPlan from '../components/ReviewPlan';
import ExtraPractice from '../components/ExtraPractice';
import { extraQuestions, type PracticePrompt } from '../lib/extraPractice';
import { useApiResource } from '../lib/useApiResource';
import { useApp } from '../stores/app';

interface Review extends Pick<PracticePrompt, 'index' | 'pathId' | 'pathTitle' | 'pageTitle'> {
  rating: Rating;
  dueAt: string;
}
interface Queue extends PracticeSummary {
  cards: ScheduledCard[];
  path?: { id: string; title: string };
  otherDue?: number;
}

export default function PracticeView() {
  const { spaceId } = useParams();
  const userId = useApp(s => s.user?.id);
  const [search] = useSearchParams();
  const paths = search.getAll('path');
  const scope = paths.length ? '?' + new URLSearchParams(paths.map(id => ['path', id])) : '';
  if (!spaceId || !userId) return null;
  const challenge = search.get('view') === 'challenge';
  const key = spaceId + userId + scope + (challenge ? ':challenge' : '');
  return search.get('view') === 'plan'
    ? <ReviewPlan key={key} spaceId={spaceId} paths={paths} startAgain={search.get('filter') === 'again'} />
    : <Practice key={key} spaceId={spaceId} scope={scope} challenge={challenge} />;
}

function Practice({ spaceId, scope, challenge }: { spaceId: string; scope: string; challenge: boolean }) {
  const { data, loading, error, reload, update } = useApiResource<Queue>('/spaces/' + spaceId + '/practice' + scope);
  const plan = useApiResource<{ items: PlanHint[] }>(challenge ? '/spaces/' + spaceId + '/practice/plan' + scope : null);
  const [extra, setExtra] = useState<PracticePrompt[]>();
  // A question can return while this tab is open. Count its latest rating
  // once, even when two steps share a source page.
  const [results, setResults] = useState<Review[]>([]);
  const reviewed = results.length;
  const again = results.some(review => review.rating === 'again');
  const last = results.at(-1);
  const [motion, setMotion] = useState(false);
  const [message, setMessage] = useState('');
  const card = data?.cards[0];
  const dueAt = data?.nextDueAt;
  const unavailable = error instanceof ApiError && [400, 403, 404].includes(error.status);
  const missingPath = scope && data && (!data.path || data.path.id !== new URLSearchParams(scope).get('path')?.toLowerCase()
    || data.cards.some(item => item.pathId !== data.path?.id));

  // A learner may leave this tab open for a ten-minute retry. Never replace
  // an active answer or turn a clock difference into a tight polling loop.
  useEffect(() => {
    if (extra || card || !dueAt || loading || error) return;
    const wait = Math.max(30_000, Date.parse(dueAt) - Date.now() + 500);
    const timer = window.setTimeout(reload, Math.min(wait, 2_000_000_000));
    return () => window.clearTimeout(timer);
  }, [extra, card, dueAt, loading, error, reload]);

  function advance(next?: string, rating?: Rating, pointer = false) {
    if (!next || !rating || !card) {
      setMessage('This question changed or was already reviewed. Your practice list has been refreshed.');
      reload();
      return;
    }
    const { pathId, index, pathTitle, pageTitle } = card;
    setResults(current => [
      ...current.filter(review => review.pathId !== pathId || review.index !== index),
      { pathId, index, pathTitle, pageTitle, rating, dueAt: next },
    ]);
    setMotion(pointer);
    setMessage('');
    if (data && data.cards.length > 1) {
      update(current => ({ ...current, due: current.due - 1, cards: current.cards.slice(1) }));
    } else reload();
  }

  if (extra) return <ExtraPractice spaceId={spaceId} questions={extra} onEnd={() => {
    setExtra(undefined);
    setMessage('Extra practice ended. Review times are unchanged.');
    reload();
  }} />;

  if (challenge && data && card && !error && !loading && !missingPath && !plan.loading) {
    return <DailyChallenge spaceId={spaceId} pathId={data.path?.id} cards={data.cards}
      hints={plan.data?.items} onStale={() => { advance(); plan.reload(); }} message={message} />;
  }

  return <div className="set-view !max-w-[53rem] text-set-text">
    <Link className="inline-flex min-h-11 items-center gap-1.5 text-sm text-set-dim hover:text-set-text"
      to={scope ? practiceUrl(spaceId) : '/app/space/' + spaceId + '/tasks'}>
      <ArrowLeft size={15} aria-hidden />
      {scope ? 'All practice' : 'My Tasks'}
      {!!scope && !!data?.otherDue && !error && !loading && <span>· {data.otherDue} due elsewhere</span>}
    </Link>
    <header className="mt-3 flex flex-wrap items-baseline justify-between gap-2 border-b border-set-border pb-4 sm:mt-5 sm:pb-5">
      <h1 className="set-display text-4xl sm:text-[2.625rem]">{challenge ? 'Daily challenge' : 'Practice'}</h1>
      {!challenge && card && !error && !loading && !missingPath && <Link to={challengeUrl(spaceId, data?.path?.id)}
        className="ml-auto inline-flex min-h-11 items-center gap-1.5 text-sm font-medium underline decoration-set-dim/50 underline-offset-4 hover:decoration-current">
        Daily challenge <ArrowRight size={15} aria-hidden />
      </Link>}
      {!!data && !error && !loading && !missingPath && <span className="set-kicker tabular-nums">
        {reviewed > 0 && <>{reviewed} reviewed · </>}{data.due} due
      </span>}
    </header>
    <div role="status" aria-atomic="true" className="text-sm text-set-dim" data-lesson-motion={motion}>
      {!loading && !error && !missingPath && (message ? <p className="mt-4">{message}</p>
        : last && Date.parse(last.dueAt) > Date.now() && <p className="mt-4 flex items-start gap-2 break-words">
          <Check key={reviewed} aria-hidden className="set-lesson-check mt-0.5 shrink-0 text-set-ok" size={16} />
          <span className="min-w-0">
            <strong className="font-semibold text-set-text">Review saved</strong>
            {' · '}{last.pageTitle} (step {last.index + 1})
            {card && <> returns <time dateTime={last.dueAt}>{practiceTime(last.dueAt)}</time></>}
          </span>
        </p>)}
    </div>
    {loading || (challenge && card && plan.loading && !error && !missingPath) ? <p className="py-6 text-sm text-set-dim" role="status">Loading practice…</p>
      : error || missingPath ? <p className="mt-5 text-sm" role="alert">
        {scope && (unavailable || missingPath) ? 'Practice is unavailable for this path.'
          : unavailable ? 'Practice is unavailable in this workspace.' : 'Could not load practice.'}
        <button className="ml-2 min-h-11 underline" onClick={reload}>Retry</button>
      </p>
      : card ? <ScheduledQuestion key={card.version} card={card} spaceId={spaceId} advance={advance} />
      : data && <section className="pt-6 sm:pt-8" aria-labelledby="practice-finished">
        {data.path && <p className="set-kicker mb-2 break-words">{data.path.title}</p>}
        <h2 id="practice-finished" className="text-2xl font-semibold focus:outline-none" tabIndex={-1} autoFocus>
          {reviewed ? (data.path ? 'You’re caught up on this path' : 'You’re caught up') : 'No questions due'}
        </h2>
        {reviewed > 0 && <div className="my-5 text-sm">
          {!message && <LearningMilestone kind="review" spaceId={spaceId}
            message={reviewed === 1 ? 'You finished your review!' : `You reviewed ${reviewed} questions!`}/>}
          <p className="set-kicker">Latest ratings this session</p>
          <dl className="mt-2 grid grid-cols-3 divide-x divide-set-border border-y border-set-border py-4">
            {ratings.map(rating => <div key={rating} className="px-3 first:pl-0 sm:px-6">
              <dt className="capitalize text-set-dim">{rating}</dt>
              <dd className="mt-1 text-2xl font-semibold leading-tight tabular-nums">{results.filter(review => review.rating === rating).length}</dd>
            </div>)}
          </dl>
          {reviewed > 1 && <details className="border-b border-set-border">
            <summary className="cursor-pointer py-3 font-medium">Review times for this session</summary>
            <ul className="divide-y divide-set-border">
              {results.map(review => <li key={review.pathId + ':' + review.index}
                className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3">
                <span className="min-w-0 break-words">{!scope && review.pathTitle + ' · '}Step {review.index + 1} · {review.pageTitle}</span>
                <time className="text-set-dim tabular-nums" dateTime={review.dueAt}>{practiceTime(review.dueAt)}</time>
              </li>)}
            </ul>
          </details>}
        </div>}
        <p className="mt-2 text-set-dim">
          {dueAt ? <>Your next review is <time className="font-semibold text-set-text" dateTime={dueAt}>{practiceTime(dueAt)}</time>.</>
            : 'Complete a lesson with a recall question to start practicing.'}
        </p>
        {dueAt && Date.parse(dueAt) > Date.now() &&
          <button type="button" className="mr-5 mt-2 inline-flex min-h-11 items-center gap-2 text-left text-sm font-medium underline-offset-4 hover:underline"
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
        {data.upcoming > 0 && <Link to={reviewPlanUrl(spaceId, data.path?.id, again)}
          className="mt-2 inline-flex min-h-11 items-center gap-2 text-sm font-medium hover:underline underline-offset-4">
          <Repeat2 size={16} aria-hidden /> {again ? 'Revisit questions rated Again' : 'Review plan'}
        </Link>}
        <ContinueLearning spaceId={spaceId} pathId={data.path?.id ?? last?.pathId}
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
  return <div className="mt-5 border-t border-set-border pt-5">
    <Link className="set-btn-primary inline-flex min-h-11 max-w-full items-center gap-2"
      to={destination}><span className="min-w-0 break-words">{label}</span><ArrowRight size={15} className="shrink-0" aria-hidden /></Link>
    {onExtra && questions.length > 0 && <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2">
      <button className="set-btn inline-flex min-h-11 items-center gap-2 text-sm" type="button" onClick={() => onExtra(questions)}>
        <Repeat2 size={16} aria-hidden /> Extra practice
      </button>
      <p className="min-w-0 flex-1 basis-52 text-sm text-set-dim">Revisit completed lessons without changing your review times.</p>
    </div>}
  </div>;
}
