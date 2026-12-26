import { BookOpen, FileWarning, ListChecks } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { H5PActivity } from './api';

const finding = {
  wrong_answer: 'the question conflicted with its answer',
  ambiguous: 'more than one answer could fit',
  unsupported_rule: 'the wording added an unsupported rule',
  gives_away_answer: 'the question gave away the answer',
};

export default function AuthorReview({ activity }: { activity: H5PActivity }) {
  const { builder, sourcePath, cardSource } = activity;
  if (activity.canEdit && cardSource) {
    const base = `/app/space/${activity.spaceId}/${cardSource.kind}/${cardSource.id}`;
    const source = cardSource.kind === 'notebook' && cardSource.sourceId ? base + '?source=' + cardSource.sourceId : base;
    return <aside className="mb-3 flex flex-wrap items-baseline gap-x-4 text-sm text-set-dim [overflow-wrap:anywhere]" aria-label="Card source">
      <span>{cardSource.releaseId ? 'Approved lesson' : 'Source'} · <Link className="underline" to={source}>{cardSource.title}</Link></span>
      <details className="min-w-0">
        <summary className="cursor-pointer py-2">Source revision</summary>
        <p>Source edits leave these cards unchanged.</p>
        <code className="select-all text-xs">{cardSource.revision}</code>
      </details>
    </aside>;
  }
  const review = builder?.review;
  if (!activity.canEdit || activity.draftRevision !== 1 || (!builder && !sourcePath?.changed)) return null;
  const warning = sourcePath?.changed || review?.status === 'flagged';
  const Icon = warning ? FileWarning : ListChecks;
  return <aside aria-label="Game review" className="mb-3 flex flex-wrap items-start gap-x-4 gap-y-1 border-y border-set-border py-3 text-sm">
    <Icon aria-hidden size={18} className={'mt-0.5 shrink-0 ' + (warning ? 'text-set-warn' : 'text-set-dim')} />
    <div className="min-w-0 flex-1 basis-64 space-y-1 leading-relaxed">
      {sourcePath?.changed && <p className="font-medium">The source lessons have changed. Compare this draft with the current path before publishing.</p>}
      {builder && (builder.assisted ? <>
        <p>Drafted with {builder.name}. {review?.status === 'checked' && <>A separate pass with the same model checked {review.count === 1 ? 'one item' : review.count + ' items'} against the original lesson material.</>}</p>
        <p className="text-set-dim">Check the questions, choices and hints yourself before publishing.</p>
      </> : <>
        <p>SET used the built-in builder. No model wording was added.</p>
        {review?.status === 'flagged' && <p className="text-set-dim">The local review flagged item {review.item} in the proposed draft because {finding[review.reason]}.</p>}
        {review?.status === 'unavailable' && <p className="text-set-dim">The local review could not finish.</p>}
        {review?.status === 'discarded' && <p className="text-set-dim">SET could not use the proposed wording with these lessons.</p>}
      </>)}
    </div>
    {sourcePath && <Link className="inline-flex min-h-11 items-center gap-2 font-medium underline-offset-4 hover:underline"
      to={'/app/space/' + activity.spaceId + '/paths#' + sourcePath.id}>
      <BookOpen aria-hidden size={16} />View source path
    </Link>}
  </aside>;
}
