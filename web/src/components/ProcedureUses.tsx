import { ArrowRight, BookOpen } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useApp } from '../stores/app';
import { editionUrl } from '../lib/learningPaths';
import type { SourceReturn } from '../lib/sourceReturn';

export type Uses = import('../lib/learningCalendar').ProcedureUses;

export default function ProcedureUses({ space, uses, from }: { space: string; uses?: Uses; from?: SourceReturn }) {
  const role = useApp((s) => s.surfaces.paths && s.spaces.find((w) => w.id === space)?.role);
  const canReview = role === 'owner' || role === 'editor';
  if (!uses?.releases.length) return null;
  return (
    <section className="space-y-1 text-sm" aria-label="Cited in procedures">
      {!from && <h4 className="font-medium">Cited in procedures</h4>}
      {uses.releases.map((r) => (
        <div key={r.releaseId}>
          <Link
            className="flex min-h-11 flex-wrap items-center gap-x-3 gap-y-1 py-2 hover:underline [overflow-wrap:anywhere]"
            to={editionUrl(space, r.pathId, r.editionId)} state={from && { fromSource: from }}
          >
            <BookOpen size={17} className="shrink-0 text-set-dim" aria-hidden />
            <span className={from ? 'min-w-0 flex-1 basis-36 font-medium' : 'min-w-0 flex-1'}>
              {from && uses.releases.length === 1 && 'Cited by '}{r.title}
              <span className={'block font-normal ' + (r.current ? 'text-set-dim' : 'text-set-warn')}>
                {from && r.current ? 'Current procedure · Edition' : r.current ? 'Approved edition' : 'Superseded edition'}
                {' '}{r.number} · Memory v{r.observationVersion}
              </span>
            </span>
            {from && <span className="ml-auto inline-flex items-center gap-1.5 font-medium text-set-accent">
              {r.current ? 'Read edition' : 'View history'} <ArrowRight size={15} aria-hidden />
            </span>}
          </Link>
          {r.changed && r.current && (
            <p className="flex flex-wrap items-center gap-x-3 pl-6 text-set-warn">
              Evidence changed
              {canReview && (
                <Link
                  className="inline-flex min-h-11 items-center font-medium text-set-accent hover:underline"
                  to={`/app/space/${space}/paths?procedure=${r.pathId}`}
                >
                  Review procedure<span className="sr-only"> · {r.title}</span>
                </Link>
              )}
            </p>
          )}
        </div>
      ))}
      {uses.more && <p className="text-set-dim">Showing the latest 20 approvals.</p>}
    </section>
  );
}
