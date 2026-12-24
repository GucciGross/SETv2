import { setTimeout as delay } from 'node:timers/promises';
import { one, q } from '../db.js';
import { activeSpaceSql } from '../lib/cloud-access.js';
import { requestHash } from '../pages/writer.js';

export type ApprovalDecision = 'approve' | 'reject';
export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'expired' | 'cancelled';
export type ApprovalOutcome = Exclude<ApprovalStatus, 'pending'>;
export type Execution = 'waiting' | 'ready' | 'running' | 'succeeded' | 'failed' | 'uncertain' | 'stopped';
export type Proposal = {
  runId: string; userId: string; callId: string; threadId: string; spaceId: string;
  tool: string; args: unknown;
};
type Receipt = {
  callId: string; runId: string; tool: string; status: ApprovalStatus; execution: Execution;
  expiresAt: number; requestedAt: number;
};
export type ApprovalSnapshot = Omit<Proposal, 'userId'> & Receipt;

const fields = `call_id AS "callId", run_id AS "runId", tool, status, execution,
  EXTRACT(EPOCH FROM expires_at)::float8*1000 AS "expiresAt",
  EXTRACT(EPOCH FROM requested_at)::float8*1000 AS "requestedAt"`;
const exact = `run_id=$1 AND call_id=$2 AND user_id=$3 AND space_id=$4 AND proposal_hash=$5`;
const key = (p: Proposal) => [p.runId, p.callId, p.userId, p.spaceId, requestHash(p)];
const author = () => `EXISTS (SELECT 1 FROM memberships m WHERE m.space_id=copilot_approvals.space_id
  AND m.user_id=copilot_approvals.user_id AND ${activeSpaceSql('m.space_id')}
  AND (m.role='owner' OR (m.role='editor' AND COALESCE((m.access_rules->>'aiUse')::boolean,true)
    AND COALESCE((m.access_rules->>'approvals')::boolean,true))))`;

/** Only the live engine holding the original proposal can claim a write. A
 * lapsed lease is evidence of a lost worker, never permission to take over. */
export class ApprovalGates {
  constructor(private timeoutMs = 180_000, private pollMs = 350) {}

  async request(p: Proposal, options: {
    signal?: AbortSignal;
    onRequest?: (snapshot: ApprovalSnapshot) => void;
  } = {}): Promise<ApprovalOutcome> {
    if (options.signal?.aborted) return 'cancelled';
    const receipt = await one<Receipt>(`INSERT INTO copilot_approvals
      (run_id,call_id,user_id,space_id,proposal_hash,thread_id,tool,expires_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,clock_timestamp()+$8*interval '1 millisecond')
      ON CONFLICT DO NOTHING RETURNING ${fields}`, [...key(p),p.threadId,p.tool,this.timeoutMs]);
    if (!receipt) throw new Error('Approval already exists for this tool call');
    try {
      if (!options.signal?.aborted) options.onRequest?.({ ...receipt, threadId:p.threadId, spaceId:p.spaceId, args:structuredClone(p.args) });
    } catch {
      await this.stop(p);
      return 'cancelled';
    }
    while (!options.signal?.aborted) {
      const current = await one<{status: ApprovalStatus; due: boolean}>(`SELECT status,
        expires_at<=clock_timestamp() AS due FROM copilot_approvals WHERE run_id=$1 AND call_id=$2`, [p.runId,p.callId]);
      if (!current) return 'cancelled';
      if (current.status !== 'pending') return current.status;
      if (current.due) { await this.expire(); continue; }
      await delay(this.pollMs, undefined, { signal:options.signal }).catch(() => {});
    }
    await this.stop(p);
    return 'cancelled';
  }

  async expire() {
    await q(`UPDATE copilot_approvals SET status=CASE WHEN status='pending' THEN 'expired' ELSE status END,
      execution=CASE WHEN execution='running' THEN 'uncertain' ELSE 'stopped' END,
      finished_at=clock_timestamp(), lease_until=NULL
      WHERE execution IN ('waiting','ready','running') AND COALESCE(lease_until,expires_at)<=clock_timestamp()`);
  }

