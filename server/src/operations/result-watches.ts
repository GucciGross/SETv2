import { notifyAgentUpdate } from '../team/agent-delivery.js';
import { randomUUID } from 'node:crypto';
import { maxWatches } from './watch-usage.js';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { config } from '../config.js';
import { one } from '../db.js';
import { getRole } from '../lib/http.js';
import { bindQuestionSources, historyKey, sourceSnapshot } from '../mcp/question-sources.js';
import { shortcutReply } from './background-replies.js';
import { fail, hash, id, tx, version } from './core.js';
import { findPassages } from './passages.js';
import { canWatch, replyChanges, requestedWatch, watchPlan, type WatchAccess, type WatchSource } from './watch-plan.js';

const toggle = z.object({ version, previous: id.nullable(), enabled: z.boolean(), pickupId: id }).strict();
const home = z.object({ generation: id, homeVersion: version, pinned: z.boolean() }).strict();
export const watchChange = z.union([toggle, home]);

export const watchAccessSql = `a.pickup_id,a.pickup_mode,a.policy,a.allowed_tools,a.review_tools,
  ARRAY(SELECT g.scope FROM agent_assignment_grants g WHERE g.agent_id=a.id
    AND g.space_id=a.space_id AND g.user_id=a.user_id AND (g.expires_at IS NULL OR g.expires_at>now())) AS grants`;
const personal = `w.agent=a.id AND w.space_id=a.space_id AND w.sponsor=a.user_id AND w.recipient=w.sponsor
  AND w.creator IS NULL AND w.kind='handoff' AND w.background_run AND w.state='completed' AND a.revoked_at IS NULL`;

function stale(): never { return fail('Watch settings changed. Refresh this reply.', 409); }

export async function changeWatch(space: string, user: string, work: string, input: z.infer<typeof watchChange>) {
  return tx(async db => {
    // Serialize opt-ins for this installation, including duplicate searches
    // started from different replies. Never accept a query from the caller.
    const { rows: [row] } = await db.query<WatchAccess & {
      root: string; agent: string; version: number; detail: WatchSource;
    }>(`SELECT ${watchAccessSql}, w.agent, coalesce(w.watch_root,w.id) AS root, w.version, w.detail
       FROM workspace_agents a JOIN agent_work w ON ${personal}
       WHERE a.space_id=$1 AND a.user_id=$2 AND w.id=$3 FOR UPDATE OF a`, [space, user, work]);
    if (!row) fail('Reply unavailable.', 404);
    if ('pinned' in input) {
      // Changing a pin must never start, stop or acknowledge a watch. A
      // delayed retry can confirm its own write, never reverse a newer one.
      const { rows: [pin] } = await db.query<{
        generation: string; revision: number; pinned: boolean; signature: string;
      }>(`SELECT generation,home_revision AS revision,home_pinned_at IS NOT NULL AS pinned,signature
         FROM agent_result_watches WHERE root_id=$1 AND latest_id=$2 AND space_id=$3 AND user_id=$4
           AND agent=$5 AND pickup_id=$6 AND enabled FOR UPDATE`,
        [row.root, work, space, user, row.agent, row.pickup_id]);
      if (!pin || pin.generation !== input.generation) stale();
      const plan = watchPlan(row.detail);
      if (!config.mcpEnabled || !plan || pin.signature !== plan.signature || !canWatch(row, plan))
        fail('This watch is unavailable. Check agent access.', 403);
      if (pin.pinned === input.pinned && pin.revision === input.homeVersion + 1)
        return { pinned: pin.pinned, version: pin.revision };
      if (pin.revision !== input.homeVersion || pin.pinned === input.pinned) stale();
      await db.query(`UPDATE agent_result_watches SET home_pinned_at=CASE WHEN $2 THEN now() END,
        home_revision=home_revision+1 WHERE root_id=$1`, [row.root, input.pinned]);
      return { pinned: input.pinned, version: pin.revision + 1 };
    }
    if (row.version !== input.version || input.pickupId !== row.pickup_id) stale();
    const { rows: [current] } = await db.query<{ generation: string; enabled: boolean }>(
      'SELECT generation,enabled FROM agent_result_watches WHERE root_id=$1 AND agent=$2 FOR UPDATE', [row.root, row.agent]);
    if (current?.enabled === input.enabled) return { enabled: current.enabled };
    if ((current?.generation ?? null) !== input.previous) stale();
    if (!input.enabled) {
      if (!current) stale();
      await stop(db, row.root);
    } else {
      const plan = watchPlan(row.detail);
      if (!config.mcpEnabled || !plan || !canWatch(row, plan)) fail('This reply can’t be watched. Check agent access.', 403);
      const { rows } = await db.query<{ signature: string }>(
        'SELECT signature FROM agent_result_watches WHERE agent=$1 AND enabled', [row.agent]);
      if (rows.some(w => w.signature === plan.signature))
        fail('Already watching this request. Open Watching in Agent work.', 409);
      if (rows.length >= maxWatches) fail('This agent is watching five requests. Stop one in Agent work first.', 409);
      await db.query(`INSERT INTO agent_result_watches(root_id,latest_id,space_id,user_id,agent,pickup_id,signature)
        VALUES($1,$2,$3,$4,$5,$6,$7)
        ON CONFLICT(root_id) DO UPDATE SET enabled=true,generation=gen_random_uuid(),check_id=NULL,
          pickup_id=excluded.pickup_id,latest_id=excluded.latest_id,next_check=now(),checked_at=NULL`,
        [row.root, work, space, user, row.agent, input.pickupId, plan.signature]);
    }
    await db.query(`INSERT INTO agent_events(space_id,user_id,work_id,action) VALUES($1,$2,$3,$4)`,
      [space, user, work, input.enabled ? 'watch_started' : 'watch_stopped']);
    return { enabled: input.enabled };
  });
}

