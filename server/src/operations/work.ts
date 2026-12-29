import type { PoolClient } from 'pg';
import { notifyAgentUpdate } from '../team/agent-delivery.js';
import { z } from 'zod';
import { one, q } from '../db.js';
import { config } from '../config.js';
import { mcpActor } from '../mcp/actor.js';
import { acceptsMcpWork, handoffAgents, permitsPickup, resultLinks, verifyPickup, watchPickup } from './pickup.js';
import { questionSources, questionTools, bindQuestionSources, questionLinks } from '../mcp/question-sources.js';
import { getRole } from '../lib/http.js';
import { personalAssignment } from './assignment-mailbox.js';
import { backgroundAccess } from './background-access.js';
import { watchUpdates } from './watch-updates.js';
import { checkWatchRequest } from './result-watches.js';
import { searchIn } from './passages.js';
import { requireOpenTask, taskReference } from './task-context.js';
import { assertEdit } from '../spaces/resource-rules.js';
import { batch, restore } from './documents.js';
import {
  operation,
  actor,
  allowed,
  hash,
  id,
  offset,
  version,
  tx,
  audit,
  fail,
  checkAgent,
  type Ctx,
} from './core.js';

const rev = z.string().regex(/^[0-9a-f]{32}$/);
const references = z.array(z.object({ documentId: id, revision: rev }).strict()).max(30);
const target = z.discriminatedUnion('tool', [
  z
    .object({
      tool: z.literal('update_document'),
      arguments: z
        .object({
          documentId: id,
          body: z.object({ revision: rev, markdown: z.string().max(200000) }).strict(),
        })
        .strict(),
    })
    .strict(),
  z
    .object({
      tool: z.literal('bulk_update_documents'),
      arguments: batch.extend({ preview: z.literal(false) }),
    })
    .strict(),
  z.object({ tool: z.literal('restore_document_revision'), arguments: restore }).strict(),
  z
    .object({
      tool: z.literal('publish_course_edition'),
      arguments: z
        .object({ pathId: id, body: z.object({ digest: z.string().regex(/^[a-f0-9]{64}$/) }).strict() })
        .strict(),
    })
    .strict(),
  z
    .object({
      tool: z.literal('assign_course_edition'),
      arguments: z
        .object({
          pathId: id,
          editionId: id,
          body: z.object({ assignees: z.array(id).min(1).max(100) }).strict(),
        })
        .strict(),
    })
    .strict(),
  z
    .object({ tool: z.literal('send_training_reminders'), arguments: z.object({ ruleId: id }).strict() })
    .strict(),
]);
// Keep the owner's tool picker in sync with the permissions enforced below.
const common = { requestId: id, summary: z.string().trim().min(1).max(200) };
const access = `space_id=$1 AND ((sponsor=$2 AND ($3::uuid IS NULL OR creator=$3)) OR (recipient=$2 AND ($3::uuid IS NULL OR agent=$3)))`;
function params(c: Ctx) {
  return [c.spaceId, c.userId, actor(c)?.id ?? null];
}
async function checkRefs(c: Ctx, refs: z.infer<typeof references>) {
  if (!refs.length) return;
  const rows = await q(
    'SELECT id,md5(markdown) revision FROM pages WHERE space_id=$1 AND id=ANY($2::uuid[]) AND deleted_at IS NULL AND NOT is_template',
    [c.spaceId, refs.map((x) => x.documentId)],
  );
  if (!refs.every((x) => rows.some((p) => p.id === x.documentId && p.revision === x.revision)))
    fail('An attached document is unavailable or has changed.');
}
async function create(
  c: Ctx,
  a: { requestId: string; summary: string; pickupId?: string; watch?: true; repeatOf?: string; expectedTask?: z.infer<typeof taskReference> },
  kind: string,
  recipient: string,
  agent: string | null,
  due: string | null,
  detail: z.infer<typeof target> | {
    instructions: string; sources: z.infer<typeof references>; searchIn?: z.infer<typeof searchIn>; draftOnPickup?: string; watchOnPickup?: string; pinOnPickup?: true;
    questionSources?: z.infer<typeof questionSources>; questionVersions?: Record<string, string>;
    issue?: { id:string; version:number };
  },
  existingTransaction?: PoolClient,
) {
  const fingerprint = hash({ a, creator: actor(c)?.id, kind });
  const insert = async (db: PoolClient) => {
    const {
      rows: [work],
    } = await db.query(
      `INSERT INTO agent_work(space_id,sponsor,creator,token_id,kind,recipient,agent,due_at,detail,request_id,summary,fingerprint,api_id,pickup_id)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) ON CONFLICT DO NOTHING RETURNING id,state,version,due_at`,
      [
        ...params(c),
        actor(c)?.tokenId,
        kind,
        recipient,
        agent,
        due,
        JSON.stringify(detail),
        a.requestId,
        a.summary,
        fingerprint,
        actor(c)?.apiId,
        a.pickupId,
      ],
    );
    if (!work) {
      const {
        rows: [old],
      } = await db.query(
        'SELECT id,state,version,due_at FROM agent_work WHERE space_id=$1 AND sponsor=$2 AND request_id=$3 AND fingerprint=$4',
        [c.spaceId, c.userId, a.requestId, fingerprint],
      );
      return old ?? fail('Request ID already used.');
    }
    if (a.expectedTask) await requireOpenTask(db, c.spaceId, a.expectedTask);
    // Reuse only a completed personal request on the same installation. A
    // changed selection must never become a wider, ungrounded assignment.
    // Check after deduplication so a late retry still finds an accepted run.
    if (a.repeatOf && 'instructions' in detail) {
      const prior = await db.query(
        `SELECT 1 FROM agent_work w JOIN workspace_agents a ON a.id=w.agent
         WHERE ${personalAssignment} AND w.request_id=$3 AND w.agent=$4 AND w.state='completed'
           AND a.client_id IS NOT NULL AND NOT (w.detail ?| ARRAY['searchIn','sourceWatch'])
           AND coalesce(w.detail->'sources','[]'::jsonb)='[]'::jsonb
           AND (w.detail->'questionSources') IS NOT DISTINCT FROM $5::jsonb
           AND (w.detail->'questionVersions') IS NOT DISTINCT FROM $6::jsonb
           AND ($5::jsonb IS NULL OR w.detail->>'instructions'=$7)`,
        [c.spaceId, c.userId, a.repeatOf, agent, JSON.stringify(detail.questionSources) ?? null,
          JSON.stringify(detail.questionVersions) ?? null, detail.instructions]);
      if (!prior.rowCount) fail('The original request or its sources changed. Start a new assignment.', 409);
    }
    if (a.pickupId) {
      const { rows: [current] } = await db.query(
        `SELECT policy, allowed_tools, review_tools, pickup_mode, pickup_provider FROM workspace_agents
         WHERE id=$1 AND space_id=$2 AND user_id=$3 AND pickup_id=$4 AND revoked_at IS NULL
         FOR ${a.watch ? 'NO KEY UPDATE' : 'SHARE'}`,
        [agent, c.spaceId, c.userId, a.pickupId]);
      if (!current) fail('Pickup settings changed. Refresh the connection before assigning.', 409);
      if ('watchOnPickup' in detail && detail.watchOnPickup) {
        if (current.pickup_mode !== 'set' || !agent) fail('Choose Run in SET to watch this request.', 403);
        await checkWatchRequest(db, agent, a.pickupId, work.id, detail);
      }
      if ('draftOnPickup' in detail && detail.draftOnPickup && current.pickup_mode !== 'set')
        fail('Choose Run in SET to save a private draft.', 403);
      if ('searchIn' in detail && detail.searchIn && current.pickup_mode !== 'set')
        fail('Choose Run in SET to find passages.', 403);
      if (current.pickup_mode === 'set' && 'instructions' in detail)
        await backgroundAccess(c.spaceId, c.userId, current, detail);
    }
    // Only validate new requests. A retry must still find the original after approval
    // changes the page. A conflict rolls back both the work and any queued Slack card.
    if ('tool' in detail && detail.tool === 'update_document') {
      const { documentId, body } = detail.arguments;
      const { rows: [page] } = await db.query(
        `SELECT md5(markdown) AS revision FROM pages
         WHERE space_id=$1 AND id=$2 AND deleted_at IS NULL AND NOT is_template FOR SHARE`,
        [c.spaceId, documentId],
      );
      if (!page) fail('Document unavailable.', 404);
      if (page.revision !== body.revision)
        fail('Document changed. Read the latest revision before requesting approval.', 409);
    }
    await audit(db, c, kind + '_requested', work.id);
    return work;
  };
  return existingTransaction ? insert(existingTransaction) : tx(insert);
}

