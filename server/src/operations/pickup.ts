import type { PoolClient } from 'pg';
import { z } from 'zod';
import { one, q } from '../db.js';
import { questionSources, questionTools } from '../mcp/question-sources.js';
import { actor, allowed, fail, id, tx, type Ctx } from './core.js';

const inboxReads = ['get_agent_inbox', 'get_handoff_history'];
export const replyTools = ['accept_handoff', 'decline_handoff', 'complete_handoff'];
export const assignmentTools = [...inboxReads, ...replyTools];

// Check a single live OAuth grant before offering a two-way assignment.
// Existing handoffs to people and API installations have different capabilities.
export function acceptsMcpWork(agent: Parameters<typeof allowed>[0], scope: string) {
  const scopes = scope.split(' ');
  return agent.policy === 'granted' && scopes.includes('mcp:read') &&
    (scopes.includes('mcp:reply') || scopes.includes('mcp:write')) &&
    inboxReads.every(name => allowed(agent, name, true)) &&
    replyTools.every(name => allowed(agent, name, false));
}

type Grant = Parameters<typeof allowed>[0];
type Preference = { pickup_id: string | null; pickup_seen_at: Date | null };

export function permitsPickup(agent: Grant, scope: string) {
  return acceptsMcpWork(agent, scope) && allowed(agent, 'get_agent_permissions', true);
}

// This ID binds a new assignment to the exact opt-in the sender saw. It is
// not a credential. An old browser tab cannot enqueue work after off/on.
export function pickupState(row: Preference) {
  if (!row.pickup_id) return null;
  return {
    id: row.pickup_id,
    listening: !!row.pickup_seen_at && +row.pickup_seen_at > Date.now() - 45_000,
  };
}

export async function setPickup(spaceId: string, userId: string, installation: string, enabled: boolean) {
  return tx(async db => {
    const { rows: [agent] } = await db.query(
      `SELECT policy, allowed_tools, review_tools, pickup_id, pickup_seen_at FROM workspace_agents
       WHERE space_id=$1 AND user_id=$2 AND id=$3 AND client_id IS NOT NULL AND revoked_at IS NULL FOR UPDATE`,
      [spaceId, userId, installation]);
    if (!agent) fail('Connection not found.', 404);
    if (enabled) {
      const grants = await db.query(
        `SELECT scope FROM mcp_tokens WHERE space_id=$1 AND user_id=$2 AND agent_id=$3 AND status='active'`,
        [spaceId, userId, installation]);
      if (!grants.rows.some(g => permitsPickup(agent, g.scope)))
        fail('Pickup needs Read and reply access, permission checks and the assignment tools.', 403);
    }
    if (!!agent.pickup_id === enabled) return pickupState(agent);
    const { rows: [saved] } = await db.query(
      `UPDATE workspace_agents SET pickup_id=CASE WHEN $2 THEN gen_random_uuid() END, pickup_seen_at=NULL
       WHERE id=$1 RETURNING pickup_id, pickup_seen_at`, [installation, enabled]);
    await db.query('INSERT INTO agent_events(space_id,user_id,agent,action) VALUES($1,$2,$3,$4)',
      [spaceId, userId, installation, enabled ? 'pickup_enabled' : 'pickup_disabled']);
    return pickupState(saved);
  });
}

// An explicit member action can queue one pending handoff. Keep its original
// source versions, history and deadline. Never migrate the rest of the inbox.
export async function queuePickup(spaceId: string, userId: string, installation: string, workId: string,
  request: { version: number; pickupId: string }) {
  return tx(async db => {
    const { rows: [row] } = await db.query(
      `SELECT a.policy, a.allowed_tools, a.review_tools, a.pickup_id, w.state, w.version, w.detail,
              w.pickup_id=a.pickup_id AS queued,
              (SELECT array_agg(t.scope) FROM mcp_tokens t WHERE t.agent_id=a.id AND t.space_id=$1
               AND t.user_id=$2 AND t.status='active') AS grants
       FROM workspace_agents a JOIN agent_work w ON w.agent=a.id AND w.space_id=a.space_id
       WHERE a.space_id=$1 AND a.user_id=$2 AND a.id=$3 AND a.revoked_at IS NULL AND w.id=$4
         AND w.sponsor=$2 AND w.recipient=$2 AND w.creator IS NULL AND w.kind='handoff' FOR UPDATE OF a,w`,
      [spaceId, userId, installation, workId]);
    if (!row) fail('Assignment not found.', 404);
    const refs = row.detail.questionSources ? questionSources.parse(row.detail.questionSources) : [];
    if (!row.grants?.some((scope: string) => permitsPickup(row, scope) &&
        questionTools(refs).every(name => allowed(row, name, true)))) fail('Check agent access before queueing.', 403);
    if (row.pickup_id !== request.pickupId) fail('Pickup settings changed. Refresh the assignment.', 409);
    if (row.queued) return { ok: true };
    if (row.state !== 'pending' || row.version !== request.version || row.detail.sources?.length)
      fail('Review the latest assignment before queueing.', 409);
    await db.query('UPDATE agent_work SET pickup_id=$2, version=version+1, updated_at=now() WHERE id=$1',
      [workId, request.pickupId]);
    await db.query(`INSERT INTO agent_events(space_id,user_id,action,work_id)
                     VALUES($1,$2,'pickup_queued',$3)`, [spaceId, userId, workId]);
    return { ok: true };
  });
}

