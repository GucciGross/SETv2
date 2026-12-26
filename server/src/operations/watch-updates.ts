import { one } from '../db.js';
import { remoteMcp } from '../mcp/actor.js';
import { issuerUrl } from '../mcp/oauth.js';
import { getSurfaces } from '../surfaces.js';
import { actor, fail, type Ctx } from './core.js';
import { permitsPickup } from './pickup.js';
import { watchCounts } from './watch-counts.js';
import { canWatch, watchPlan, type WatchAccess, type WatchSource } from './watch-plan.js';
import { maxWatches } from './watch-usage.js';

type Latest = {
  signature: string; detail: WatchSource & { watchDiff?: unknown };
  checkedAt: string | null; deliveredAt: string; requestId: string;
};

// Unlike auto_pickup, this is an on-demand read. No liveness update,
// listener claim, read receipt, task text or personal settings. The OAuth
// token making this call must itself permit every read behind a result.
export async function watchUpdates(c: Ctx, installationId?: string) {
  const agent = actor(c);
  if (!agent?.tokenId || agent.id !== installationId || (c.role !== 'editor' && c.role !== 'owner'))
    fail('Check the MCP installation ID and reply access in Connections.', 403);
  const grant = await one<WatchAccess & { current: Latest[] | null }>(
    `SELECT a.policy, a.allowed_tools, a.review_tools, a.pickup_mode, a.pickup_id, ARRAY[t.scope] AS grants,
      (SELECT jsonb_agg(update_row) FROM (
        SELECT f.signature, f.checked_at AS "checkedAt", w.updated_at AS "deliveredAt", w.request_id AS "requestId", w.detail
        FROM agent_result_watches f JOIN agent_work w ON w.id=f.latest_id
        WHERE f.space_id=a.space_id AND f.user_id=a.user_id AND f.agent=a.id AND f.enabled AND f.pickup_id=a.pickup_id
          AND w.space_id=a.space_id AND w.sponsor=a.user_id AND w.recipient=a.user_id AND w.creator IS NULL
          AND w.agent=a.id AND w.background_run AND w.kind='handoff' AND w.state='completed'
        ORDER BY w.updated_at DESC, w.id DESC LIMIT $5
      ) update_row) AS current
     FROM workspace_agents a JOIN mcp_tokens t ON t.agent_id=a.id AND t.user_id=a.user_id AND t.space_id=a.space_id
     WHERE a.space_id=$1 AND a.user_id=$2 AND a.id=$3 AND a.revoked_at IS NULL
       AND t.id=$4 AND t.status='active' AND t.created_at + interval '30 days' > now()`,
    [c.spaceId, c.userId, agent.id, agent.tokenId, maxWatches]);
  if (!grant?.grants?.some(scope => permitsPickup(grant, scope))) fail('Check Read and reply access in Connections.', 403);
  const target = { workspaceId: c.spaceId, installationId: agent.id };
  if (!grant.pickup_id || grant.pickup_mode !== 'set') return { ...target, enabled: false, items: [] };

  const inbox = !c.request || remoteMcp.getStore() ? null : issuerUrl(c.request) + '/app/space/' + c.spaceId + '/inbox?view=agents';
  const scope = '&filter=watching&forAgent=' + agent.id;
  const paths = (await getSurfaces(c.spaceId)).paths;
  const items = (grant.current ?? []).flatMap(row => {
    const plan = watchPlan(row.detail);
    if (!plan || row.signature !== plan.signature || !canWatch(grant, plan)) return [];
    if (plan.shortcut === 'get_next_learning_step' && !paths) return [];
    const changes = row.detail.watchDiff ? watchCounts(plan.result, row.detail.watchDiff) : undefined;
    return [{ tool: plan.shortcut, checkedAt: row.checkedAt, deliveredAt: row.deliveredAt, ...(changes && { changes }),
      ...(inbox && { latestReplyUrl: inbox + '&requestId=' + row.requestId + scope }) }];
  });
  return { ...target, enabled: true, items, ...(inbox && { manageWatchesUrl: inbox + scope }) };
}
