import type { PoolClient } from 'pg';
import { z } from 'zod';
import { one, q } from '../db.js';
import { config } from '../config.js';
import { backgroundAccess, backgroundPlan, checkDestination, type ProviderChoice } from './background-access.js';
import { nextLearningStep } from '../team/next-learning.js';
import { questionSources, questionTools } from '../mcp/question-sources.js';
import { firstRequest, queueFirstTask, type FirstTask } from './first-task.js';
import { actor, allowed, fail, id, tx, type Ctx } from './core.js';

const inboxReads = ['get_agent_inbox', 'get_handoff_history'];
export const replyTools = ['accept_handoff', 'decline_handoff', 'complete_handoff'];
export const assignmentTools = [...inboxReads, ...replyTools];

// Check a single live OAuth grant before offering a two-way assignment.
// Existing handoffs to people and API installations have different capabilities.
export function acceptsMcpWork(agent: Parameters<typeof allowed>[0], scope: string) {
  const scopes = scope.split(' ');
  return scopes.includes('mcp:read') && (scopes.includes('mcp:reply') || scopes.includes('mcp:write')) &&
    permitsHandoff(agent);
}

function permitsHandoff(agent: Grant) {
  return agent.policy === 'granted' &&
    inboxReads.every(name => allowed(agent, name, true)) &&
    replyTools.every(name => allowed(agent, name, false));
}

type Grant = Parameters<typeof allowed>[0];

// An installation can have both transports. At least one credential must be
// sufficient on its own. Never combine two partial grants to offer a handoff.
export async function handoffAgents(spaceId: string, id?: string, issues = false) {
  const required = issues ? [...assignmentTools, 'list_issues', 'read_issue', 'submit_issue'] : assignmentTools;
  const rows = await q<Grant & {
    id: string; sponsor: string; name: string; scopes: string[]; api: boolean;
  }>(`SELECT a.id, a.user_id AS sponsor, coalesce(a.label, cl.client_name,
             CASE WHEN a.client_id='set-content' THEN 'Content API' ELSE 'MCP agent' END) AS name,
             a.policy, a.allowed_tools, a.review_tools,
             ARRAY(SELECT g.scope FROM agent_assignment_grants g
               WHERE g.agent_id=a.id AND g.space_id=a.space_id AND g.user_id=a.user_id
                 AND g.expires_at>now() AND (m.role='owner' OR coalesce((m.access_rules->>'mcpUse')::boolean,true))) AS scopes,
             (a.api_id IS NOT NULL AND a.api_expires_at>now() AND a.api_session_version=u.session_version
               AND NOT EXISTS (SELECT 1 FROM revoked_sessions r WHERE r.session_id=a.api_session AND r.expires_at>now())
               AND (m.role='owner' OR coalesce((m.access_rules->>'contentApi')::boolean,true))
               AND 'tools:call'=ANY(a.api_scopes) AND a.api_tools @> $3::text[]) AS api
      FROM workspace_agents a JOIN memberships m USING(space_id,user_id) JOIN users u ON u.id=a.user_id
      LEFT JOIN mcp_clients cl ON cl.client_id=a.client_id
      WHERE a.space_id=$1 AND ($2::uuid IS NULL OR a.id=$2) AND a.revoked_at IS NULL
        AND a.policy='granted' AND a.client_id<>'set-background' AND m.role IN ('owner','editor')
      ORDER BY name,a.installed_at,a.id`, [spaceId, id ?? null, required]);
  return rows.flatMap(row => {
    if (issues && (!allowed(row,'read_issue',true) || !allowed(row,'list_issues',true) ||
      !allowed(row,'submit_issue',false))) return [];
    const channels = [];
    if (config.mcpEnabled && row.scopes.some(scope => acceptsMcpWork(row, scope) &&
        (!issues || scope.split(' ').includes('mcp:write')))) channels.push('mcp');
    if (row.api && permitsHandoff(row)) channels.push('api');
    return channels.length ? [{ id: row.id, sponsor: row.sponsor, name: row.name, policy: row.policy, channels }] : [];
  });
}

