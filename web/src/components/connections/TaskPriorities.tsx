import { ArrowRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { dueInfo } from '../../lib/learningCalendar';
import type { taskTargets } from '../../lib/taskTargets';
import type { WatchDiff } from './useAssignments';
import { ChangeMark } from './WatchChanges';

type Tasks = NonNullable<ReturnType<typeof taskTargets>>;

export default function TaskPriorities({ tasks, changes }: {
  tasks: Tasks; changes?: Extract<WatchDiff, { kind: 'priorities' }>['changes'];
}) {
  return <>
    <ol aria-label="Task priorities" className="divide-y divide-set-border" aria-live="polite">
      {tasks.map((item, index) => {
        if (!item) return null;
        const date = item.due ? dueInfo(item.due, true) : undefined;
        const detail = item.kind === 'page' ? item.page :
          [item.kind === 'edition' && 'Edition ' + item.number, item.lesson || 'Learning path'].filter(Boolean).join(' · ');
        return <li key={index}>
          <Link to={item.to} className="group flex min-h-12 items-center gap-3 py-3">
            <span aria-hidden className="grid size-7 shrink-0 place-items-center rounded-lg bg-set-accent/10 font-semibold text-set-accent">
              {index + 1}
            </span>
            <span className="min-w-0 flex-1">
              <ChangeMark value={changes?.[index]}/>
              <span className="block font-semibold underline-offset-4 group-hover:underline">{item.title || 'Untitled'}</span>
              <span className="text-set-dim">{detail}</span>
              {date && <time className={date.overdue ? 'block text-set-err' : 'block text-set-dim'}
                dateTime={item.due!}>{date.label}</time>}
            </span>
            <ArrowRight className="shrink-0 text-set-accent" size={16} aria-hidden/>
          </Link>
        </li>;
      })}
    </ol>
    {tasks.includes(null) && <p role="status" className="mt-2 text-set-dim">Your priorities changed. Only current tasks are linked.</p>}
  </>;
}
