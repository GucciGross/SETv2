import { z } from 'zod';
import { backgroundPlan, type Detail } from './background-access.js';
import { allowed, hash } from './core.js';
import { passageResult } from './passages.js';
import { learningResult, permitsPickup } from './pickup.js';
import { priorityResult } from './priorities.js';

const supported = z.union([passageResult, priorityResult, learningResult]);

export type WatchSource = Detail & { results?: unknown };

// Never infer consent from the title, an agent's reply, or a model's choice
// of tools. The original request AND its SET-produced result must match.
export function watchPlan(detail: WatchSource) {
  const result = supported.safeParse(detail.results).data;
  if (!result) return;
  try {
    const plan = backgroundPlan(detail);
    if (plan.shortcut !== result.tool) return;
    if (result.tool === 'find_passages' && result.scope !== detail.searchIn) return;
    const refs = plan.refs.map(s => s.kind + '/' + s.id.toLowerCase()).sort();
    const signature = hash([result.tool, detail.searchIn, detail.instructions.trim(), refs]);
    return { ...plan, shortcut: result.tool, result, signature };
  } catch { return; }
}

export type WatchPlan = NonNullable<ReturnType<typeof watchPlan>>;
export type WatchAccess = Parameters<typeof allowed>[0] & {
  grants: string[] | null; pickup_mode: string; pickup_id: string | null;
};

export function canWatch(agent: WatchAccess, plan: WatchPlan) {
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
  if (next.tool === 'list_my_tasks' && before.tool === next.tool) {
    // A task key includes the due date and next step. Never infer completion
    // or removal just because something fell out of the top three.
    return { kind: 'priorities', changes: next.keys.map(k => before.keys.includes(k) ? null : 'different'),
      fewer: Math.max(0, before.keys.length - next.keys.length) };
  }
  if (next.tool === 'get_next_learning_step' && before.tool === next.tool) {
    return { kind: 'lesson', step: before.stepUrl === next.stepUrl ? 'details' : next.stepUrl ? 'next' : 'none' };
  }
  throw new Error('Unexpected watch result.');
}
