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

// Compare ordered, structured references. PostgreSQL jsonb can reorder
// object keys. Only a lesson's label and deadline aren't in the references.
export function changedReply(plan: WatchPlan, previous: string, reply: { note: string; results?: unknown }) {
  const next = supported.parse(reply.results);
  if (next.tool !== plan.shortcut) throw new Error('Unexpected watch result.');
  return JSON.stringify(plan.result) !== JSON.stringify(next) ||
    (next.tool === 'get_next_learning_step' && previous !== reply.note);
}
