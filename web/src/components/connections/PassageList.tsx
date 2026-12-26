import { ArrowRight, BookOpen, FileText } from 'lucide-react';
import { Link } from 'react-router-dom';
import { selectionPath } from '../../lib/sourceQuestion';
import type { Passage } from './useAssignments';

export default function PassageList({ hits, spaceId, query }: {
  hits: Passage[]; spaceId: string; query: string;
}) {
  const terms = new Set(query.toLowerCase().match(/[\p{L}\p{N}]+/gu));
  return <ol aria-label="Matching passages" className="divide-y divide-set-border" aria-live="polite">
    {hits.map((hit, i) => {
      const path = selectionPath(spaceId, hit);
      if (hit.unavailable || !path) return <li key={i} className="py-3 text-set-dim">Source changed or unavailable.</li>;
      const Icon = hit.kind === 'page' ? FileText : BookOpen;
      return <li key={i} className="pb-4 pt-1">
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
        <p className="select-text whitespace-pre-wrap border-l-2 border-set-accent/50 pl-3">
          {hit.excerpt?.trim().split(/([\p{L}\p{N}]+)/u).map((part, j) =>
            terms.has(part.toLowerCase()) ? <mark key={j} className="rounded-sm bg-set-accent/20 text-set-text">{part}</mark> : part)}
        </p>
      </li>;
    })}
  </ol>;
}