/** Issue assignment is a manual handoff. It never enables pickup, starts
 * a watch, sends a card or grants an installation any new read rights. */
export function issueHandoff(db: PoolClient, c: Ctx, issue: string, version: number, summary: string,
  recipient: string, agent: string, due: string | null, requestId: string) {
  const sender = actor(c);
  if (sender ? sender.tool !== 'handoff_issue' || sender.id === agent : !c.personal)
    fail('Use a member session or a scoped issue handoff.', 403);
  return create(c, { requestId, summary }, 'handoff', recipient, agent, due, {
    issue: { id:issue, version },
    instructions: 'Read issue ' + issue + ' in Work. Accept the handoff and submit the result with submit_issue for human review.',
    sources: [],
  }, db);
}
export async function readWork(c: Ctx, workId: string) {
  const work = await one(
    // Clients get typed source IDs, never the internal comparison data.
    `SELECT id,kind,summary,sponsor,creator,recipient,agent,state,version,
       (CASE WHEN detail ?| ARRAY['searchIn','sourceWatch'] OR detail#>>'{results,tool}'='prepare_my_tasks'
         THEN detail-'results' ELSE detail END)-'questionVersions'-'watchDiff'-'draftOnPickup'-'watchOnPickup'-'pinOnPickup'-'watchSkipped' AS detail,
       due_at,created_at,updated_at,picked_at AS "pickedAt",detail->'questionVersions' AS versions FROM agent_work WHERE ` +
      access +
      ' AND id=$4',
    [...params(c), workId],
  );
  if (!work) fail('Work item unavailable.', 404);
  const { versions, ...result } = work;
  if (work.pickedAt && work.state === 'accepted' && work.detail.questionSources && actor(c)?.tool === 'get_handoff_history') {
    const links = await questionLinks(c.spaceId, work.detail.questionSources, versions);
    result.sourcesCurrent = links.length === work.detail.questionSources.length &&
      links.every(link => !('unavailable' in link) && !('changed' in link && link.changed));
  }
  return result;
}
export async function inbox(c: Ctx, skip = 0) {
  return q(
    'SELECT id,kind,summary,state,version,due_at,due_at<now() overdue,creator,agent,recipient,sponsor,updated_at FROM agent_work WHERE ' +
      access +
      " AND state IN ('pending','accepted','running') ORDER BY due_at,id LIMIT 50 OFFSET $4",
    [...params(c), skip],
  );
}
// A sponsor's own assignments only. Filter before LIMIT so unrelated approvals,
// sent work and handoffs from other agents cannot displace the next assignment.
async function nextAssignment(c: Ctx, skip: number) {
  const installation = actor(c);
  if (!installation?.tokenId) fail('Use your SET MCP connection to find a direct assignment.', 403);
  if (skip) fail('Omit offset when requesting the next assignment.', 400);
  const items = await q(
    `SELECT id,summary,state,version,due_at,due_at<now() AS overdue
       FROM agent_work w
      WHERE space_id=$1 AND sponsor=$2 AND recipient=$2 AND agent=$3
        AND creator IS NULL AND kind='handoff' AND state IN ('pending','accepted','running')
        AND NOT w.background_run AND NOT (w.detail ? 'searchIn') AND NOT EXISTS (SELECT 1 FROM workspace_agents a
          WHERE a.id=w.agent AND a.pickup_id=w.pickup_id AND a.pickup_mode='set')
      ORDER BY (state='pending'),due_at NULLS LAST,created_at,id LIMIT 1`,
    [c.spaceId, c.userId, installation.id],
  );
  return {
    workspaceId: c.spaceId, installationId: installation.id, items,
    next: items.length ? { tool: 'get_handoff_history', arguments: { id: items[0].id } } : null,
  };
}

