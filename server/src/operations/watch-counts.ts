import { z } from 'zod';
import type { WatchPlan } from './watch-plan.js';

// Summaries appear outside the private reply. Only a bounded count or a
// known step label may leave here, never the earlier link or hit positions.
const changes = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('passages'), changes: z.array(z.enum(['new', 'updated']).nullable()).max(5),
    gone: z.number().int().min(0).max(5) }),
  z.object({ kind: z.literal('priorities'), changes: z.array(z.enum(['different', 'reference']).nullable()).max(3),
    fewer: z.number().int().min(0).max(3) }),
  z.object({ kind: z.literal('sources'), changes: z.array(z.enum(['updated', 'available', 'unavailable']).nullable()).max(5) }),
  z.object({ kind: z.literal('lesson'), step: z.enum(['next', 'details', 'none']) }),
]);

export function watchCounts(result: WatchPlan['result'], value: unknown) {
  const diff = changes.safeParse(value).data;
  if (!diff) return;
  const { kind } = diff;
  if (kind === 'lesson' && result.tool === 'get_next_learning_step') return { kind, step: diff.step };
  if (kind === 'passages' && result.tool === 'find_passages' && diff.changes.length === result.hits.length) {
    return { kind, added: diff.changes.filter(c => c === 'new').length,
      updated: diff.changes.filter(c => c === 'updated').length, gone: diff.gone };
  }
  if (kind === 'sources' && result.tool === 'watch_sources' && diff.changes.length === result.revisions.length) {
    const changed = diff.changes.filter(Boolean).length;
    if (changed) return { kind, changed };
  }
  if (kind === 'priorities' && (result.tool === 'prepare_my_tasks' || result.tool === 'list_my_tasks')
      && diff.changes.length === result.keys.length) {
    const references = diff.changes.filter(c => c === 'reference').length;
    if (references && result.tool !== 'prepare_my_tasks') return;
    return { kind, changed: diff.changes.filter(c => c === 'different').length, references, fewer: diff.fewer };
  }
}
