import { BookOpen } from 'lucide-react';
import { Link } from 'react-router-dom';

export type Uses = {
  releases: {
    releaseId: string;
    editionId: string;
    pathId: string;
    title: string;
    number: number;
    observationId: string;
    observationVersion: number;
    current: boolean;
    changed: boolean;
  }[];
  more: boolean;
};

export default function ProcedureUses({ space, uses }: { space: string; uses?: Uses }) {
  if (!uses?.releases.length) return null;
  return (
    <section className="space-y-1 text-sm" aria-label="Cited in procedures">
      <h4 className="font-medium">Cited in procedures</h4>
      {uses.releases.map((r) => (
        <Link
          key={r.releaseId}
          className="flex min-h-11 items-start gap-2 py-2 hover:underline [overflow-wrap:anywhere]"
          to={`/app/space/${space}/paths?path=${r.pathId}&edition=${r.editionId}`}
        >
          <BookOpen size={16} className="mt-0.5 shrink-0" aria-hidden />
          <span>
            {r.title}
            <span className="block text-set-dim">
              {r.current ? 'Approved' : 'Superseded'} edition {r.number} · Memory v{r.observationVersion}
            </span>
            {r.changed && r.current && (
              <span className="block text-set-warn">Evidence changed. Review the procedure.</span>
            )}
          </span>
        </Link>
      ))}
      {uses.more && <p className="text-set-dim">Showing the latest 20 approvals.</p>}
    </section>
  );
}
