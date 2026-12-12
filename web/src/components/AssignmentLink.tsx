import { Link } from 'react-router-dom';
import { ArrowRight, Check } from 'lucide-react';
import { dueInfo, lessonUrl, pathUrl, type Assignment } from '../lib/learningPaths';

/** A path's title opens its outline. The lesson link goes straight to the
 * first available unfinished step, retaining context for the return trip. */
export default function AssignmentLink({ spaceId, path }: { spaceId: string; path: Assignment }) {
  const { done, total, id, nextPageId, nextIndex, nextPageTitle } = path;
  const date = path.due_date && dueInfo(path.due_date, done < total);
  return (
    <div className="py-3 min-w-0 text-sm">
      <div className="flex flex-wrap gap-x-3 gap-y-1 items-baseline justify-between">
        <Link className="font-medium break-words min-w-0 underline-offset-4 hover:underline" to={pathUrl(spaceId, id)}>
          {path.title}
        </Link>
        {date && <time className={`text-xs ${date.overdue ? 'text-red-400' : 'text-set-dim'}`} dateTime={path.due_date!}>{date.label}</time>}
      </div>
      {total > 0 && (
        <div className="flex gap-3 items-center mt-1.5">
          <div className="flex-1 h-1.5 bg-set-border rounded-full overflow-hidden">
            <div className="h-full bg-set-accent origin-left" style={{ transform: `scaleX(${done / total})` }} />
          </div>
          <span className="text-xs text-set-dim tabular-nums flex items-center gap-1">
            {done === total && <Check size={13} className="text-set-ok" aria-hidden="true" />}
            {done}/{total} complete
          </span>
        </div>
      )}
      {nextPageId && nextIndex != null && (
        <Link to={lessonUrl(spaceId, id, nextPageId, nextIndex)}
          className="mt-1 flex min-h-10 items-center gap-2 hover:underline underline-offset-4">
          <ArrowRight className="shrink-0 text-set-accent" size={15} aria-hidden="true" />
          <span className="min-w-0 break-words">{done ? 'Resume' : 'Start'} {nextPageTitle || 'Untitled'}</span>
        </Link>
      )}
    </div>
  );
}
