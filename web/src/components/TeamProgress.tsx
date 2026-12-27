import { useLayoutEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { LearningPath } from '../lib/learningPaths';
import { useApiResource } from '../lib/useApiResource';
import { useScheduleRefresh } from '../lib/procedureSchedule';
import { useApp } from '../stores/app';

interface Member {
  userId: string;
  name: string;
  done: number;
  total: number;
}

interface TeamProgressData {
  members: Member[];
  lessonCompletions?: number[];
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

// Match the saved roster and positions, never the unsaved checkbox selection.
function validTotals(path: LearningPath, members: Member[], totals: number[]) {
  const roster = new Set(members.map(m => m.userId));
  return Array.isArray(totals) && totals.length === path.items.length &&
    roster.size === members.length && roster.size === path.assignees.length && path.assignees.every(id => roster.has(id)) &&
    members.every(m => m.total === totals.length && Number.isInteger(m.done) && m.done >= 0 && m.done <= m.total) &&
    totals.every(n => Number.isInteger(n) && n >= 0 && n <= members.length) &&
    totals.reduce((sum, n) => sum + n, 0) === members.reduce((sum, m) => sum + m.done, 0);
}

function CompletionBar({ done, total }: { done: number; total: number }) {
  return <span aria-hidden className="hidden h-1 w-28 shrink-0 overflow-hidden rounded-sm bg-set-border sm:block">
    <span className="block h-full origin-left bg-set-accent" style={{ transform: `scaleX(${total ? done / total : 0})` }} />
  </span>;
}

function LessonProgress({ path, totals }: { path: LearningPath; totals: number[] }) {
  const pages = useApp(s => s.currentSpaceId === path.space_id ? s.pages : undefined);
  const titles = new Map(pages?.map(p => [p.id, p.title?.trim() || 'Untitled']));
  return <>
    <p className="set-kicker border-b border-set-border py-3">Completed by saved assignees</p>
    <ol aria-label="Lesson progress" tabIndex={0}
      className="max-h-64 divide-y divide-set-border overflow-y-auto overscroll-contain">
      {path.items.map((step, index) => (
        <li key={index} className="flex items-center gap-3 py-3">
          <span className="min-w-0 flex-1 break-words">
            <span className="text-set-dim">Step {index + 1} · </span>{titles.get(step.pageId) ?? 'Page unavailable'}
          </span>
          <CompletionBar done={totals[index]} total={path.assignees.length} />
          <span className="shrink-0 text-right tabular-nums sm:min-w-20">{totals[index]} of {path.assignees.length}</span>
        </li>
      ))}
    </ol>
  </>;
}

/** Reading a report never mounts the form or requests the member directory. */
export function TeamReport({ path, onClose }: { path: LearningPath; onClose: () => void }) {
  const panel = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    panel.current?.focus({ preventScroll: true });
    panel.current?.scrollIntoView({ block: 'center' });
  }, []);
  return <section ref={panel} aria-label={`Team progress for ${path.title}`} tabIndex={-1}
    className="mt-2 border-t border-set-border py-2 text-sm">
    <div className="mb-2 flex items-center justify-between gap-2">
      <h3 className="text-base font-semibold">Team progress</h3>
      <button type="button" className="set-btn-ghost min-h-11" onClick={onClose}>Close</button>
    </div>
    {path.assignees.length ? <TeamProgress path={path} /> : <p>No members assigned.</p>}
  </section>;
}

