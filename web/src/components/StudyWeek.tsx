import { useState } from 'react';
import { Check } from 'lucide-react';
import { studyGoal, weekTotals, type StudyDay } from '../lib/learningProgress';
import { LessonCheer } from './LearningMilestone';

const count = (n: number, word: string) => n + ' ' + word + (n === 1 ? '' : 's');
const detail = (row: StudyDay) => count(row.lessons, 'lesson') + ' · ' + count(row.submissions, 'submission');

export default function StudyWeek({ userId, spaceId, days }: { userId: string; spaceId: string; days: StudyDay[] }) {
  const key = 'set-study-goal:' + userId + ':' + spaceId;
  const [goal, changeGoal] = useState(() => {
    try { return studyGoal(localStorage.getItem(key)); } catch { return 0; }
  });
  const [failed, setFailed] = useState(false);
  const [selected, select] = useState<string>();
  const { lessons, submissions, active, high } = weekTotals(days);
  const met = goal > 0 && active >= goal;
  function save(next: number) {
    changeGoal(next);
    try {
      if (next) localStorage.setItem(key, String(next));
      else localStorage.removeItem(key);
      setFailed(false);
    } catch { setFailed(true); }
  }
  const chosen = days.find(d => d.day === selected);
  return <>
    <div className="flex flex-wrap items-center justify-between gap-x-4">
      <h2 className="font-semibold">Last 7 days</h2>
      <label className="flex min-h-11 items-center gap-1 text-sm text-set-dim">Goal
        <select value={goal} onChange={e => save(studyGoal(e.target.value))}
          aria-label="Study goal on this device" className="h-11 cursor-pointer rounded-lg bg-set-panel pl-2 text-base text-set-text sm:text-sm">
          <option value={0}>Off</option>
          {[1,2,3,4,5,6,7].map(n => <option key={n} value={n}>{count(n, 'day')}</option>)}
        </select>
      </label>
    </div>
    <div role="status" className="flex min-h-11 items-center gap-2">
      {met && <LessonCheer spaceId={spaceId}/>}
      <p className="font-semibold tabular-nums">
        {goal && active <= goal ? active + ' of ' + count(goal, 'day') : count(active, 'active day')}
        {met && <span className="ml-2 inline-flex items-center gap-1 text-sm text-set-ok"><Check size={15} aria-hidden/> Goal met</span>}
      </p>
    </div>
    <div className="grid grid-cols-7" aria-label="Lessons and submissions by day" role="group">
      {days.map((d, i) => {
        const total = d.lessons + d.submissions;
        const date = new Date(d.day + 'T12:00:00');
        const label = date.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
        const pressed = d === chosen;
        return <button type="button" key={d.day} aria-pressed={pressed}
          aria-label={label + ', ' + detail(d)} onClick={() => select(pressed ? undefined : d.day)}
          className={'flex min-h-24 flex-col items-center justify-end gap-1 rounded-md py-2 text-xs tabular-nums hover:bg-set-panel2 ' +
            (pressed ? 'bg-set-panel2' : '')}>
          <span className={total ? 'font-semibold' : 'text-set-dim'}>{total}</span>
          <span className={'block w-5 rounded-t-sm ' + (total ? 'bg-set-accent' : 'bg-set-border')}
            style={{ height: Math.max(2, Math.round(44 * total / high)) + 'px' }}/>
          <span className={i === days.length - 1 ? 'font-semibold' : 'text-set-dim'}>{i === days.length - 1 ? 'Today'
            : date.toLocaleDateString(undefined, { weekday: 'short' })}</span>
        </button>;
      })}
    </div>
    <p className="mt-1 text-sm tabular-nums" aria-live="polite">
      {chosen ? new Date(chosen.day + 'T12:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) +
        ' · ' + detail(chosen) : count(lessons, 'lesson') + ' · ' + count(submissions, 'submission')}
    </p>
    <p className="mt-1 text-xs leading-relaxed text-set-dim">Days with a recorded lesson, quiz submission or procedure check. Your goal stays on this device.</p>
    {failed && <p className="text-sm text-set-warn" role="alert">This browser couldn’t save your goal.</p>}
  </>;
}
