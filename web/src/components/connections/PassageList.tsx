import { useState } from 'react';
import { ArrowRight, BookOpen, FileText, ScanText } from 'lucide-react';
import { Link } from 'react-router-dom';
import { selectionPath } from '../../lib/sourceQuestion';
import PassageReader, { HighlightTerms } from './PassageReader';
import PassagePreview from './PassagePreview';
import type { Passage, WatchDiff } from './useAssignments';
import { ChangeMark } from './WatchChanges';

export default function PassageList({ hits, spaceId, query, workId, version, refresh, changes }: {
  changes?: Extract<WatchDiff, { kind: 'passages' }>['changes'];
  hits: Passage[]; spaceId: string; query?: string; workId: string; version: number; refresh: () => void;
}) {
  const [selected, select] = useState<number>();
  const targets = hits.flatMap((hit, index) => {
    const path = selectionPath(spaceId, hit);
    return hit.unavailable || !path ? [] : [{ index, path, title: hit.source || hit.title || 'Untitled' }];
  });
  const position = targets.findIndex(target => target.index === selected);
  return <><ol aria-label={query === undefined ? 'Source quotes' : 'Matching passages'} className="divide-y divide-set-border" aria-live="polite">
    {hits.map((hit, i) => {
      const path = selectionPath(spaceId, hit);
      if (hit.unavailable || !path) return <li key={i} className="py-3 text-set-dim">Source changed or unavailable.</li>;
      const Icon = hit.kind === 'page' ? FileText : BookOpen;
      return <li key={i} className="pt-1">
        <ChangeMark value={changes?.[i]}/>
        <Link to={path} className="group flex min-h-11 items-center gap-2 py-1 font-semibold text-set-accent">
          <Icon size={17} className="shrink-0" aria-hidden/>
          <span className="group-hover:underline">
            <span className="sr-only">{hit.kind === 'page' ? 'Page ' : 'Notebook source '}</span>
            {hit.source || hit.title || 'Untitled'}{hit.edition && ' · Current edition'}
          </span>
          <ArrowRight size={16} aria-hidden className="ml-auto shrink-0"/>
        </Link>
        {(hit.kind === 'notebook' || hit.locator) && <p className="mb-2 text-xs text-set-dim">
          {[hit.kind === 'notebook' && hit.title, hit.locator].filter(Boolean).join(' · ')}
        </p>}
        {query === undefined
          ? <blockquote className="select-text whitespace-pre-wrap border-l-2 border-set-accent pl-3">{hit.excerpt}</blockquote>
          : <p className="select-text whitespace-pre-wrap border-l-2 border-set-accent/50 pl-3">
            {hit.kind === 'page' ? <PassagePreview text={hit.excerpt?.trim() ?? ''} query={query}/>
              : <HighlightTerms text={hit.excerpt?.trim() ?? ''} query={query}/>}
          </p>}
        <button type="button" className="inline-flex min-h-11 items-center gap-2 font-medium text-set-accent hover:underline"
          onClick={() => select(i)}>
          <ScanText size={16} aria-hidden/>Read in context<span className="sr-only"> · {hit.source || hit.title || 'Untitled'}</span>
        </button>
      </li>;
    })}
  </ol>
    {position >= 0 && <PassageReader spaceId={spaceId} workId={workId} version={version}
      targets={targets} position={position} query={query ?? ''} move={index => select(targets[index].index)}
      dismiss={stale => { select(undefined); if (stale) refresh(); }}/>}
  </>;
}