type Preference = {
  pickup_id: string | null; pickup_seen_at: Date | null;
  pickup_mode?: string; pickup_provider?: string | null;
};

export function permitsPickup(agent: Grant, scope: string) {
  return acceptsMcpWork(agent, scope) && allowed(agent, 'get_agent_permissions', true);
}

// This ID binds a new assignment to the exact opt-in the sender saw. It is
// not a credential. An old browser tab cannot enqueue work after off/on.
export function pickupState(row: Preference, provider?: ProviderChoice | null) {
  if (!row.pickup_id) return null;
  if (row.pickup_mode === 'set') return {
    id: row.pickup_id, mode: 'set' as const, listening: false,
    provider: provider && provider.id === row.pickup_provider ? provider.label : null,
    review: !!row.pickup_provider && provider?.id !== row.pickup_provider,
  };
  return {
    id: row.pickup_id,
    listening: !!row.pickup_seen_at && +row.pickup_seen_at > Date.now() - 45_000,
  };
}

const providerOptions = z.object({ providerConfirmation: z.string().regex(/^[a-f0-9]{64}$/).optional() }).strict();
export const backgroundOptions = providerOptions.extend({ first: firstRequest.optional() });
export const pickupOptions = z.union([
  z.object({ enabled: z.boolean() }).strict(), // Original listener clients.
  providerOptions.extend({ enabled: z.literal(true), mode: z.literal('set'), previous: z.string().uuid().nullable() }),
  z.object({ enabled: z.boolean(), mode: z.literal('client'), previous: z.string().uuid().nullable() }).strict(),
]);

// A retry may rediscover an existing installation. It cannot resume a paused
// agent, change the provider or override an owner's restrictions.
export async function connectBackground(spaceId: string, userId: string, providerConfirmation?: string, first?: FirstTask) {
  if (providerConfirmation) await checkDestination(spaceId, userId, providerConfirmation);
  return tx(async db => {
    const { rows: [created] } = await db.query(
      `INSERT INTO workspace_agents(space_id,user_id,client_id,pickup_id,pickup_mode,pickup_provider)
       VALUES ($1,$2,'set-background',gen_random_uuid(),'set',$3) ON CONFLICT DO NOTHING
       RETURNING id,pickup_id,policy,allowed_tools,review_tools`,
      [spaceId, userId, providerConfirmation]);
    if (created) {
      await db.query(`INSERT INTO agent_events(space_id,user_id,agent,action) VALUES($1,$2,$3,$4)`,
        [spaceId, userId, created.id, providerConfirmation ? 'background_ai_enabled' : 'background_enabled']);
      if (first) await queueFirstTask(db, spaceId, userId, created, first);
      return { id: created.id, requestId: first?.requestId };
    }
    const { rows: [prior] } = await db.query(
      `SELECT id FROM workspace_agents WHERE space_id=$1 AND user_id=$2
       AND client_id='set-background' AND revoked_at IS NULL`, [spaceId, userId]);
    if (!prior) fail('Refresh connections and try again.');
    if (first) await queueFirstTask(db, spaceId, userId, prior, first);
    return { id: prior.id, requestId: first?.requestId };
  });
}

