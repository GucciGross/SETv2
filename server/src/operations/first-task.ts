import type { PoolClient } from 'pg';
import { z } from 'zod';
import { getSurfaces } from '../surfaces.js';
import { backgroundAccess, shortcuts } from './background-access.js';
import { fail, hash, id } from './core.js';
import { bindQuestionSources, questionSources } from '../mcp/question-sources.js';
import { keywords, selectionScope } from './passages.js';
import { requireOpenTask, taskReference } from './task-context.js';

const pinHome = z.literal(true).optional();
const saved = { requestId: id, watch: z.literal(true).optional(), pinHome };
export const firstTask = z.union([
  z.object({ ...saved, tool: z.literal('find_passages'), keywords,
    expectedTask: taskReference.optional(), questionSources: questionSources.optional() }).strict()
    .refine(task => !task.expectedTask || !task.questionSources),
  z.object({ ...saved, tool: z.enum(['prepare_my_tasks', 'list_my_tasks', 'get_next_learning_step']) }).strict(),
  z.object({ requestId: id, tool: z.enum(['list_pages', 'get_agent_permissions']) }).strict(),
]).refine(task => !('pinHome' in task && task.pinHome) || task.watch);
export const firstRequest = z.union([
  firstTask,
  z.object({ requestId: id, tool: z.literal('watch_sources'), sources: questionSources, pinHome }).strict(),
]);
export type FirstTask = z.infer<typeof firstRequest>;

const labels = {
  get_next_learning_step: 'Next lesson', list_my_tasks: 'Prioritize my tasks', prepare_my_tasks: 'Prepare my tasks',
  list_pages: 'Find pages', get_agent_permissions: 'Check access',
};

export function starterDetail(task: z.infer<typeof firstTask>, pickupId: string) {
  const watch = 'watch' in task && task.watch ? { watchOnPickup: pickupId, pinOnPickup: task.pinHome } : {};
  if (task.tool !== 'find_passages') return { summary: labels[task.tool],
    detail: { instructions: shortcuts[task.tool], sources: [], ...watch } };
  const refs = task.questionSources;
  return { summary: 'Search for “' + task.keywords + '”',
    detail: { instructions: task.keywords, sources: [], ...watch,
      searchIn: refs ? selectionScope(refs) : 'workspace' as const,
      ...(refs && { questionSources: refs }) } };
}

// Only the creation transaction can start a first task. A second tab or a
// dropped reply can recover that exact request, never resume a paused agent.
export async function queueFirstTask(db: PoolClient, space: string, user: string,
  agent: { id: string; pickup_id?: string; policy?: string; allowed_tools?: string[] | null; review_tools?: string[] },
  task: FirstTask) {
  const fingerprint = hash(['connect', agent.id, task]);
  if (!agent.pickup_id) {
    const prior = await db.query(`SELECT 1 FROM agent_work WHERE space_id=$1 AND sponsor=$2 AND agent=$3
      AND request_id=$4 AND fingerprint=$5 AND creator IS NULL AND recipient=$2`,
      [space, user, agent.id, task.requestId, fingerprint]);
    if (!prior.rowCount) fail('The SET agent is already connected. Refresh connections and choose a task.', 409);
    return;
  }
  if (task.tool === 'watch_sources') {
    // Use the same baseline as an existing agent. Failure rolls the new
    // connection back too. A replay above cannot restart a stopped watch.
    const { startSourceWatch } = await import('./source-watches.js');
    await startSourceWatch(space, user, {
      agentId: agent.id, pickupId: agent.pickup_id, requestId: task.requestId, sources: task.sources, pinHome: task.pinHome,
    }, { db, fingerprint });
    return;
  }
  if (task.tool === 'get_next_learning_step' && !(await getSurfaces(space)).paths)
    fail('Learning Paths is off. Choose another task.', 409);
  if (task.tool === 'find_passages' && task.expectedTask) await requireOpenTask(db, space, task.expectedTask);
  const { summary, detail } = starterDetail(task, agent.pickup_id);
  if (task.tool === 'find_passages' && task.questionSources) {
    const bindings = await bindQuestionSources(space, task.questionSources);
    if (!bindings) fail('Check your sources. A page is unavailable or a notebook is still indexing.', 409);
    Object.assign(detail, bindings);
  }
  // Verify the inserted policy. No model fallback, even for arbitrary keywords.
  const { plan } = await backgroundAccess(space, user, { ...agent, policy: agent.policy ?? 'paused', pickup_provider: null }, detail);
  if (plan.shortcut !== task.tool) fail('Choose a built-in task.', 400);
  const { rows: [work] } = await db.query<{ id: string }>(
    `INSERT INTO agent_work(space_id,sponsor,recipient,agent,kind,request_id,fingerprint,summary,detail,pickup_id,due_at)
     VALUES($1,$2,$2,$3,'handoff',$4,$5,$6,$7,$8,now()+interval '1 day')
     ON CONFLICT DO NOTHING RETURNING id`,
    [space, user, agent.id, task.requestId, fingerprint, summary, JSON.stringify(detail), agent.pickup_id]);
  if (!work) fail('This request ID has already been used. Refresh connections.', 409);
  await db.query(`INSERT INTO agent_events(space_id,user_id,action,work_id)
    VALUES($1,$2,'handoff_requested',$3)`, [space, user, work.id]);
}
