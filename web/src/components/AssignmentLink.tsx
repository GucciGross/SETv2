import { Link } from 'react-router-dom';
import { ArrowRight, Check } from 'lucide-react';
import { dueInfo, lessonUrl, pathUrl, type Assignment } from '../lib/learningPaths';
import LessonMeter from './LessonMeter';
import { lessonAction, type AgendaItem } from '../lib/homeAgenda';

export function LessonAction({ action, destination }: Pick<AgendaItem, 'action' | 'destination'>) {
  return <>
    <span className={`font-semibold text-set-accent${destination ? ' shrink-0' : ''}`}>{destination?.verb ?? action}</span>
    <ArrowRight className="shrink-0 text-set-accent motion-safe:transition-transform motion-safe:group-hover:translate-x-0.5" size={16} aria-hidden />
    {destination && <bdi className="min-w-0 break-words font-medium underline-offset-4 group-hover:underline">{destination.title}</bdi>}
  </>;
}

/** A path's title opens its outline. The lesson link goes straight to the
 * first available unfinished step, retaining context for the return trip. */
export default function AssignmentLink({ spaceId, path }: { spaceId: string; path: Assignment }) {
  const { done, total, id, nextPageId, nextIndex } = path;
  const date = path.due_date && dueInfo(path.due_date, done < total);
  return (
    <div className="min-w-0 pb-2 pt-4 text-sm">
      <div className="flex flex-wrap gap-x-3 gap-y-1 items-baseline justify-between">
        <Link className="min-w-0 break-words text-base font-semibold underline-offset-4 hover:underline" to={pathUrl(spaceId, id)}>
          {path.title}
        </Link>
        {date && <time className={`text-xs ${date.overdue ? 'font-medium text-set-err' : 'text-set-dim'}`} dateTime={path.due_date!}>{date.label}</time>}
      </div>
      {total > 0 && (
        <div className="mt-2 flex items-center gap-3">
          <LessonMeter title={path.title} count={done} total={total} />
          <span aria-hidden className="text-xs text-set-dim tabular-nums flex items-center gap-1">
            {done === total && <Check size={13} className="text-set-ok" aria-hidden="true" />}
            {done}/{total} complete
          </span>
        </div>
      )}
      {nextPageId && nextIndex != null && (
        <Link to={lessonUrl(spaceId, id, nextPageId, nextIndex)}
          className="group mt-1 inline-flex min-h-11 max-w-full items-center gap-2 py-2">
          <LessonAction {...lessonAction(path)} />
        </Link>
      )}
    </div>
  );
}