export async function setPickup(spaceId: string, userId: string, installation: string, options: z.infer<typeof pickupOptions>,
  installationDb?: PoolClient) {
  const { enabled } = options;
  const mode = 'mode' in options ? options.mode : 'client';
  const provider = 'providerConfirmation' in options && options.providerConfirmation
    ? (await checkDestination(spaceId, userId, options.providerConfirmation)).info : null;
  const save = async (db: PoolClient) => {
    const { rows: [agent] } = await db.query(
      `SELECT policy, client_id, allowed_tools, review_tools, pickup_id, pickup_seen_at, pickup_mode, pickup_provider
       FROM workspace_agents WHERE space_id=$1 AND user_id=$2 AND id=$3 AND revoked_at IS NULL FOR UPDATE`,
      [spaceId, userId, installation]);
    if (!agent) fail('Connection not found.', 404);
    if (enabled) {
      const grants = await db.query(
        `SELECT scope FROM agent_assignment_grants WHERE space_id=$1 AND user_id=$2 AND agent_id=$3
         AND (expires_at IS NULL OR expires_at>now())`, [spaceId, userId, installation]);
      if (!grants.rows.some(g => permitsPickup(agent, g.scope)) || (agent.client_id === 'set-background' && mode !== 'set'))
        fail('Pickup needs Read and reply access, permission checks and the assignment tools.', 403);
    }
    const same = agent.pickup_mode === mode && agent.pickup_provider === (provider?.id ?? null);
    if (!!agent.pickup_id === enabled && (!enabled || same)) return pickupState(agent, provider);
    if (('previous' in options && options.previous !== agent.pickup_id) || (enabled && agent.pickup_id && !('previous' in options)))
      fail('Pickup settings changed. Refresh the connection.', 409);
    const { rows: [saved] } = await db.query(
      `UPDATE workspace_agents SET pickup_id=CASE WHEN $2 THEN gen_random_uuid() END, pickup_seen_at=NULL,
       pickup_mode=CASE WHEN $2 THEN $3 ELSE pickup_mode END, pickup_provider=$4
       WHERE id=$1 RETURNING pickup_id, pickup_seen_at, pickup_mode, pickup_provider`,
      [installation, enabled, mode, provider?.id]);
    const action = !enabled ? 'pickup_disabled' : mode === 'client' ? 'pickup_enabled'
      : provider ? 'background_ai_enabled' : 'background_enabled';
    await db.query('INSERT INTO agent_events(space_id,user_id,agent,action) VALUES($1,$2,$3,$4)',
      [spaceId, userId, installation, action]);
    return pickupState(saved, provider);
  };
  return installationDb ? save(installationDb) : tx(save);
}

const versioned = z.object({ version: z.number().int().positive() }).strict();
export const queueOptions = z.union([
  versioned.extend({ pickupId: z.string().uuid() }),
  versioned.extend({ enableInSet: z.literal(true), previous: z.string().uuid().nullable() }),
]);

// Recheck this condition under lock. An idle desktop listener may have
// reconnected or claimed the assignment since the member opened the reply.
export const waitingForSetup = `w.state='pending' AND NOT w.background_run AND w.picked_at IS NULL
  AND a.client_id<>'set-background' AND coalesce(w.detail->'sources','[]'::jsonb)='[]'::jsonb
  AND NOT (w.detail ?| ARRAY['questionSources','searchIn','sourceWatch','watchOnPickup','draftOnPickup','pinOnPickup'])
  AND (a.pickup_id IS NULL OR (a.pickup_mode='client' AND a.pickup_id=w.pickup_id
    AND (a.pickup_seen_at IS NULL OR a.pickup_seen_at<=now()-interval '45 seconds')))`;

// Match the whole built-in request. Free text, even one extra word, needs
// its own provider review or the existing manual handoff.
export function canEnableForTask(agent: Grant, instructions: string) {
  const plan = backgroundPlan({ instructions });
  return !!plan.shortcut && plan.tools.every(tool => allowed(agent, tool, true));
}

