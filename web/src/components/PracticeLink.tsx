import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Repeat2 } from 'lucide-react';
import { practiceTime, type PracticeSummary } from '../lib/learningPaths';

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
  return <Link to={`/app/space/${spaceId}/practice`}
    className="group my-4 flex min-h-11 items-center gap-3 border-y border-set-border py-3 text-sm">
    <Repeat2 size={18} aria-hidden className="shrink-0 text-set-accent" />
    <span className="flex-1">
      <span className="block font-medium group-hover:underline underline-offset-4">
        {now ? 'Practice now' : 'Next practice'}
      </span>
      <span className="text-set-dim">
        {elapsed === nextDueAt ? 'Questions are ready' : due ? due + (due === 1 ? ' question ready' : ' questions ready')
          : nextDueAt && <time dateTime={nextDueAt}>{practiceTime(nextDueAt)}</time>}
      </span>
    </span>
    <ArrowRight size={16} aria-hidden />
  </Link>;
}