// Serialize on the installation. Count queued watches on this pickup as
// well as live watches, excluding the just-inserted request and cancelled work.
export async function checkWatchRequest(db: PoolClient, agent: string, pickup: string, work: string, detail: WatchSource) {
  const proposed = requestedWatch(detail);
  if (!proposed) fail('Watch a passage search, your task priorities or your next lesson.', 400);
  const { rows } = await db.query<{ signature: string | null; detail: WatchSource | null }>(
    `SELECT signature,NULL::jsonb AS detail FROM agent_result_watches WHERE agent=$1 AND enabled
     UNION ALL
     SELECT NULL,detail FROM agent_work WHERE agent=$1 AND pickup_id=$2 AND id<>$3
       AND state IN ('pending','accepted') AND creator IS NULL AND recipient=sponsor
       AND detail->>'watchOnPickup'=$2::uuid::text LIMIT ${maxWatches}`, [agent, pickup, work]);
  if (rows.some(row => row.signature === proposed.signature))
    fail('Already watching this request.', 409);
  if (rows.some(row => row.detail && requestedWatch(row.detail)?.signature === proposed.signature))
    fail('This watch is already queued. Check Agent work.', 409);
  if (rows.length >= maxWatches) fail('This agent has five watches. Stop one before adding another.', 409);
}

// The member selected updates for this request and pickup only. Delivery
// already holds the installation lock and has rechecked the grant.
export async function followRequestedReply(db: PoolClient, work: string, pickup: string, detail: WatchSource) {
  const plan = detail.watchOnPickup === pickup && watchPlan(detail);
  return !!plan && startResultWatch(db, work, pickup, plan.signature, detail.pinOnPickup);
}

// The caller holds the installation lock and has checked the live grant.
export async function startResultWatch(db: PoolClient, work: string, pickup: string, signature: string, pinHome = false) {
  const inserted = await db.query(`INSERT INTO agent_result_watches(
       root_id,latest_id,space_id,user_id,agent,pickup_id,signature,checked_at,next_check,home_pinned_at)
     SELECT id,id,space_id,sponsor,agent,pickup_id,$3,now(),now()+interval '1 minute',CASE WHEN $4::boolean THEN now() END
     FROM agent_work w
     WHERE w.id=$1 AND w.pickup_id=$2 AND w.background_run AND w.state='completed' AND w.creator IS NULL
       AND (SELECT count(*) FROM agent_result_watches WHERE agent=w.agent AND enabled)<${maxWatches}
     ON CONFLICT DO NOTHING RETURNING space_id,user_id`, [work,pickup,signature,pinHome]);
  if (inserted.rowCount) await db.query(
    `INSERT INTO agent_events(space_id,user_id,work_id,action) VALUES($1,$2,$3,'watch_started')`,
    [inserted.rows[0].space_id, inserted.rows[0].user_id, work]);
  return !!inserted.rowCount;
}

async function stop(db: PoolClient, root: string) {
  await db.query(`UPDATE agent_result_watches SET enabled=false, generation=gen_random_uuid(),check_id=NULL
    WHERE root_id=$1`, [root]);
}

type Lease = { root_id: string; check_id: string };
type Check = { space: string; user: string; work: string; generation: string };
type Job = WatchAccess & {
  space: string; user: string; agent: string; summary: string; detail: WatchSource;
  note: string; signature: string; requestId: string;
};

// A short claim, then local reads without database locks. Expired workers
// cannot deliver over a newer check, a stopped watch or another connection.
async function claim(request?: Check) {
  return one<Lease>(`WITH due AS (
    SELECT f.root_id FROM agent_result_watches f
    WHERE f.enabled AND ${request ? `f.space_id=$1 AND f.user_id=$2 AND f.generation=$3 AND EXISTS (
      SELECT 1 FROM agent_work w WHERE w.id=$4 AND coalesce(w.watch_root,w.id)=f.root_id AND w.agent=f.agent)`
      : 'f.next_check<=now()'}
    ORDER BY f.next_check,f.root_id LIMIT 1 FOR UPDATE SKIP LOCKED
  )
  UPDATE agent_result_watches f SET check_id=gen_random_uuid(), next_check=now()+interval '1 minute'
    FROM due WHERE f.root_id=due.root_id RETURNING f.root_id,f.check_id`,
    request ? [request.space, request.user, request.generation, request.work] : []);
}