// An explicit member action can queue one pending handoff. Keep its original
// source versions, history and deadline. Never migrate the rest of the inbox.
export async function queuePickup(spaceId: string, userId: string, installation: string, workId: string,
  request: z.infer<typeof queueOptions>) {
  return tx(async db => {
    const { rows: [row] } = await db.query(
      `SELECT a.policy, a.allowed_tools, a.review_tools, a.pickup_id, a.pickup_mode, a.pickup_provider, w.state, w.version, w.detail,
              w.pickup_id=a.pickup_id AS queued, ${waitingForSetup} AS eligible,
              (SELECT array_agg(t.scope) FROM agent_assignment_grants t WHERE t.agent_id=a.id AND t.space_id=$1
               AND t.user_id=$2 AND (t.expires_at IS NULL OR t.expires_at>now())) AS grants
       FROM workspace_agents a JOIN agent_work w ON w.agent=a.id AND w.space_id=a.space_id
       WHERE a.space_id=$1 AND a.user_id=$2 AND a.id=$3 AND a.revoked_at IS NULL AND w.id=$4
         AND w.sponsor=$2 AND w.recipient=$2 AND w.creator IS NULL AND w.kind='handoff' FOR UPDATE OF a,w`,
      [spaceId, userId, installation, workId]);
    if (!row) fail('Assignment not found.', 404);
    const refs = row.detail.questionSources ? questionSources.parse(row.detail.questionSources) : [];
    if (!row.grants?.some((scope: string) => permitsPickup(row, scope) &&
        questionTools(refs).every(name => allowed(row, name, true)))) fail('Check agent access before queueing.', 403);
    if ('pickupId' in request) {
      if (row.pickup_id !== request.pickupId) fail('Pickup settings changed. Refresh the assignment.', 409);
      if (row.queued) return { ok: true };
    }
    if (row.state !== 'pending' || row.version !== request.version || row.detail.sources?.length)
      fail('Review the latest assignment before queueing.', 409);
    let pickupId: string;
    if ('enableInSet' in request) {
      if (!row.eligible || row.pickup_id !== request.previous || !canEnableForTask(row, row.detail.instructions))
        fail('Check the latest pickup settings and assignment.', 409);
      // Both the opt-in and the queue entry commit together. No provider,
      // watch, draft or second assignment can be selected by this action.
      await backgroundAccess(spaceId, userId, { ...row, pickup_provider: null }, row.detail);
      const saved = await setPickup(spaceId, userId, installation, {
        enabled: true, mode: 'set', previous: request.previous,
      }, db);
      if (!saved?.id) fail('Could not enable background replies.', 409);
      pickupId = saved.id;
    } else {
      if (row.detail.searchIn && row.pickup_mode !== 'set') fail('Choose Run in SET to retry this search.', 409);
      if (row.pickup_mode === 'set') await backgroundAccess(spaceId, userId, row, row.detail);
      pickupId = request.pickupId;
    }
    await db.query('UPDATE agent_work SET pickup_id=$2, version=version+1, updated_at=now(), background_run=false, picked_at=NULL WHERE id=$1',
      [workId, pickupId]);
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
     WHERE space_id=$1 AND user_id=$2 AND id=$3 AND pickup_id IS NOT NULL AND pickup_mode='client' AND policy='granted'
       AND revoked_at IS NULL RETURNING pickup_id`, params);
  if (!current) return { ...target, enabled: false, items: [] };
  const items = await q(
    `SELECT id, version FROM agent_work
     WHERE space_id=$1 AND sponsor=$2 AND recipient=$2 AND agent=$3 AND pickup_id=$4
       AND creator IS NULL AND kind='handoff' AND state='pending' AND NOT (detail ? 'searchIn')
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

// Only the server can supply learning results. The saved URL is a comparison
// value. Never render it without freshly resolving the member's current step.
export const learningResult = z.object({ tool: z.literal('get_next_learning_step'), stepUrl: z.string().nullable() }).strict();

// One lookup for the open assignment or the visible history. Resolve the
// approved title and edition again on every read. Omit stale IDs and URLs.
export async function resolveResults(spaceId: string, userId: string, rows: { id: string; results?: unknown; backgroundRun?: boolean }[]) {
  const parsed = rows.map(row => ({ id: row.id, links: resultLinks.safeParse(row.results).data ??
    (row.backgroundRun ? learningResult.safeParse(row.results).data : undefined) }));
  const current = parsed.some(({ links }) => links?.tool === 'get_next_learning_step' && links.stepUrl)
    ? await nextLearningStep({}, { spaceId, userId }).catch(() => null) : null;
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
    : links?.tool === 'get_next_learning_step'
      ? { tool: links.tool, current: current?.step?.url === links.stepUrl ? current : null }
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
       AND a.pickup_mode='client' AND t.id=$4 AND t.status='active' AND w.id=$5 AND w.kind='handoff' AND w.state='pending'
       AND w.sponsor=$2 AND w.recipient=$2 AND w.creator IS NULL FOR SHARE OF a,t`,
    [c.spaceId, c.userId, agent.id, agent.tokenId, workId]);
  if (!grant || !permitsPickup(grant, grant.scope))
    fail('Automatic pickup is unavailable for this assignment.', 403);
}
