import { useState } from 'react';

interface Member {
  userId: string;
  name: string;
  done: number;
  total: number;
}

const filters = [
  ['all', 'Everyone'],
  ['none', 'No lessons completed'],
  ['partial', 'In progress'],
  ['finished', 'Finished'],
] as const;

function progress({ done, total }: Member) {
  if (!done || !total) return 'none';
  return done === total ? 'finished' : 'partial';
}

export default function TeamProgress({ members }: { members: Member[] }) {
  const [filter, setFilter] = useState<typeof filters[number][0]>('all');
  if (!members.length) return null;

  const counts = { all: members.length, none: 0, partial: 0, finished: 0 };
  for (const member of members) counts[progress(member)]++;
  const active = members.length > 1 && counts[filter] ? filter : 'all';
  const visible = active === 'all' ? members : members.filter(member => progress(member) === active);

  return <details className="min-w-0 text-sm">
    <summary className="cursor-pointer py-3 font-medium">Team progress ({members.length})</summary>
    {members.length > 1 && (
      <div role="group" aria-label="Filter team progress"
        className="mb-1 grid grid-cols-2 gap-x-3 border-b border-set-border sm:flex sm:flex-wrap sm:gap-x-5">
        {filters.map(([key, label]) => (
          <button key={key} type="button" aria-pressed={active === key} disabled={!counts[key]}
            className="group relative min-h-11 py-1.5 text-left text-set-dim enabled:hover:text-set-text aria-pressed:text-set-text disabled:opacity-60"
            onClick={() => setFilter(key)}>
            {label} <span className="tabular-nums">({counts[key]})</span>
            <span aria-hidden className="absolute inset-x-0 bottom-0 h-0.5 bg-set-accent [clip-path:inset(0_100%_0_0)] group-aria-pressed:[clip-path:inset(0)] motion-safe:transition-[clip-path] duration-150 ease-out" />
          </button>
        ))}
      </div>
    )}
    <ul key={active} aria-label="Learner progress" tabIndex={visible.length > 5 ? 0 : undefined}
      className="max-h-56 divide-y divide-set-border overflow-y-auto overscroll-contain">
      {visible.map(member => (
        <li key={member.userId} className="flex items-baseline justify-between gap-3 py-2">
          <span className="min-w-0 break-words">{member.name}</span>
          <span className="shrink-0 tabular-nums text-set-dim">{member.done}/{member.total} complete</span>
        </li>
      ))}
    </ul>
  </details>;
}
