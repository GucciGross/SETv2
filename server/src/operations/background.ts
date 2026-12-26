import type { PoolClient } from 'pg';
import { config } from '../config.js';
import { pool } from '../db.js';
import { questionLinks } from '../mcp/question-sources.js';
import { hash, tx } from './core.js';
import { backgroundAccess, stoppedAssignment, type Detail } from './background-access.js';
import { evidenceFor, modelReply, NeedsReview, shortcutReply, type Reply } from './background-replies.js';
import { checkWatch, followRequestedReply } from './result-watches.js';
import { findPassages } from './passages.js';
import { copyRequestedReply } from './reply-drafts.js';
import { permitsPickup } from './pickup.js';

type Job = { id: string; agent: string; space: string; sponsor: string; version: number; summary: string; detail: Detail };

// Commit the claim before doing any work. The installation lock serializes
// switches and keeps two replicas from claiming two jobs for the same agent.
async function claim(): Promise<Job | undefined> {
  return tx(async db => {
    const { rows: [job] } = await db.query<Job>(
      `WITH candidate AS (
         SELECT w.id FROM agent_work w JOIN workspace_agents a ON a.id=w.agent
           AND a.space_id=w.space_id AND a.user_id=w.sponsor AND a.pickup_id=w.pickup_id
         WHERE w.state='pending' AND w.pickup_id IS NOT NULL AND w.kind='handoff'
           AND w.creator IS NULL AND w.recipient=w.sponsor AND a.policy='granted'
           AND a.revoked_at IS NULL AND a.pickup_mode='set'
           AND NOT EXISTS (SELECT 1 FROM agent_work busy WHERE busy.agent=w.agent
             AND busy.background_run AND busy.state='accepted')
         ORDER BY w.due_at NULLS LAST, w.created_at, w.id LIMIT 1 FOR UPDATE OF a,w SKIP LOCKED
       )
       UPDATE agent_work w SET state='accepted', background_run=true, picked_at=now(), updated_at=now(),
         version=version+1 FROM candidate WHERE w.id=candidate.id
       RETURNING w.id,w.agent,w.space_id AS space,w.sponsor,w.version,w.summary,w.detail`);
    if (job) await event(db, job, 'accepted', 'SET is working on this assignment.');
    return job;
  });
}

async function event(db: PoolClient, job: Job, action: string, note: string) {
  await db.query(`INSERT INTO agent_events(space_id,user_id,agent,action,work_id,note)
    VALUES($1,$2,$3,$4,$5,$6)`, [job.space, job.sponsor, job.agent, action, job.id, note]);
}

async function verify(job: Job, db?: PoolClient) {
  const { rows: [grant] } = await (db ?? pool).query(
    `SELECT a.policy,a.allowed_tools,a.review_tools,a.pickup_provider,g.scope,a.pickup_id
       FROM agent_work w JOIN workspace_agents a ON a.id=w.agent AND a.pickup_id=w.pickup_id
       JOIN agent_assignment_grants g ON g.agent_id=a.id AND g.user_id=a.user_id AND g.space_id=a.space_id
       WHERE w.id=$1 AND w.version=$2 AND w.state='accepted' AND w.background_run
         AND a.space_id=$3 AND a.user_id=$4 AND a.id=$5 AND a.pickup_mode='set'
         AND a.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at>now())
       ${db ? 'FOR UPDATE OF a,w' : ''}`, [job.id, job.version, job.space, job.sponsor, job.agent]);
  if (!grant || !permitsPickup(grant, grant.scope)) throw new NeedsReview('Pickup or access changed. Check the connection before retrying.');
  const access = await backgroundAccess(job.space, job.sponsor, grant, job.detail)
    .catch(() => { throw new NeedsReview(stoppedAssignment(job.detail, true)); });
  return { grant, ...access };
}

// A lost or refused reply returns to the member, never to the automatic
// queue. Only a fresh, explicit action can incur another provider charge.
async function release(job: Job, reason: string) {
  await tx(async db => {
    const result = await db.query(
      `UPDATE agent_work SET state='pending', version=version+1, pickup_id=NULL, updated_at=now()
       WHERE id=$1 AND version=$2 AND state='accepted' AND background_run`, [job.id, job.version]);
    if (result.rowCount) await event(db, job, 'background_stopped', reason);
  });
}