// A poll advertises liveness, never consent. Return no work text or pending
// decisions. Only the winner of accept_handoff should start a model turn.
export async function watchPickup(c: Ctx, installationId: string | undefined) {
  const agent = actor(c);
  if (!agent?.tokenId || installationId !== agent.id)
    fail('Check the MCP installation ID in Connections.', 403);
  const target = { workspaceId: c.spaceId, installationId: agent.id };
  const params = [c.spaceId, c.userId, agent.id];
  const current = await one(
    `UPDATE workspace_agents SET pickup_seen_at=now()
     WHERE space_id=$1 AND user_id=$2 AND id=$3 AND pickup_id IS NOT NULL AND policy='granted'
       AND revoked_at IS NULL RETURNING pickup_id`, params);
  if (!current) return { ...target, enabled: false, items: [] };
  const items = await q(
    `SELECT id, version FROM agent_work
     WHERE space_id=$1 AND sponsor=$2 AND recipient=$2 AND agent=$3 AND pickup_id=$4
       AND creator IS NULL AND kind='handoff' AND state='pending'
     ORDER BY due_at NULLS LAST, created_at, id LIMIT 1`,
    [...params, current.pickup_id]);
  return { ...target, enabled: true, resultLinks: true, items };
}

// The listener may return IDs from a permitted shortcut, never a URL or
// display label. Arbitrary answers, including model output, stay plain text.
export const resultLinks = z.discriminatedUnion('tool', [
  z.object({ tool: z.literal('list_my_tasks') }).strict(),
  z.object({ tool: z.literal('list_pages'), pageIds: z.array(id).min(1).max(5)
    .refine(ids => new Set(ids).size === ids.length) }).strict(),
]);

// One lookup for the open assignment or the visible history. Resolve the
// approved title and edition again on every read. Omit stale IDs and URLs.
export async function resolveResults(spaceId: string, rows: { id: string; results?: unknown }[]) {
  const parsed = rows.map(row => ({ id: row.id, links: resultLinks.safeParse(row.results).data }));
  const ids = parsed.flatMap(({ links }) => links?.tool === 'list_pages' ? links.pageIds : []);
  const pages = ids.length ? await q<{ id: string; title: string; edition: string | null }>(
    `SELECT id, title, edition_url AS edition FROM guidance_pages
      WHERE space_id=$1 AND id=ANY($2::uuid[]) AND NOT is_template AND NOT superseded
        AND (release_id IS NULL OR edition_url IS NOT NULL)`, [spaceId, ids]) : [];
  return new Map(parsed.map(({ id, links }) => [id, links?.tool === 'list_pages'
    ? { tool: links.tool, pages: links.pageIds.map(pageId => {
        const page = pages.find(p => p.id === pageId);
        return page ? { kind: 'page', ...page } : { kind: 'page', unavailable: true };
      }) }
    : links]));
}

// Serialize a claim against a member disabling pickup or an owner changing
// the policy. The versioned handoff update arbitrates competing listeners.
export async function verifyPickup(db: PoolClient, c: Ctx, workId: string) {
  const agent = actor(c);
  if (!agent?.tokenId) fail('Use your SET MCP connection for automatic pickup.', 403);
  const { rows: [grant] } = await db.query(
    `SELECT a.policy, a.allowed_tools, a.review_tools, t.scope
     FROM workspace_agents a JOIN mcp_tokens t ON t.agent_id=a.id AND t.user_id=a.user_id AND t.space_id=a.space_id
     JOIN agent_work w ON w.agent=a.id AND w.space_id=a.space_id AND w.pickup_id=a.pickup_id
     WHERE a.space_id=$1 AND a.user_id=$2 AND a.id=$3 AND a.revoked_at IS NULL
       AND t.id=$4 AND t.status='active' AND w.id=$5 AND w.kind='handoff' AND w.state='pending'
       AND w.sponsor=$2 AND w.recipient=$2 AND w.creator IS NULL FOR SHARE OF a,t`,
    [c.spaceId, c.userId, agent.id, agent.tokenId, workId]);
  if (!grant || !permitsPickup(grant, grant.scope))
    fail('Automatic pickup is unavailable for this assignment.', 403);
}