export default function TeamProgress({ path, conflict = false }: { path: LearningPath; conflict?: boolean }) {
  const team = useApiResource<TeamProgressData>(`/paths/${path.id}/progress/all`);
  useScheduleRefresh(team.reload);
  const [filter, setFilter] = useState<typeof filters[number][0]>('all');
  const [byLesson, setByLesson] = useState(false);
  if (!team.data) return team.loading ? <p role="status" className="text-set-dim">Loading team progress…</p> :
    <p role="alert">Could not load team progress. <button type="button" className="underline" onClick={team.reload}>Retry</button></p>;
  const { members, lessonCompletions } = team.data;
  if (!members.length) return <p>No members assigned.</p>;

  const supplied = !conflict && path.items.length > 0 && lessonCompletions !== undefined;
  const totals = supplied && validTotals(path, members, lessonCompletions) ? lessonCompletions : undefined;
  const shown = byLesson ? totals : undefined;
  const counts = { all: members.length, none: 0, partial: 0, finished: 0 };
  for (const member of members) counts[progress(member)]++;
  const active = members.length > 1 && counts[filter] ? filter : 'all';
  const visible = active === 'all' ? members : members.filter(member => progress(member) === active);

  return <>
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
      {totals && (
        <div role="group" aria-label="View team progress"
          className="grid w-full max-w-64 grid-cols-2 rounded-lg bg-set-panel2 p-0.5">
          {[false, true].map(lesson => (
            <button key={String(lesson)} type="button" aria-pressed={byLesson === lesson} onClick={() => setByLesson(lesson)}
              className="group relative min-h-11 rounded-md font-medium text-set-dim hover:text-set-text aria-pressed:text-set-text">
              <span aria-hidden className="absolute inset-0 rounded-md border border-set-border bg-set-panel shadow-sm [clip-path:inset(0_50%)] group-aria-pressed:[clip-path:inset(0)] motion-safe:group-hover:transition-[clip-path] ease-out" />
              <span className="relative">{lesson ? 'By lesson' : 'By learner'}</span>
            </button>
          ))}
        </div>
      )}
      <button type="button" className="inline-flex min-h-11 items-center gap-2 font-medium hover:text-set-accent"
        aria-label="Refresh team progress" disabled={team.loading} onClick={team.reload}>
        <RefreshCw size={15} aria-hidden className={team.loading ? 'motion-safe:animate-spin' : ''} />
        {team.loading ? 'Refreshing…' : 'Refresh'}
      </button>
    </div>
    {team.error && <p role="alert" className="py-2">Could not refresh team progress. Showing the last saved results.</p>}
    {supplied && !totals && <p className="py-2 text-set-dim">Lesson counts unavailable. Refresh the path to check for changes.</p>}
    {!shown && members.length > 1 && (
      <div role="group" aria-label="Filter team progress"
        className="mb-1 mt-2 grid grid-cols-2 gap-x-3 border-b border-set-border sm:flex sm:flex-wrap sm:gap-x-5">
        {filters.map(([key, label]) => (
          <button key={key} type="button" aria-pressed={active === key} disabled={!counts[key]}
            className="group relative min-h-11 py-1.5 text-left text-set-dim enabled:hover:text-set-text aria-pressed:text-set-text disabled:opacity-60"
            onClick={() => setFilter(key)}>
            {label} <span className="tabular-nums">({counts[key]})</span>
            <span aria-hidden className="absolute inset-x-0 bottom-0 h-0.5 bg-set-accent [clip-path:inset(0_100%_0_0)] group-aria-pressed:[clip-path:inset(0)] motion-safe:group-hover:transition-[clip-path] ease-out" />
          </button>
        ))}
      </div>
    )}
    {shown ? <LessonProgress path={path} totals={shown} /> : (
      <ul key={active} aria-label="Learner progress" tabIndex={visible.length > 5 ? 0 : undefined}
        className="max-h-64 divide-y divide-set-border overflow-y-auto overscroll-contain">
        {visible.map(member => (
          <li key={member.userId} className="flex items-center gap-3 py-3">
            <span className="min-w-0 flex-1 break-words">{member.name}</span>
            <CompletionBar done={member.done} total={member.total} />
            <span className="shrink-0 text-right tabular-nums text-set-dim sm:min-w-32">{member.done}/{member.total} complete</span>
          </li>
        ))}
      </ul>
    )}
  </>;
}