async function recover() {
  const { rows } = await pool.query<Job>(
    `SELECT id,agent,space_id AS space,sponsor,version,detail FROM agent_work
     WHERE background_run AND state='accepted' AND updated_at < now()-interval '2 minutes'
     ORDER BY updated_at LIMIT 20`);
  for (const job of rows) await release(job, stoppedAssignment(job.detail));
}

async function answer(job: Job, signal: AbortSignal) {
  const { grant, plan } = await verify(job);
  let reply: Reply;
  let evidenceId: string | undefined;
  if (plan.shortcut === 'find_passages') {
    reply = await findPassages(job.space, plan.scope, job.detail.instructions, plan.refs);
    if (plan.refs.length) {
      const links = await questionLinks(job.space, plan.refs, job.detail.questionVersions ?? null);
      if (links.length !== plan.refs.length || links.some(link => 'unavailable' in link || ('changed' in link && link.changed)))
        throw new NeedsReview('A selected source changed. Review the sources and start a new search.');
    }
  } else if (plan.shortcut) {
    reply = await shortcutReply(plan.shortcut, job.space, job.sponsor, grant);
  } else {
    const evidence = await evidenceFor(job.space, plan.refs, job.summary, job.detail);
    evidenceId = hash(evidence);
    const { target } = await verify(job);
    if (!target || signal.aborted) throw new NeedsReview(stoppedAssignment(job.detail));
    reply = await modelReply(target.provider, job.detail.instructions, evidence, signal);
  }
  if (signal.aborted) throw new NeedsReview(stoppedAssignment(job.detail));
  await tx(async db => {
    const { grant: latest } = await verify(job, db);
    if (evidenceId && hash(await evidenceFor(job.space, plan.refs, job.summary, job.detail)) !== evidenceId)
      throw new NeedsReview('A source changed. Review the latest version and assign again.');
    const result = await db.query(
      `UPDATE agent_work SET state='completed',version=version+1,updated_at=now(),detail=(detail-'watchOnPickup')||$3::jsonb
       WHERE id=$1 AND version=$2 AND state='accepted' AND background_run`,
      [job.id, job.version, JSON.stringify({ results: reply.results })]);
    if (result.rowCount) {
      await event(db, job, 'completed', reply.note);
      // Consent belongs to this installation setting and only this reply.
      if (job.detail.draftOnPickup && job.detail.draftOnPickup === latest.pickup_id)
        await copyRequestedReply(db, job.space, job.sponsor, job.id, job.version + 1);
      if (job.detail.watchOnPickup &&
          !await followRequestedReply(db, job.id, latest.pickup_id, { ...job.detail, results: reply.results })) {
        // A member can start a competing watch before this reply arrives.
        // Keep the one-time result and make the missed opt-in explicit.
        await db.query(`UPDATE agent_work SET detail=detail||'{"watchSkipped":true}'::jsonb WHERE id=$1`, [job.id]);
      }
    }
  });
}

export async function runBackgroundJob(shutdown: AbortSignal) {
  const job = await claim();
  if (!job) return false;
  try {
    await answer(job, AbortSignal.any([shutdown, AbortSignal.timeout(90_000)]));
  } catch (error) {
    await release(job, error instanceof NeedsReview ? error.message : stoppedAssignment(job.detail));
  }
  return true;
}

// A bounded poll also finds work committed by other API replicas, or while
// this process was down. No request context survives into these jobs.
export function startBackgroundPickup() {
  const shutdown = new AbortController();
  const running = new Set<Promise<void>>();
  let recoveryDue = 0;
  let checking = false;
  const tick = () => {
    if (!config.mcpEnabled || shutdown.signal.aborted || running.size >= 2) return;
    const run = async () => {
      if (Date.now() >= recoveryDue) {
        recoveryDue = Date.now() + 30_000;
        await recover();
      }
      // Give direct assignments the other lane. Check one saved result per
      // tick so a busy watch list cannot starve new questions.
      if (!checking) {
        checking = true;
        try { await checkWatch(); }
        catch { console.warn('[SET] Could not refresh a watched result. Retrying later.'); }
        finally { checking = false; }
      }
      while (!shutdown.signal.aborted && await runBackgroundJob(shutdown.signal)) { /* drain this lane */ }
    };
    const promise = run().catch(() => {
      console.warn('[SET] Could not check background assignments. Retrying.');
    }).finally(() => running.delete(promise));
    running.add(promise);
  };
  const timer = setInterval(tick, 2000);
  timer.unref();
  tick();
  return async () => {
    clearInterval(timer);
    shutdown.abort();
    await Promise.all(running);
  };
}
