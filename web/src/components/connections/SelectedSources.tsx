import { BookOpen, FileText } from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type { SourceChange } from './useAssignments';
import { ChangeMark } from './WatchChanges';
import WatchComparison from './WatchComparison';
import WatchedCards from './WatchedCards';
import { reuseSources } from '../../lib/readingList';
import { selectionPath, type Selection } from '../../lib/sourceQuestion';

export default function SelectedSources({ sources, agent, changes, comparison, label = 'Selected sources' }: {
  comparison?: { workId: string; version: number; indices: number[] };
  sources?: Selection[]; agent?: string; label?: string; changes?: SourceChange[];
}) {
  const { spaceId } = useParams();
  const navigate = useNavigate();
  if (!spaceId || !sources?.length) return null;
  const shortcut = reuseSources(agent, sources);
  return <section aria-label={label} className="mt-3 text-sm [overflow-wrap:anywhere]">
    <div className="flex flex-wrap items-center justify-between gap-x-3">
      <p className="font-medium">{label}</p>
      {shortcut && <button type="button" className="min-h-11 font-semibold text-set-accent hover:underline"
        onClick={() => navigate('/app/space/' + spaceId + '/workflows?view=agent', { state: shortcut })}>
        New question<span className="sr-only"> with these sources</span>
      </button>}
    </div>
    <ul>
      {sources.map((source, i) => {
        const change = changes?.[i];
        const path = selectionPath(spaceId, source);
        const Icon = source.kind === 'page' ? FileText : BookOpen;
        const kind = source.kind === 'page' ? 'Page' : 'Notebook';
        return <li key={i} className="flex flex-wrap items-center gap-x-3">
          {path && !source.unavailable ? <>
            <Link to={path} className="inline-flex min-h-11 min-w-0 items-center gap-2 text-set-accent hover:underline">
              <Icon size={15} aria-hidden className="shrink-0"/>
              <span><span className="sr-only">{kind} </span>{source.title || kind}{source.edition && ' · Current edition'}</span>
            </Link>
            {source.changed ? <span className="text-set-dim">{changes ? 'Changed since this update' : 'Changed since assignment'}</span>
              : change === 'updated' ? <ChangeMark value="updated"/>
              : change && <span className="font-medium text-set-accent">{change === 'available' ? 'Available again' : 'Unavailable at last check'}</span>}
            {change === 'updated' && source.kind === 'page' && !source.edition && comparison?.indices.includes(i) &&
              <WatchComparison key={comparison.workId} spaceId={spaceId} index={i} workId={comparison.workId}
                version={comparison.version} title={source.title}/>}
            {comparison && (change === 'updated' || change === 'available') &&
              <WatchedCards key={comparison.workId + ':' + comparison.version} spaceId={spaceId} index={i}
                workId={comparison.workId} version={comparison.version}/>}
          </> : <span className="py-2 text-set-dim">{kind} unavailable</span>}
        </li>;
      })}
    </ul>
  </section>;
}
