import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { one, q } from '../db.js';
import { isCloud } from '../lib/cloud-access.js';

const inventory = ['workspaces', 'seats', 'pages', 'notebooks', 'sources', 'courses', 'agents', 'storage_bytes'];
const authorized = new WeakMap<FastifyRequest, string>();

// Called only inside a new memo's transaction. A network retry is a new API
// request, but the same memo, checklist and actions still count only once.
export async function memoActivity(db: PoolClient, spaceId: string, tasks: number, created: number, review: number) {
  if (!isCloud()) return;
  await db.query(`INSERT INTO enterprise_usage(account_id,space_id,metric,units)
    SELECT b.enterprise_id,b.space_id,v.metric,v.units FROM cloud_subscriptions b
    CROSS JOIN (VALUES ('memo_tasks',$2::bigint),('memo_creations',$3::bigint),('memo_reviews',$4::bigint)) v(metric,units)
    WHERE b.space_id=$1 AND b.enterprise_id IS NOT NULL AND v.units>0`, [spaceId, tasks, created, review]);
}

// Authorization can run more than once for one composite tool. Count the
// final HTTP outcome once. Never use an unverified workspace from the URL.
export function contentAccess(req: FastifyRequest, spaceId: string) {
  if (isCloud()) authorized.set(req, spaceId);
}
export function measureContent(app: FastifyInstance) {
  if (!isCloud()) return;
  app.addHook('onResponse', async (req, reply) => {
    const spaceId = authorized.get(req);
    if (spaceId) await activity(req, spaceId, reply.statusCode >= 400 ? 'api_errors' : 'api_requests');
  });
}

export async function activity(req: FastifyRequest, spaceId: string, kind: 'api_requests' | 'api_errors' | 'transcriptions', bytes = 0) {
  if (!isCloud()) return;
  try {
    await q(`INSERT INTO enterprise_usage(account_id,space_id,metric,units)
      SELECT b.enterprise_id,b.space_id,v.metric,v.units FROM cloud_subscriptions b
      CROSS JOIN (VALUES ($2::text,1::bigint),('transcription_bytes',$3::bigint)) v(metric,units)
      WHERE b.space_id=$1 AND b.enterprise_id IS NOT NULL AND v.units>0`, [spaceId, kind, bytes]);
  } catch {
    // The provider or tool has already run. A false failure could cause
    // another delivery. Flag the gap for reconciliation without logging input.
    req.log.error({ kind, spaceId }, 'Could not record company usage');
  }
}

const query = z.object({ month: z.string().regex(/^20\d\d-(0[1-9]|1[0-2])$/) });
export function usageRoute(app: FastifyInstance) {
  app.get('/accounts/:id/usage', async (req, reply) => {
    const params = z.object({ id: z.string().uuid() }).safeParse(req.params);
    const period = query.safeParse(req.query);
    if (!params.success || !period.success) return reply.code(400).send({ error: 'Choose a company and a month in YYYY-MM format.' });
    const report = await monthlyUsage(params.data.id, period.data.month);
    if (!report) return reply.code(404).send({ error: 'Company not found.' });
    return report;
  });
}

async function monthlyUsage(accountId: string, month: string) {
  const start = new Date(month + '-01T00:00:00Z');
  const next = new Date(start);
  next.setUTCMonth(next.getUTCMonth() + 1);
  const account = await one(`SELECT id,name,invoice_ref AS "invoiceRef",created_at AS "since",now() AS "generatedAt"
    FROM enterprise_accounts WHERE id=$1`, [accountId]);
  if (!account) return null;
  const until = new Date(Math.min(+next, +account.generatedAt));
  if (+until <= +start) return { account, month, resources: [], activity: [], models: [], spaces: [] };
  const range = [accountId, start, until];
  // Collapse pre-month inventory to one opening row. Group simultaneous
  // changes before computing the peak across the whole company. Integrating
  // each delta over its remaining time also handles mid-month suspensions.
  const resources = await q(`WITH deltas AS (
      SELECT space_id,metric,greatest(occurred_at,$2::timestamptz) AS t,
        coalesce(sum(units) FILTER (WHERE occurred_at<$2),0) AS opening,
        coalesce(sum(units) FILTER (WHERE occurred_at>=$2 AND units>0),0) AS added,
        coalesce(-sum(units) FILTER (WHERE occurred_at>=$2 AND units<0),0) AS removed,
        sum(units) AS delta
      FROM enterprise_usage WHERE account_id=$1 AND occurred_at<$3 AND metric=ANY($4::text[])
      GROUP BY GROUPING SETS ((space_id,metric,t),(metric,t))
    ), levels AS (
      SELECT *,sum(delta) OVER (PARTITION BY space_id,metric ORDER BY t) AS balance FROM deltas
    )
    SELECT space_id AS "spaceId",metric,sum(opening)::float8 AS opening,sum(added)::float8 AS added,
      sum(removed)::float8 AS removed,greatest(max(balance),sum(opening))::float8 AS peak,sum(delta)::float8 AS closing,
      round(sum(delta*extract(epoch FROM ($3::timestamptz-t)))/3600,6)::float8 AS hours
    FROM levels GROUP BY space_id,metric HAVING sum(opening)<>0 OR sum(added)+sum(removed)>0
    ORDER BY space_id NULLS FIRST,metric`, [...range, inventory]);
  const events = await q(`SELECT space_id AS "spaceId",metric,sum(units)::float8 AS count FROM enterprise_usage
    WHERE account_id=$1 AND occurred_at>=$2 AND occurred_at<$3 AND NOT metric=ANY($4::text[])
    GROUP BY GROUPING SETS ((space_id,metric),(metric)) ORDER BY space_id NULLS FIRST,metric`, [...range, inventory]);
  const models = await q(`WITH calls AS (
      SELECT space_id,kind,model,prompt_tokens,completion_tokens,cost_usd,false AS pending
        FROM enterprise_ai_receipts WHERE account_id=$1 AND occurred_at>=$2 AND occurred_at<$3
      UNION ALL SELECT space_id,kind,model,0,0,0,true FROM usage_events
        WHERE enterprise_id=$1 AND estimated AND created_at>=$2 AND created_at<$3
    )
    SELECT space_id AS "spaceId",kind,model,count(*) FILTER(WHERE NOT pending)::int AS requests,
      count(*) FILTER(WHERE pending)::int AS pending,sum(prompt_tokens)::float8 AS "inputTokens",
      sum(completion_tokens)::float8 AS "outputTokens",sum(cost_usd)::text AS "costUsd"
    FROM calls GROUP BY GROUPING SETS ((space_id,kind,model),(kind,model)) ORDER BY space_id NULLS FIRST,kind,model`, range);
  const ids = [...new Set([...resources, ...events, ...models].map(row => row.spaceId).filter(Boolean))];
  const spaces = await q(`SELECT id,name FROM spaces WHERE id=ANY($1::uuid[]) AND id IN
    (SELECT space_id FROM cloud_subscriptions WHERE enterprise_id=$2) ORDER BY name,id`, [ids, accountId]);
  return { account, month, resources, activity: events, models, spaces };
}
