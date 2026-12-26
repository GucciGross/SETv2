import type { PoolClient } from 'pg';
import { z } from 'zod';
import { one } from '../db.js';
import { questionSources, sourceSnapshot, type Ref } from '../mcp/question-sources.js';
import { fail, hash, id, tx } from './core.js';
import { startResultWatch, watchAccessSql } from './result-watches.js';
import { canWatch, sourceInstructions, sourceSignature, watchPlan, type WatchAccess } from './watch-plan.js';

export const sourceWatchRequest = z.object({
  agentId: id, pickupId: id, requestId: id, sources: questionSources, pinHome: z.literal(true).optional(),
}).strict();

// Show the member their own active watch alongside the source. The caller
// passes only installations authorized for this entire selection.
export async function existingSourceWatch(space: string, user: string, refs: Ref[], agents: string[]) {
  if (!agents.length) return;
  return one<{ agentId: string; requestId: string }>(
    `SELECT f.agent AS "agentId", w.request_id AS "requestId"
     FROM agent_result_watches f JOIN agent_work w ON f.latest_id=w.id AND w.agent=f.agent
     WHERE f.space_id=$1 AND f.user_id=$2 AND f.enabled AND f.signature=$3 AND f.agent=ANY($4::uuid[])
     ORDER BY f.checked_at DESC NULLS LAST LIMIT 1`, [space, user, sourceSignature(refs), agents]);
}

// A baseline is a local observation, never a queued prompt. Only later
// differences are unread. The same selection in another order still matches.
export async function startSourceWatch(space: string, user: string, request: z.infer<typeof sourceWatchRequest>,
  connection?: { db: PoolClient; fingerprint: string }) {
  const { agentId, pickupId, requestId, sources, pinHome } = request;
  const { bindings, first, revisions } = await sourceSnapshot(space, sources, true);
  const detail = { instructions: sourceInstructions, sources: [], sourceWatch: true, ...bindings,
    results: { tool: 'watch_sources', revisions } };
  const plan = watchPlan(detail);
  if (!plan) fail('Choose saved pages or indexed notebooks.', 400);
  // Keep retries of older requests stable. Only a new watch can set its initial pin.
  const fingerprint = connection?.fingerprint ?? hash([agentId, pickupId, plan.signature, ...(pinHome ? [true] : [])]);
  const save = async (db: PoolClient) => {
    const { rows: [agent] } = await db.query<WatchAccess>(
      `SELECT ${watchAccessSql} FROM workspace_agents a
       WHERE a.space_id=$1 AND a.user_id=$2 AND a.id=$3 AND a.client_id IS NOT NULL AND a.revoked_at IS NULL
       FOR UPDATE OF a`, [space, user, agentId]);
    if (!agent || !canWatch(agent, plan)) fail('Check the agent’s access to the selected sources.', 403);
    if (agent.pickup_id !== pickupId) fail('Pickup changed. Check the agent before watching.', 409);
    const { rows: [old] } = await db.query<{ fingerprint: string; enabled: boolean; latest: string }>(
      `SELECT root.fingerprint, f.enabled, last.request_id AS latest
       FROM agent_work root LEFT JOIN agent_result_watches f ON f.root_id=root.id
       LEFT JOIN agent_work last ON f.latest_id=last.id
       WHERE root.space_id=$1 AND root.sponsor=$2 AND root.request_id=$3`, [space, user, requestId]);
    if (old) {
      if (old.fingerprint !== fingerprint || !old.latest) fail('Request ID already used.', 409);
      return { requestId: old.latest, enabled: old.enabled };
    }
    const { rows: [current] } = await db.query<{ requestId: string }>(
      `SELECT w.request_id AS "requestId" FROM agent_result_watches f JOIN agent_work w ON f.latest_id=w.id
       WHERE f.agent=$1 AND f.enabled AND f.signature=$2`, [agentId, plan.signature]);
    if (current) return { requestId: current.requestId, enabled: true };
    if (revisions.some(r => !r)) fail('Check that each page is available and every notebook has an indexed source.', 409);

    const title = Array.from(first?.trim() || (sources[0].kind === 'page' ? 'Untitled page' : 'Untitled notebook'))
      .slice(0, 100).join('');
    const summary = title + (sources.length > 1 ? ' + ' + (sources.length - 1) + ' more' : '');
    const { rows: [item] } = await db.query<{ id: string; version: number }>(
      `INSERT INTO agent_work(space_id,sponsor,recipient,kind,agent,summary,detail,state,request_id,fingerprint,
         pickup_id,picked_at,background_run)
       VALUES($1,$2,$2,'handoff',$3,$4,$5,'completed',$6,$7,$8,now(),true)
       ON CONFLICT DO NOTHING RETURNING id, version`,
      [space, user, agentId, summary, JSON.stringify(detail), requestId, fingerprint, pickupId]);
    if (!item) fail('Request ID already used.', 409);
    if (!await startResultWatch(db, item.id, pickupId, plan.signature, pinHome))
      fail('This agent is watching five requests. Stop one in Agent work first.', 409);
    await db.query(`INSERT INTO agent_events(space_id,user_id,agent,action,work_id,note)
      VALUES($1,$2,$3,'completed',$4,'Source check started.')`, [space, user, agentId, item.id]);
    await db.query('INSERT INTO agent_work_marks(work_id,seen_version) VALUES($1,$2)', [item.id, item.version]);
    return { requestId, enabled: true };
  };
  return connection ? save(connection.db) : tx(save);
}