const states = ['accept', 'update', 'complete', 'decline', 'cancel'] as const;
const note = z.string().trim().min(1).max(2000);
export async function transition(
  c: Ctx,
  a: {
    id: string;
    version: number;
    action: (typeof states)[number];
    note: string;
    deliverables?: z.infer<typeof references>;
    automatic?: true;
    results?: z.infer<typeof resultLinks>;
  },
) {
  const work = await readWork(c, a.id);
  if (a.action !== 'complete' && a.deliverables)
    fail('Attach deliverables when completing the handoff.', 400);
  if (work.detail.searchIn && a.action !== 'cancel') fail('Only SET can handle this search.', 403);
  if (work.kind !== 'handoff' || work.version !== a.version) fail('Refresh the handoff before changing it.');
  if (a.results && (a.action !== 'complete' || !work.pickedAt || work.state !== 'accepted' ||
      !actor(c)?.tokenId || work.detail.questionSources || work.detail.sources?.length))
    fail('Only a picked-up shortcut can include result links.', 403);
  const sender = a.action === 'cancel';
  if (
    (sender ? work.sponsor : work.recipient) !== c.userId ||
    (actor(c) && actor(c)?.id !== (sender ? work.creator : work.agent))
  )
    fail('Wrong handoff participant.', 403);
  // Only a listener that actually claimed this version may report an
  // interruption after acceptance. Manual handoff transitions stay unchanged.
  const interrupted = a.automatic && a.action === 'decline' && work.pickedAt &&
    work.state === 'accepted' && actor(c)?.tokenId;
  if (a.automatic && a.action !== 'accept' && !interrupted) fail('No automatic pickup to stop.');
  const next = {
    accept: 'accepted',
    update: 'running',
    complete: 'completed',
    decline: 'declined',
    cancel: 'cancelled',
  }[a.action];
  if (
    !interrupted && !(
      work.state === 'pending'
        ? ['accept', 'decline', 'cancel']
        : work.state === 'accepted' || work.state === 'running'
          ? ['update', 'complete', 'cancel']
          : []
    ).includes(a.action)
  )
    fail('Invalid handoff transition.');
  await checkRefs(c, a.deliverables ?? []);
  const updated = await tx(async (db) => {
    const pickup = a.automatic && a.action === 'accept';
    if (pickup) await verifyPickup(db, c, a.id);
    const {
      rows: [result],
    } = await db.query(
      `UPDATE agent_work SET version=version+1,state=$3,updated_at=now(),detail=detail||$4::jsonb,
 picked_at=CASE WHEN $5 THEN now() ELSE picked_at END
 WHERE id=$1 AND version=$2 AND ($3='cancelled' OR (
   NOT (background_run AND state='accepted') AND NOT EXISTS (
     SELECT 1 FROM workspace_agents a WHERE a.id=agent_work.agent AND a.pickup_id=agent_work.pickup_id
       AND a.pickup_mode='set'))) RETURNING id,version,state`,
      [a.id, a.version, next, JSON.stringify({ deliverables: a.deliverables, results: a.results }), !!pickup],
    );
    if (!result) fail('Refresh the handoff.');
    await audit(db, c, next, a.id, a.note);
    return result;
  });
  if (work.sponsor === c.userId && actor(c)?.tokenId && (next === 'completed' || next === 'declined'))
    notifyAgentUpdate(c.spaceId, c.userId, a.id);
  return updated;
}
export const decision = { id, version, decision: z.enum(['approve', 'reject']) };
export async function decide(c: Ctx, a: z.infer<typeof decisionSchema>) {
  if (!c.personal || actor(c)) fail('Decisions require a signed human interaction.', 403);
  const w = await one(
    `SELECT * FROM agent_work WHERE space_id=$1 AND id=$2 AND recipient=$3 AND kind='approval'`,
    [c.spaceId, a.id, c.userId],
  );
  if (!w || w.version !== a.version || w.state !== 'pending' || +w.due_at <= Date.now())
    fail('Expired or already decided.');
  const action = target.parse(w.detail);
  const role = await getRole(w.sponsor, c.spaceId);
  if (!role || role === 'viewer' || w.sponsor !== c.userId) fail('Current membership required.', 403);
  const origin = { ...c, userId: w.sponsor, role, personal: false };
  const agent =
    w.creator && a.decision === 'approve'
      ? await checkAgent(origin, w.creator, w.token_id, action.tool, true,w.api_id)
      : null;
  const start = a.decision === 'reject' ? 'rejected' : 'running';
  await tx(async (db) => {
    const updated = await db.query(
      `UPDATE agent_work SET state=$3,version=version+1,updated_at=now() WHERE id=$1 AND version=$2 AND state='pending' AND due_at>now()`,
      [a.id, a.version, start],
    );
    if (!updated.rowCount) fail('Decision already recorded.');
    await audit(db, c, start === 'running' ? 'approved' : 'rejected', a.id);
  });
  if (start === 'rejected') return { state: start };
  let state = 'completed';
  try {
    const { callTool } = await import('../mcp/tools.js');
    const execute = async () => {
      if ('pathId' in action.arguments)
        await assertEdit(c.spaceId, c.userId, 'learning_paths', action.arguments.pathId, true);
      await callTool(action.tool, action.arguments, origin);
    };
    if (agent)
      await mcpActor.run(
        {
          spaceId: c.spaceId,
          userId: w.sponsor,
          id: agent.id,
          name: agent.name,
          tool: action.tool,
          tokenId: w.token_id,
          apiId: w.api_id,
        },
        execute,
      );
    else await execute();
  } catch {
    state = 'failed';
  }
  await tx(async (db) => {
    await db.query('UPDATE agent_work SET state=$2,version=version+1,updated_at=now() WHERE id=$1', [
      a.id,
      state,
    ]);
    await audit(db, c, state, a.id, action.tool);
  });
  return { state };
}
const decisionSchema = z.object(decision);
export const workTools = [
  operation(
    'get_agent_permissions',
    'Inspect effective tool restrictions and required decisions',
    'read',
    {},
    async (_, c) => {
      const a = actor(c);
      if (!a) return { role: c.role, transport: 'rest', personal: !!c.personal };
      if (a.apiId) return await one(`SELECT id,space_id AS "workspaceId",policy,allowed_tools,review_tools,api_scopes AS scopes,api_tools AS tools
        FROM workspace_agents WHERE id=$1 AND api_id=$2 AND space_id=$3 AND user_id=$4
        AND revoked_at IS NULL AND policy<>'paused' AND api_expires_at>now()`,[a.id,a.apiId,c.spaceId,c.userId]) ?? fail('Grant unavailable.',403);
      const grant = await one(
        `SELECT a.id,a.policy,a.allowed_tools,a.review_tools,t.scope,
        CASE WHEN a.pickup_id IS NOT NULL THEN a.pickup_mode END AS "pickupMode",
        a.pickup_id IS NOT NULL AND a.pickup_mode='client' AS "pickupEnabled"
 FROM workspace_agents a JOIN mcp_tokens t ON t.agent_id=a.id
 WHERE a.space_id=$1 AND a.user_id=$2 AND a.id=$3 AND t.id=$4 AND t.status='active'`,
        [c.spaceId, c.userId, a.id, a.tokenId],
      );
      return grant ?? fail('Grant unavailable.', 403);
    },
  ),

  operation('list_workspace_agents', 'Find workspace agent IDs for handoffs', 'editor', {issues:z.boolean().optional()}, async (f, c) => ({
    agents: (await handoffAgents(c.spaceId, undefined, f.issues)).map(agent => ({ ...agent, current: agent.id === actor(c)?.id })),
  }), 'List connections that can receive and answer a handoff. Use issues=true with read_issue to find eligible issue recipients. A grant does not mean the client is online.'),
  operation(
    'create_handoff',
    'Assign a tracked objective to an agent or person',
    'write',
    {
      ...common,
      recipientId: id,
      agentId: id.optional(),
      pickupId: id.optional().describe('Current pickup setting from your own Connections. Omit for manual pickup.'),
      expectedTask: taskReference.optional().describe('Personal session only. Require an open checkbox on this exact revision. Never changes the task.'),
      repeatOf: id.optional().describe('Personal session only. Original request ID on this connection. Source questions require the same instructions, sources and revisions.'),
      watch: z.literal(true).optional().describe('Personal session only. Watch a local passage search, task priorities or next lesson after the first reply.'),
      pinHome: z.literal(true).optional().describe('Personal session only. Pin this new watch to your Home when the first reply arrives.'),
      privateDraft: z.literal(true).optional().describe('Personal session and Run in SET only. Save a private copy of this reply. Never applies to watch updates.'),
      searchIn: searchIn.optional().describe('Personal Run in SET only. Search locally using the instructions as keywords. Never sends the query to a model.'),
      questionSources: questionSources.optional().describe('Personal source questions only. Require one connected agent with read access to all listed sources and permission to reply.'),
      requireMcpReply: z.literal(true).optional().describe('For a personal handoff to your own connected MCP agent. Verify it can read and answer the assignment.'),
      dueAt: z.string().datetime(),
      instructions: note,
      sources: references.default([]),
    },
    async (a, c) => {
      let selected = null;
      if (a.expectedTask) {
        const linked = a.questionSources?.length === 1 && a.questionSources[0].kind === 'page' &&
          a.questionSources[0].id.toLowerCase() === a.expectedTask.pageId.toLowerCase();
        if (!a.requireMcpReply || a.repeatOf || a.sources.length ||
            (a.searchIn ? a.questionSources || a.searchIn === 'notebooks' : !linked))
          fail('Choose a personal page search or a question about this task’s page.', 403);
      }
      if (a.repeatOf && (!a.requireMcpReply || a.searchIn || a.sources.length))
        fail('Reuse a personal request without adding attachments or a search.', 403);
      if (a.pinHome && !a.watch) fail('To pin this to Home, start a watch.', 400);
      if (a.watch && (!a.pickupId || !a.requireMcpReply || !c.personal || actor(c) || a.privateDraft || a.repeatOf))
        fail('Start a watch from a personal Run in SET request without a private draft.', 403);
      if (a.privateDraft && (!a.pickupId || !a.requireMcpReply || !c.personal || actor(c) ||
          !await getRole(c.userId, c.spaceId, 'drafts')))
        fail('Use your own SET session with access to private drafts and background pickup.', 403);
      if (a.searchIn && (!a.pickupId || !a.requireMcpReply || a.sources.length))
        fail('Choose a personal SET queue to search pages and notebooks.', 403);
      if (a.pickupId && (!a.requireMcpReply || a.sources.length))
        fail('Choose a personal assignment with no extra attachments for automatic pickup.', 403);
      if (a.questionSources && !a.requireMcpReply) fail('Source questions need a connected agent that can reply.', 403);
      if (a.requireMcpReply) {
        if (!config.mcpEnabled || !c.personal || actor(c) || !a.agentId || a.recipientId !== c.userId)
          fail('Choose one of your own MCP connections.', 403);
        const grant = await one(
          `SELECT a.client_id, a.policy, a.allowed_tools, a.review_tools, t.scope
           FROM workspace_agents a JOIN agent_assignment_grants t ON t.agent_id=a.id AND t.user_id=a.user_id AND t.space_id=a.space_id
           WHERE a.id=$1 AND a.user_id=$2 AND a.space_id=$3 AND a.revoked_at IS NULL
             AND (t.expires_at IS NULL OR t.expires_at>now())
             AND string_to_array(t.scope,' ') && ARRAY['mcp:reply','mcp:write']
             AND 'mcp:read'=ANY(string_to_array(t.scope,' '))`,
          [a.agentId, c.userId, c.spaceId]);
        if (!grant || !acceptsMcpWork(grant, grant.scope) || !await getRole(c.userId, c.spaceId, 'mcpUse'))
          fail('This agent can no longer receive and answer handoffs.', 403);
        if (a.pickupId && !permitsPickup(grant, grant.scope)) fail('Check pickup permissions before assigning.', 403);
        if (grant.client_id === 'set-background' && !a.pickupId) fail('Turn on background pickup before assigning.', 403);
        if (a.expectedTask && !allowed(grant, 'read_page', true))
          fail('The agent cannot read the task’s page.', 403);
        if (a.questionSources) {
          if (!questionTools(a.questionSources).every(name => allowed(grant, name, true)))
            fail('This agent can no longer read all the selected sources.', 403);
          selected = await bindQuestionSources(c.spaceId, a.questionSources);
          if (!selected)
            fail('A source is unavailable or no longer indexed. Check the sources before assigning.', 409);
        }
      }
      const recipientRole = await getRole(a.recipientId, c.spaceId);
      if (!recipientRole || recipientRole === 'viewer') fail('Unknown recipient.', 404);
      if (a.agentId && !a.requireMcpReply) {
        const [recipient] = await handoffAgents(c.spaceId, a.agentId);
        if (recipient?.sponsor !== a.recipientId)
          fail('This agent cannot receive and answer handoffs. Choose a connection from list_workspace_agents.', 404);
      }
      await checkRefs(c, a.sources);
      return create(c, a, 'handoff', a.recipientId, a.agentId ?? null, a.dueAt, {
        instructions: a.instructions,
        sources: a.sources,
        ...(a.searchIn && { searchIn: a.searchIn }),
        ...(a.privateDraft && { draftOnPickup: a.pickupId }),
        ...(a.watch && { watchOnPickup: a.pickupId, pinOnPickup: a.pinHome }),
        ...selected,
      });
    },
  ),
  ...states.map((action) =>
    operation(
      action + '_handoff',
      action + ' a handoff at its current version',
      'write',
      { id, version, note, deliverables: references.optional(),
        ...(action === 'complete' && { results: resultLinks.optional().describe('Automatic shortcuts only. Return page IDs from list_pages or link to My Tasks.') }),
        ...((action === 'accept' || action === 'decline') && {
          automatic: z.literal(true).optional().describe('Claim an auto_pickup item or report an interrupted automatic claim.'),
        }) },
      (a, c) => transition(c, {
        ...a, action, automatic: a.automatic === true ? true : undefined,
        results: a.results === undefined ? undefined : resultLinks.parse(a.results),
      }),
    ),
  ),
  operation(
    'get_agent_inbox',
    'Pending approvals, sent work and received handoffs',
    'read',
    {
      offset,
      view: z.enum(['next_assignment', 'auto_pickup', 'watch_updates']).optional().describe(
        'Preview the next assignment, poll as a listener, or read the latest change counts for this connection’s active SET watches. Omit offset.'),
      includeHistory: z.literal(true).optional().describe('Only with watch_updates. Include the last four changes since each watch started or resumed.'),
      installationId: id.optional().describe('Required for auto_pickup and watch_updates. Match the installation from get_agent_permissions.'),
    },
    async (a, c) => {
      if (a.view === 'watch_updates') {
        if (a.offset) fail('Omit offset for watch updates.', 400);
        return watchUpdates(c, a.installationId, a.includeHistory);
      }
      if (a.includeHistory) fail('Use includeHistory only with watch_updates.', 400);
      if (a.view === 'auto_pickup' && !a.offset) return watchPickup(c, a.installationId);
      if (a.view === 'auto_pickup' || a.installationId) fail('Use installationId only with auto_pickup or watch_updates. Omit offset.', 400);
      return a.view ? nextAssignment(c, a.offset) : { items: await inbox(c, a.offset) };
    },
  ),
  operation(
    'get_handoff_history',
    'Inspect a work item and chronological decisions',
    'read',
    { id, offset },
    async (a, c) => ({
      work: await readWork(c, a.id),
      events: await q(
        'SELECT id,user_id,agent,action,note,created_at FROM agent_events WHERE work_id=$1 ORDER BY id LIMIT 100 OFFSET $2',
        [a.id, a.offset],
      ),
    }),
  ),
  operation(
    'request_approval',
    'Submit a revision-bound change for your sponsor to decide',
    'write',
    { ...common, action: target },
    async (a, c) => {
      if (actor(c)) await checkAgent(c, actor(c)!.id, actor(c)?.tokenId, a.action.tool, true,actor(c)?.apiId);
      return create(
        c,
        a,
        'approval',
        c.userId,
        null,
        new Date(Date.now() + 15 * 60000).toISOString(),
        a.action,
      );
    },
  ),
  operation(
    'decide_approval',
    'Decide in a personal session. Agents must request a human decision.',
    'write',
    decision,
    (a, c) => decide(c, a),
  ),
  operation(
    'get_agent_audit',
    'Inspect workspace operations and actor history',
    'editor',
    { offset, agentId: id.optional() },
    async (a, c) => {
      if (c.role !== 'owner') fail('Owner required.', 403);
      return {
        events: await q(
          'SELECT id,user_id,agent,action,work_id,created_at FROM agent_events WHERE space_id=$1 AND ($2::uuid IS NULL OR agent=$2) ORDER BY id DESC LIMIT 100 OFFSET $3',
          [c.spaceId, a.agentId, a.offset],
        ),
        calls: await q(
          `SELECT l.tool,l.ok,l.created_at,l.agent_id agent FROM mcp_calls l WHERE l.space_id=$1 AND ($2::uuid IS NULL OR l.agent_id=$2) ORDER BY l.created_at DESC LIMIT 100 OFFSET $3`,
          [c.spaceId, a.agentId, a.offset],
        ),
      };
    },
  ),
];
