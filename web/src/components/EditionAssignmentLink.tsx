import { Link } from 'react-router-dom';
import { ArrowRight, Check } from 'lucide-react';
import { editionUrl, type EditionAssignment } from '../lib/learningPaths';

export type { EditionAssignment } from '../lib/learningPaths';

export function EditionAssignmentLink({ assignment, spaceId }: { assignment: EditionAssignment; spaceId: string }) {
  const { pathId, editionId, title, number, assignedAt, done, total, nextIndex, nextPageTitle } = assignment;
  return (
    <Link to={editionUrl(spaceId, pathId, editionId)} className="group flex min-h-11 min-w-0 items-center gap-3 py-4 text-sm">
      <span className="min-w-0 flex-1">
        <span className="block break-words text-base font-medium underline-offset-4 group-hover:underline">
          {title} <span className="whitespace-nowrap text-sm text-set-dim">· Edition {number}</span>
        </span>
        <span className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-set-dim tabular-nums">
          <span className="inline-flex items-center gap-1">
            {done >= total && <Check size={14} className="text-set-accent" aria-hidden />}
            {done}/{total} acknowledged
          </span>
          <time dateTime={assignedAt}>Assigned {new Date(assignedAt).toLocaleDateString(undefined, { dateStyle: 'medium' })}</time>
        </span>
        {done < total && nextIndex != null && (
          <span className="mt-2 block break-words">Next · Lesson {nextIndex + 1}{nextPageTitle && ' · ' + nextPageTitle}</span>
        )}
      </span>
      <ArrowRight className="shrink-0 text-set-accent motion-safe:transition-transform motion-safe:group-hover:translate-x-0.5" size={16} aria-hidden />
    </Link>
  );
}

export default EditionAssignmentLink;

export function EditionAssignments({ assignments, spaceId, completed = false, limit }: {
  assignments: EditionAssignment[];
  spaceId: string;
  completed?: boolean;
  limit?: number;
}) {
  if (!assignments.length) return null;
  const id = completed ? 'completed-editions' : 'assigned-editions';
  return (
    <section aria-labelledby={id}>
      <h2 className="border-b border-set-border pb-3 text-lg font-semibold" id={id}>
        {completed ? 'Completed editions' : 'Assigned editions'}
      </h2>
      <div className="divide-y divide-set-border">
        {assignments.slice(0, limit).map(assignment => (
          <EditionAssignmentLink key={assignment.editionId} assignment={assignment} spaceId={spaceId} />
        ))}
      </div>
      {limit != null && assignments.length > limit && (
        <Link className="inline-flex min-h-11 items-center gap-2 text-sm hover:underline" to={'/app/space/' + spaceId + '/tasks'}>
          View all {assignments.length} assigned editions <ArrowRight size={15} aria-hidden />
        </Link>
      )}
    </section>
  );
}