  async stop(p: Proposal) {
    await q(`UPDATE copilot_approvals SET status=CASE WHEN status='pending' THEN 'cancelled' ELSE status END,
      execution='stopped',finished_at=clock_timestamp(),lease_until=NULL
      WHERE ${exact} AND execution IN ('waiting','ready')`,key(p));
  }

  async get(runId: string, callId: string, userId: string, spaceId: string) {
    await this.expire();
    return one<Receipt>(`SELECT ${fields} FROM copilot_approvals
      WHERE run_id=$1 AND call_id=$2 AND user_id=$3 AND space_id=$4`,[runId,callId,userId,spaceId]);
  }

  async recent(userId: string, spaceId: string) {
    await this.expire();
    return q<Receipt>(`SELECT ${fields} FROM copilot_approvals
      WHERE user_id=$1 AND space_id=$2 ORDER BY requested_at DESC LIMIT 20`,[userId,spaceId]);
  }

  async decide(runId: string, callId: string, userId: string, spaceId: string, decision: ApprovalDecision) {
    const status = decision === 'approve' ? 'approved' : 'rejected';
    const updated = await one<Receipt>(`UPDATE copilot_approvals SET status=$5,decided_at=clock_timestamp(),
      execution=CASE WHEN $5='approved' THEN 'ready' ELSE 'stopped' END,
      lease_until=CASE WHEN $5='approved' THEN clock_timestamp()+interval '20 seconds' END,
      finished_at=CASE WHEN $5='rejected' THEN clock_timestamp() END
      WHERE run_id=$1 AND call_id=$2 AND user_id=$3 AND space_id=$4 AND ${author()}
      AND status='pending' AND expires_at>clock_timestamp() RETURNING ${fields}`,[runId,callId,userId,spaceId,status]);
    if (updated) return updated;
    // A simultaneous retry may have waited behind the winner's row lock.
    const recorded = await this.get(runId,callId,userId,spaceId);
    return recorded?.status === status ? recorded : null;
  }

  async execute<T extends {ok: boolean}>(p: Proposal, signal: AbortSignal | undefined, run: () => Promise<T>): Promise<T> {
    const bind = key(p);
    const claim = await one(`UPDATE copilot_approvals SET execution='running',claimed_at=clock_timestamp(),
      lease_until=clock_timestamp()+interval '45 seconds'
      WHERE ${exact} AND status='approved' AND execution='ready' AND lease_until>clock_timestamp()
      AND ${author()} RETURNING call_id`,bind);
    if (!claim) throw new Error('This action cannot be started. Check its approval receipt.');
    if (signal?.aborted || requestHash(p) !== bind[4]) {
      await q(`UPDATE copilot_approvals SET execution='stopped',claimed_at=NULL,lease_until=NULL,
        finished_at=clock_timestamp() WHERE ${exact} AND execution='running'`,bind);
      throw new Error('Run cancelled before execution');
    }
    const heartbeat = setInterval(() => {
      void q(`UPDATE copilot_approvals SET lease_until=clock_timestamp()+interval '45 seconds'
        WHERE ${exact} AND execution='running' AND lease_until>clock_timestamp()`,bind).catch(() => {});
    },10_000);
    heartbeat.unref();
    let execution: Execution = 'uncertain';
    try {
      const result = await run();
      execution = result.ok ? 'succeeded' : 'failed';
      return result;
    } finally {
      clearInterval(heartbeat);
      // An exception, disconnect or failed receipt write cannot prove rollback.
      const saved = await one(`UPDATE copilot_approvals SET execution=$6,finished_at=clock_timestamp(),lease_until=NULL
        WHERE ${exact} AND execution='running' RETURNING call_id`,[...bind,execution]);
      if (!saved) throw new Error('Execution could not be confirmed. Check the workspace before retrying.');
    }
  }
}
export const approvalGates = new ApprovalGates();

export function approvalStopResult(status: ApprovalOutcome, skipped = false) {
  const note = status === 'rejected'
    ? 'The user rejected this action. Stop; do not substitute another write tool.'
    : status === 'expired'
      ? 'Approval expired without a decision. The user did NOT reject it. Ask again before making any change.'
      : 'The run was cancelled. No approval was granted.';
  return { executed: false, approval: { status }, ...(status === 'rejected' ? { rejected: true } : {}), skipped, note };
}
