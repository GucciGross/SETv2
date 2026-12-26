import { z } from 'zod';
import { backgroundPlan, type Detail } from './background-access.js';
import { questionSources, questionTools, type Ref } from '../mcp/question-sources.js';
import { allowed, hash } from './core.js';
import { passageResult } from './passages.js';
import { learningResult, permitsPickup } from './pickup.js';
import { priorityResult } from './priorities.js';

export const sourceInstructions = 'Check the selected sources for changes.';
export function sourceSignature(refs: Ref[]) {
  return hash(['watch_sources', refs.map(r => r.kind + '/' + r.id.toLowerCase()).sort()]);
}
const sourceResult = z.object({
  tool: z.literal('watch_sources'), revisions: z.array(z.string().min(1).max(100).nullable()).min(1).max(5),
}).strict();
const supported = z.union([passageResult, priorityResult, learningResult, sourceResult]);

export type WatchSource = Detail & { results?: unknown; sourceWatch?: boolean };

// Never infer consent from the title, an agent's reply, or a model's choice
// of tools. The original request AND its SET-produced result must match.
export function watchPlan(detail: WatchSource) {
  const result = supported.safeParse(detail.results).data;
  if (!result) return;
  if (result.tool === 'watch_sources') {
    if (detail.sourceWatch !== true || detail.instructions !== sourceInstructions || detail.searchIn || detail.sources?.length) return;
    const refs = questionSources.safeParse(detail.questionSources).data;
    if (!refs || result.revisions.length !== refs.length) return;
    return { shortcut: result.tool, result, refs, signature: sourceSignature(refs),
      tools: ['search_workspace', ...questionTools(refs)] };
  }
  const plan = requestedWatch(detail);
  if (!plan || plan.shortcut !== result.tool) return;
  if (result.tool === 'find_passages' && result.scope !== detail.searchIn) return;
  return { ...plan, shortcut: result.tool, result };
}

// Used for admission only. Delivery also checks the actual typed result above.
export function requestedWatch(detail: WatchSource) {
  if (detail.sourceWatch) return;
  try {
    const plan = backgroundPlan(detail);
    const tool = plan.shortcut;
    if (tool !== 'find_passages' && tool !== 'get_next_learning_step' && tool !== 'list_my_tasks' && tool !== 'prepare_my_tasks') return;
    const refs = plan.refs.map(s => s.kind + '/' + s.id.toLowerCase()).sort();
    const signature = hash([tool, detail.searchIn, detail.instructions.trim(), refs]);
    return { ...plan, shortcut: tool, signature };
  } catch { return; }
}

export type WatchPlan = NonNullable<ReturnType<typeof watchPlan>>;
export type WatchAccess = Parameters<typeof allowed>[0] & {
  grants: string[] | null; pickup_mode: string; pickup_id: string | null;
};

export function canWatch(agent: WatchAccess, plan: Pick<WatchPlan, 'tools'>) {
  return agent.pickup_mode === 'set' && !!agent.pickup_id &&
    !!agent.grants?.some(scope => permitsPickup(agent, scope)) &&
    plan.tools.every(tool => allowed(agent, tool, true));
}

// Only save positions and counts, never an earlier title, excerpt, URL or
// task key. The previous reply goes through normal access checks when opened.
export function replyChanges(plan: WatchPlan, previous: string, reply: { note: string; results?: unknown }) {
  const before = plan.result;
  const next = supported.parse(reply.results);
  if (next.tool !== before.tool) throw new Error('Unexpected watch result.');
  // Comparing parsed values avoids differences in JSONB property order.
  if (JSON.stringify(before) === JSON.stringify(next) &&
      (next.tool !== 'get_next_learning_step' || previous === reply.note)) return null;

  if (next.tool === 'watch_sources' && before.tool === next.tool) {
    if (next.revisions.length !== before.revisions.length) throw new Error('Unexpected source selection.');
    return { kind: 'sources', changes: next.revisions.map((value, i) => {
      const old = before.revisions[i];
      return value === old ? null : !value ? 'unavailable' : !old ? 'available' : 'updated';
    }) };
  }
  if (next.tool === 'find_passages' && before.tool === next.tool) {
    const key = (hit: typeof next.hits[number]) => hit.kind + '/' + hit.id;
    const prior = new Map(before.hits.map(hit => [key(hit), hit]));
    const changes = next.hits.map(hit => {
      const old = prior.get(key(hit));
      if (!old) return 'new';
      return old.revision === hit.revision && old.start === hit.start ? null : 'updated';
    });
    const gone = before.hits.filter(old => !next.hits.some(hit => key(hit) === key(old))).length;
    return { kind: 'passages', changes, gone };
  }
  if ((next.tool === 'list_my_tasks' || next.tool === 'prepare_my_tasks') && before.tool === next.tool) {
    // A task key includes the due date and next step. Never infer completion
    // or removal just because something fell out of the top three.
    return { kind: 'priorities', changes: next.keys.map((key, i) => {
      const pos = before.keys.indexOf(key);
      if (pos < 0) return 'different';
      if (next.tool === 'prepare_my_tasks' && before.tool === next.tool &&
          JSON.stringify(before.references[pos]) !== JSON.stringify(next.references[i])) return 'reference';
      return null;
    }),
      fewer: Math.max(0, before.keys.length - next.keys.length) };
  }
  if (next.tool === 'get_next_learning_step' && before.tool === next.tool) {
    return { kind: 'lesson', step: before.stepUrl === next.stepUrl ? 'details' : next.stepUrl ? 'next' : 'none' };
  }
  throw new Error('Unexpected watch result.');
}
