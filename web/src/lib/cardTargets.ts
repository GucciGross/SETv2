import { z } from 'zod';
import type { Work } from '../components/connections/useAssignments';
import { selectionPath } from './sourceQuestion';

export type CardTarget = { kind: 'page' | 'notebook'; id: string; title: string; sourceId?: string; chunkId?: string };

// Only the current member's resolved SET results can suggest a starting
// point. A reply or a URL cannot prefill titles, excerpts or answers.
export function cardTargets(spaceId: string, work?: Work) {
  const targets: CardTarget[] = [];
  if (!work?.backgroundRun || work.state !== 'completed' || !work.searchIn ||
      !z.uuid().safeParse(work.requestId).success || work.results?.tool !== 'find_passages') return targets;
  for (const hit of work.results.hits) {
    if (hit.unavailable || hit.changed || !selectionPath(spaceId, hit)) continue;
    if (hit.kind === 'notebook') {
      if (!hit.sourceId || !hit.source || (hit.chunkId !== undefined && !z.uuid().safeParse(hit.chunkId).success)) continue;
      const file = { kind: hit.kind, id: hit.id, sourceId: hit.sourceId, title: [hit.title, hit.source].filter(Boolean).join(' · ') };
      if (hit.chunkId) targets.push({ ...file, chunkId: hit.chunkId });
      targets.push(file);
    } else if (hit.kind === 'page') {
      targets.push({ kind: hit.kind, id: hit.id, title: hit.title || 'Untitled page' });
    }
  }
  return targets;
}
