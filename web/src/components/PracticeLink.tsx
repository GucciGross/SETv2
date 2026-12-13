import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Repeat2, Target } from 'lucide-react';
import { challengeUrl, roundLimit } from '../lib/DailyRound';
import { practiceTime, practiceUrl, reviewPlanUrl, type PracticeSummary } from '../lib/learningPaths';

export default function PracticeLink({ spaceId, practice }: { spaceId: string; practice: PracticeSummary }) {
  const { due, nextDueAt } = practice;
  const [elapsed, setElapsed] = useState('');
  useEffect(() => {
    if (!nextDueAt) return;
    const at = Date.parse(nextDueAt);
    function check() {
      if (Date.now() >= at) setElapsed(nextDueAt!);
      else timer = window.setTimeout(check, Math.min(at - Date.now(), 2_000_000_000));
    }
    let timer: number;
    check();
    return () => window.clearTimeout(timer);
  }, [nextDueAt]);

  const now = !!due || elapsed === nextDueAt;
  const count = Math.min(roundLimit, due);
  return <div className={`my-4 flex min-w-0 flex-wrap items-center gap-x-4 px-3 py-2 text-sm sm:px-5 sm:py-3 ${now
    ? 'rounded-xl border border-set-accent/30 bg-set-accent/[.06]'
    : 'border-y border-set-border'}`}>
    <Link to={practiceUrl(spaceId)}
      className="group flex min-h-11 min-w-0 flex-1 basis-36 items-center gap-2 py-1.5 sm:gap-4">
      <Repeat2 size={21} aria-hidden className="shrink-0 text-set-accent" />
      <span className="flex min-w-0 flex-wrap items-baseline gap-x-3">
        <span className="text-base font-semibold group-hover:underline underline-offset-4">
          {now ? 'Practice now' : 'Next practice'}
          <ArrowRight size={16} className="ml-1.5 inline-block align-middle motion-safe:transition-transform motion-safe:group-hover:translate-x-0.5" aria-hidden />
        </span>
        <span className="text-set-dim">
          {elapsed === nextDueAt ? 'Questions are ready' : due ? due + (due === 1 ? ' question ready' : ' questions ready')
            : nextDueAt && <time dateTime={nextDueAt}>{practiceTime(nextDueAt)}</time>}
        </span>
      </span>
    </Link>
    {now && <Link to={challengeUrl(spaceId)}
      className="group inline-flex min-h-11 items-center gap-1.5 font-medium">
      <Target size={15} aria-hidden className="text-set-accent" />
      <span className="underline-offset-4 group-hover:underline">Daily challenge</span>
      <span className="text-set-dim">· {elapsed === nextDueAt ? 'up to ' + roundLimit : count === 1 ? '1 question' : count + ' questions'}</span>
    </Link>}
    <Link to={reviewPlanUrl(spaceId)}
      className="inline-flex min-h-11 items-center font-medium underline underline-offset-4 decoration-set-dim/50 hover:decoration-current">
      Review plan
    </Link>
  </div>;
}
