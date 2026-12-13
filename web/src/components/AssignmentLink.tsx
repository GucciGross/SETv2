import { Link } from 'react-router-dom';
import { ArrowRight, Check } from 'lucide-react';
import { dueInfo, lessonUrl, pathUrl, type Assignment } from '../lib/learningPaths';

/** A path's title opens its outline. The lesson link goes straight to the
 * first available unfinished step, retaining context for the return trip. */
export default function AssignmentLink({ spaceId, path }: { spaceId: string; path: Assignment }) {
  const { done, total, id, nextPageId, nextIndex, nextPageTitle } = path;
  const date = path.due_date && dueInfo(path.due_date, done < total);
  return (
    <div className="min-w-0 pb-2 pt-4 text-sm">
      <div className="flex flex-wrap gap-x-3 gap-y-1 items-baseline justify-between">
        <Link className="min-w-0 break-words text-base font-medium underline-offset-4 hover:underline" to={pathUrl(spaceId, id)}>
          {path.title}
        </Link>
        {date && <time className={`text-xs ${date.overdue ? 'font-medium text-set-err' : 'text-set-dim'}`} dateTime={path.due_date!}>{date.label}</time>}
      </div>
      {total > 0 && (
        <div className="mt-2 flex items-center gap-3">
          <div aria-hidden className="h-1 flex-1 overflow-hidden rounded-sm bg-set-border">
            <div className="h-full origin-left bg-set-accent" style={{ transform: `scaleX(${done / total})` }} />
          </div>
          <span className="text-xs text-set-dim tabular-nums flex items-center gap-1">
            {done === total && <Check size={13} className="text-set-ok" aria-hidden="true" />}
            {done}/{total} complete
          </span>
        </div>
      )}
      {nextPageId && nextIndex != null && (
        <Link to={lessonUrl(spaceId, id, nextPageId, nextIndex)}
          className="group mt-1 inline-flex min-h-11 max-w-full items-center gap-2 font-semibold underline-offset-4 hover:underline">
          <span className="min-w-0 break-words">{done ? 'Resume' : 'Start'} {nextPageTitle || 'Untitled'}</span>
          <ArrowRight className="shrink-0 text-set-accent motion-safe:transition-transform motion-safe:group-hover:translate-x-0.5" size={16} aria-hidden />
        </Link>
      )}
    </div>
  );
}