async function current(lease: Lease, db?: PoolClient) {
  const sql = `SELECT ${watchAccessSql}, f.space_id AS space,f.user_id AS "user",f.signature,f.agent,w.summary,w.detail,
    w.request_id AS "requestId",(SELECT e.note FROM agent_events e WHERE e.work_id=w.id AND e.action='completed'
      AND e.agent=a.id ORDER BY e.id DESC LIMIT 1) AS note
    FROM agent_result_watches f JOIN workspace_agents a ON a.id=f.agent AND a.space_id=f.space_id
      AND a.user_id=f.user_id AND a.pickup_id=f.pickup_id
    JOIN agent_work w ON w.id=f.latest_id AND ${personal}
    WHERE f.root_id=$1 AND f.check_id=$2 AND f.enabled` + (db ? ' FOR UPDATE OF a,f' : '');
  const params = [lease.root_id, lease.check_id];
  return db ? (await db.query<Job>(sql, params)).rows[0] : one<Job>(sql, params);
}

async function permitted(job: Job) {
  if (!config.mcpEnabled) return;
  const plan = watchPlan(job.detail);
  if (!plan || plan.signature !== job.signature || !canWatch(job, plan)) return;
  const role = await getRole(job.user, job.space, 'mcpUse');
  if (role === 'owner' || role === 'editor') return plan;
}

export async function checkWatch(request?: Check) {
  const lease = await claim(request);
  if (!lease) return request ? stale() : null;
  const job = await current(lease);
  if (!job) return request ? stale() : null;
  const plan = await permitted(job);
  if (!plan) {
    await tx(async db => { if (await current(lease, db)) await stop(db, lease.root_id); });
    return { enabled: false };
  }
  // No model fallback, no copied excerpts, no agent-chosen instructions.
  const snapshot = plan.shortcut === 'watch_sources' ? await sourceSnapshot(job.space, plan.refs, true) : undefined;
  const reply = plan.shortcut === 'watch_sources'
    ? { note: 'Selected sources changed.', results: { tool: plan.shortcut, revisions: snapshot!.revisions } }
    : plan.shortcut === 'find_passages'
    ? await findPassages(job.space, job.detail.searchIn!, job.detail.instructions, plan.refs)
    : await shortcutReply(plan.shortcut, job.space, job.user, { ...job, scope: 'mcp:read' });
  const changes = replyChanges(plan, job.note, reply);
  const changed = !!changes;
  const sources = changed && plan.refs.length ? snapshot?.bindings ?? await bindQuestionSources(job.space, plan.refs) : null;
  let delivered: string | undefined;
  const check = await tx(async db => {
    const live = await current(lease, db);
    if (!live) return request ? stale() : null;
    if (!await permitted(live)) {
      await stop(db, lease.root_id);
      return { enabled: false };
    }
    let latest: string | null = null;
    const requestId = changed ? randomUUID() : live.requestId;
    if (changed) {
      // New delivery, never a new assignment waiting for another agent.
      // Retain selected IDs even when a source went away. An empty selection
      // must never become an unrestricted workspace search.
      const { draftOnPickup: _once, ...original } = job.detail;
      const compare = changes.kind === 'sources' && 'changes' in changes ? plan.refs.flatMap(({ kind, id }, i) => {
        const key = historyKey(id);
        return kind === 'page' && changes.changes?.[i] === 'updated' &&
          job.detail.questionVersions?.[key] && sources?.questionVersions[key] ? [i] : [];
      }) : [];
      const detail = { ...original, ...sources, results: reply.results,
        watchDiff: { ...changes, previousRequest: job.requestId, ...(compare.length && { compare }) } };
      const { rows: [result] } = await db.query<{ id: string }>(
        `INSERT INTO agent_work(space_id,sponsor,recipient,kind,agent,summary,detail,state,request_id,fingerprint,
           pickup_id,picked_at,background_run,watch_root)
         VALUES($1,$2,$2,'handoff',$3,$4,$5,'completed',$6,$7,$8,now(),true,$9) RETURNING id`,
        [job.space, job.user, job.agent, job.summary, JSON.stringify(detail), requestId,
          hash(['watch', lease.root_id, requestId]), live.pickup_id, lease.root_id]);
      latest = result.id;
      delivered = result.id;
      await db.query(`INSERT INTO agent_events(space_id,user_id,agent,action,work_id,note)
        VALUES($1,$2,$3,'completed',$4,$5)`, [job.space, job.user, job.agent, latest, reply.note]);
    }
    const { rows: [done] } = await db.query<{ checkedAt: Date }>(
      `UPDATE agent_result_watches SET checked_at=now(), check_id=NULL, next_check=now()+interval '1 minute',
        latest_id=coalesce($2,latest_id) WHERE root_id=$1 RETURNING checked_at AS "checkedAt"`, [lease.root_id, latest]);
    return { enabled: true, changed, requestId, checkedAt: done.checkedAt };
  });
  if (delivered) notifyAgentUpdate(job.space, job.user, delivered);
  return check;
}
