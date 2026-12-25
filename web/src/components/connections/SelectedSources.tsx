import { BookOpen, FileText } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { selectionPath, type Selection } from '../../lib/sourceQuestion';

export default function SelectedSources({ sources }: { sources?: Selection[] }) {
  const { spaceId } = useParams();
  if (!spaceId || !sources?.length) return null;
  return <section aria-label="Selected sources" className="mt-3 text-sm [overflow-wrap:anywhere]">
    <p className="font-medium">Selected sources</p>
    <ul>
      {sources.map((source, i) => {
        const path = selectionPath(spaceId, source);
        const Icon = source.kind === 'page' ? FileText : BookOpen;
        const kind = source.kind === 'page' ? 'Page' : 'Notebook';
        return <li key={i} className="flex flex-wrap items-center gap-x-3">
          {path && !source.unavailable ? <>
            <Link to={path} className="inline-flex min-h-11 min-w-0 items-center gap-2 text-set-accent hover:underline">
              <Icon size={15} aria-hidden className="shrink-0"/>
              <span><span className="sr-only">{kind} </span>{source.title || kind}{source.edition && ' · Current edition'}</span>
            </Link>
            {source.changed && <span className="text-set-dim">Changed since assignment</span>}
          </> : <span className="py-2 text-set-dim">{kind} unavailable</span>}
        </li>;
      })}
    </ul>
  </section>;
}
