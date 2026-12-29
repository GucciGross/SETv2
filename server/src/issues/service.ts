import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { pool, q } from '../db.js';
import { bus } from '../lib/events.js';
import { presentedSession } from '../auth/session.js';
import { actor, audit, checkAgent, fail, hash, id, tx, version, type Ctx } from '../operations/core.js';
import { requireNamedAction } from '../operations/surfaceAccess.js';
import { handoffAgents } from '../operations/pickup.js';
import { issueHandoff } from '../operations/work.js';
import { recordSurfaceChange } from '../operations/surfaceEvents.js';
import {
  differences,
  document,
  empty,
  receipt,
  revise,
  state,
  type Command,
  type Event,
  type Issue,
} from './model.js';
import { checkSources, inspectSources, sourceStatus } from './sources.js';

const person = z.object({ id, name: z.string() }).strict();
export const choices = z
  .object({ people: z.array(person), agents: z.array(person.extend({ sponsor: id })) })
  .strict();
export async function options(c: Ctx) {
  if (actor(c) || !c.personal) fail('Choose assignees from a personal session.', 403);
  const people = await q(
    `SELECT u.id,u.name FROM memberships m JOIN users u ON u.id=m.user_id
    WHERE m.space_id=$1 AND m.role IN ('editor','owner') ORDER BY u.name,u.id`,
    [c.spaceId],
  );
  const agents = (await handoffAgents(c.spaceId, undefined, true)).map(({ id, name, sponsor }) => ({
    id,
    name,
    sponsor,
  }));
  return { people, agents };
}

export const summary = document.omit({ description: true, outcome: true }).extend({
  id,
  version,
  updatedAt: z.string().datetime(),
  blockedBy: z.array(id),
  assigneeName: z.string().nullable(),
  handoffState: z.string().nullable(),
  decision: z.enum(['accepted', 'rejected']).nullable(),
});
export const detail = z
  .object({
    issue: summary.extend({
      description: z.string(),
      outcome: document.shape.outcome,
      createdBy: id,
      createdAt: z.string().datetime(),
      handoffId: id.nullable(),
    }),
    sources: z.array(sourceStatus),
    evidence: z.array(sourceStatus),
    history: z.array(receipt),
    nextOffset: z.number().nullable(),
  })
  .strict();
const projection = `i.id,i.version,i.updated_at AS "updatedAt",w.state AS "handoffState",
  (CASE WHEN i.data->'assignee'->>'kind'='agent' THEN coalesce(a.label,c.client_name,'Content API') ELSE u.name END) AS "assigneeName",
  ARRAY(SELECT x.id FROM workspace_issues x WHERE x.space_id=i.space_id AND x.data->>'state'<>'done'
    AND i.data->'blockers' ? x.id::text ORDER BY x.id) AS "blockedBy"`;
const joins = `workspace_issues i
  LEFT JOIN memberships m ON m.space_id=i.space_id AND m.user_id=(i.data->'assignee'->>'id')::uuid
  LEFT JOIN users u ON m.user_id=u.id
  LEFT JOIN workspace_agents a ON a.space_id=i.space_id AND a.id=(i.data->'assignee'->>'id')::uuid
  LEFT JOIN mcp_clients c ON c.client_id=a.client_id
  LEFT JOIN agent_work w ON w.space_id=i.space_id AND w.id=i.handoff_id`;
const logColumns = `event_id AS "eventId",issue_id AS "issueId",version,request_id AS "requestId",
  user_id AS "userId",agent_id AS "agentId",created_at AS "createdAt",action,message,changes`;
const unpack = ({ data, ...meta }: { data: Issue; version: number }) => ({
  ...meta,
  ...data,
  decision: data.outcome?.decision ?? null,
});
export const filters = z
  .object({
    state: state.optional(),
    project: z.string().max(100).optional(),
    label: z.string().max(48).optional(),
    mine: z.boolean().default(false),
    query: z.string().max(200).default(''),
    offset: z.number().int().min(0).max(1000000).default(0),
  })
  .strict();

export async function list(c: Ctx, f: z.output<typeof filters>) {
  const a = actor(c);
  const rows = await q(
    `SELECT ${projection},i.data - 'description' - 'outcome' AS data,
      i.data#>>'{outcome,decision}' AS decision FROM ${joins} WHERE i.space_id=$1
    AND ($2::text IS NULL OR i.data->>'state'=$2) AND ($3::text IS NULL OR i.data->>'project'=$3)
    AND ($4::text IS NULL OR i.data->'labels' ? $4) AND ($5::jsonb IS NULL OR i.data->'assignee'=$5)
    AND ($6='' OR strpos(lower(concat_ws(' ',i.data->>'title',i.data->>'description',i.data->>'labels',
      i.data->>'project',i.data->>'milestone')),lower($6))>0)
    ORDER BY i.updated_at DESC,i.id LIMIT 51 OFFSET $7`,
    [
      c.spaceId,
      f.state,
      f.project,
      f.label,
      f.mine ? { kind: a ? 'agent' : 'person', id: a?.id ?? c.userId } : null,
      f.query.trim(),
      f.offset,
    ],
  );
  return {
    issues: rows.slice(0, 50).map(({ data, ...meta }) => ({ ...data, ...meta })),
    nextOffset: rows.length > 50 ? f.offset + 50 : null,
  };
}

export async function assignedIssues(space: string, user: string) {
  return q(
    `SELECT id,version,data->>'title' AS title,data->>'state' AS state,data->>'due' AS due,
      data->>'priority' AS priority FROM workspace_issues WHERE space_id=$1
      AND data->'assignee'->>'kind'='person' AND data->'assignee'->>'id'=$2 AND data->>'state'<>'done'
      ORDER BY data->>'due' NULLS LAST, updated_at DESC,id LIMIT 50`,
    [space, user],
  );
}

export async function read(c: Ctx, issue: string, skip: number) {
  const rows = await q(
    `SELECT ${projection},i.data,i.created_at AS "createdAt",i.created_by AS "createdBy",CASE WHEN
      (w.recipient=$3 AND ($4::uuid IS NULL OR w.agent=$4)) OR (w.sponsor=$3 AND ($4 IS NULL OR w.creator=$4))
      THEN w.id END AS "handoffId"
    FROM ${joins} WHERE i.space_id=$1 AND i.id=$2`,
    [c.spaceId, issue, c.userId, actor(c)?.id],
  );
  if (!rows.length) fail('Issue unavailable in this workspace.', 404);
  const item = unpack(rows[0]);
  const history = await q(
    `SELECT ${logColumns} FROM issue_log
    WHERE space_id=$1 AND issue_id=$2 AND version<=$3 ORDER BY version DESC LIMIT 51 OFFSET $4`,
    [c.spaceId, issue, item.version, skip],
  );
  const sources = await inspectSources(pool, c, item.sources);
  const evidence = await inspectSources(pool, c, item.outcome?.evidence ?? []);
  return {
    issue: item,
    sources,
    evidence,
    history: history.slice(0, 50),
    nextOffset: history.length > 50 ? skip + 50 : null,
  };
}

async function dependencies(db: PoolClient, space: string, issue: string, ids: string[], completing: boolean) {
  if (!ids.length) return;
  const { rows } = await db.query(
    `WITH RECURSIVE chain(id) AS (
      SELECT id FROM workspace_issues WHERE space_id=$1 AND id=ANY($2::uuid[])
      UNION
      SELECT child::uuid FROM chain JOIN workspace_issues i ON i.space_id=$1 AND i.id=chain.id,
        LATERAL jsonb_array_elements_text(i.data->'blockers') AS edge(child)
    ) SELECT i.id,i.data->>'state' AS state FROM workspace_issues i
      WHERE i.space_id=$1 AND i.id IN (SELECT id FROM chain)`,
    [space, ids],
  );
  if (ids.includes(issue) || rows.some((r) => r.id === issue)) fail('This dependency would form a cycle.', 422);
  if (ids.some((id) => !rows.some((r) => r.id === id))) fail('Choose blockers from this workspace.', 422);
  if (completing && rows.some((r) => r.state !== 'done'))
    fail('Resolve the outstanding blockers before completing this issue.');
}

async function assign(
  db: PoolClient,
  c: Ctx,
  issue: string,
  next: Issue,
  previous: string | null,
  request: string,
  version: number,
) {
  const sender = actor(c);
  if (sender ? sender.tool !== 'handoff_issue' || !!previous : !c.personal)
    fail('Only a member can reassign work.', 403);
  if (previous) {
    const {
      rows: [w],
    } = await db.query('SELECT sponsor,state FROM agent_work WHERE space_id=$1 AND id=$2 FOR UPDATE', [
      c.spaceId,
      previous,
    ]);
    if (w && ['pending', 'accepted', 'running'].includes(w.state)) {
      if (w.sponsor !== c.userId) fail('Ask the sender to cancel the current handoff before reassigning.', 403);
      await db.query("UPDATE agent_work SET state='cancelled',version=version+1,updated_at=now() WHERE id=$1", [
        previous,
      ]);
      await audit(db, c, 'cancelled', previous, 'Issue reassigned.');
    }
  }
  const assignee = next.assignee;
  if (!assignee) return null;
  if (assignee.kind === 'person') {
    const { rowCount } = await db.query(
      `SELECT 1 FROM memberships WHERE space_id=$1 AND user_id=$2
      AND role IN ('editor','owner') FOR SHARE`,
      [c.spaceId, assignee.id],
    );
    if (!rowCount) fail('Choose an active editor or owner.', 422);
    return null;
  }
  const [target] = await handoffAgents(c.spaceId, assignee.id, true);
  if (!target) fail('Choose a connection that can read issues, receive handoffs and submit results.', 422);
  const due = next.due ? next.due + 'T23:59:59Z' : null;
  const handoff = await issueHandoff(db, c, issue, version, next.title, target.sponsor, target.id, due, request);
  return handoff.id as string;
}

async function finishAssignment(db: PoolClient, c: Ctx, work: string | null, summary: string) {
  const agent = actor(c);
  if (!agent || !work) fail('No matching handoff. Ask a member to assign this issue again.');
  const {
    rows: [w],
  } = await db.query(
    `SELECT state FROM agent_work
    WHERE space_id=$1 AND id=$2 AND agent=$3 AND recipient=$4 AND kind='handoff' FOR UPDATE`,
    [c.spaceId, work, agent.id, c.userId],
  );
  if (!w || !['accepted', 'running', 'completed'].includes(w.state))
    fail('Accept the linked handoff before submitting your result.');
  if (w.state !== 'completed') {
    await db.query("UPDATE agent_work SET state='completed',version=version+1,updated_at=now() WHERE id=$1", [
      work,
    ]);
    await audit(db, c, 'completed', work, summary);
  }
}

export async function mutate(c: Ctx, cmd: Command) {
  const a = actor(c);
  if (!c.personal && !a) fail('Use your own session or an authorized connection.', 403);
  if (a && cmd.kind === 'decision') fail('A member must review the submitted result.', 403);
  if (cmd.kind === 'decision' && (!c.request || presentedSession(c.request)?.userId !== c.userId))
    fail('Review this issue in a personal session.', 403);
  if (a && cmd.kind !== 'handed_off') await checkAgent(c, a.id, a.tokenId, a.tool, false, a.apiId);
  const fingerprint = hash({ cmd, agent: a?.id });
  const result = await tx(async (db) => {
    // Serialize short issue writes per workspace. This covers the whole
    // dependency graph and keeps request deduplication atomic with dispatch.
    await db.query("SELECT pg_advisory_xact_lock(hashtextextended('issues:'||$1::text,0))", [c.spaceId]);
    const {
      rows: [member],
    } = await db.query(`SELECT role FROM memberships WHERE space_id=$1 AND user_id=$2 FOR SHARE`, [
      c.spaceId,
      c.userId,
    ]);
    if (!member || member.role !== c.role || member.role === 'viewer') fail('Editor access required.', 403);
    if (cmd.kind === 'handed_off') {
      const reads = cmd.assignee.kind === 'agent' ? ['read_issue', 'list_workspace_agents'] : ['read_issue'];
      await requireNamedAction(db, c, a, 'handoff_issue', reads, ['update_issue', 'create_handoff']);
    }
    const {
      rows: [prior],
    } = await db.query(
      `SELECT fingerprint,${logColumns} FROM issue_log
      WHERE space_id=$1 AND user_id=$2 AND request_id=$3`,
      [c.spaceId, c.userId, cmd.requestId],
    );
    if (prior) {
      if (prior.fingerprint !== fingerprint) fail('This request ID already identifies a different change.');
      const { fingerprint: _, ...event } = prior;
      return { event, replayed: true };
    }
    const issue = cmd.kind === 'created' ? randomUUID() : cmd.issueId;
    let live = empty(),
      original = live,
      previous: string | null = null,
      number = 1;
    if (cmd.kind !== 'created') {
      const {
        rows: [record],
      } = await db.query(
        `SELECT version,data,handoff_id FROM workspace_issues
        WHERE space_id=$1 AND id=$2 FOR UPDATE`,
        [c.spaceId, issue],
      );
      if (!record) fail('Issue unavailable in this workspace.', 404);
      live = record.data;
      original = live;
      previous = record.handoff_id;
      number = record.version + 1;
      if ('version' in cmd && cmd.version !== record.version) {
        if (cmd.kind !== 'edited')
          fail('This issue changed. Read the latest version before submitting or deciding.');
        const {
          rows: [old],
        } = await db.query(
          `SELECT snapshot FROM issue_log
          WHERE space_id=$1 AND issue_id=$2 AND version=$3`,
          [c.spaceId, issue, cmd.version],
        );
        if (!old) fail('Unknown issue version.');
        original = old.snapshot;
      }
    }
    const action: Event['action'] =
      cmd.kind === 'decision' ? (cmd.decision === 'accept' ? 'accepted' : 'rejected') :
        cmd.kind === 'handed_off' ? 'edited' : cmd.kind;
    let next: Issue = live;
    let message = '';
    if (cmd.kind === 'created' || cmd.kind === 'edited') {
      const fields = cmd.kind === 'created' ? cmd.fields : cmd.changes;
      if (cmd.kind === 'created' && fields.state === 'done')
        fail('Create the issue before recording an outcome.', 400);
      next = revise(original, live, fields, !!a);
      if (fields.sources || next.state === 'done') await checkSources(db, c, next.sources);
    } else if (cmd.kind === 'handed_off') {
      if (!a || (cmd.assignee.kind === 'agent' && cmd.assignee.id === a.id))
        fail('Choose another connection or an editor.', 403);
      if (live.assignee || previous || live.outcome || !['backlog','active'].includes(live.state))
        fail('Choose an open, unassigned issue. A member must review any reassignment.');
      const origin = await db.query(
        `SELECT 1 FROM issue_log l WHERE l.space_id=$1 AND l.issue_id=$2 AND l.version=1
           AND l.user_id=$3 AND l.agent_id=$4 AND NOT EXISTS(
             SELECT 1 FROM issue_log h WHERE h.space_id=l.space_id AND h.issue_id=l.issue_id
               AND h.snapshot->'assignee'->>'id' IS NOT NULL)`, [c.spaceId,issue,c.userId,a.id],
      );
      if (!origin.rowCount) fail('Only hand over issues this connection created and nobody has assigned.', 403);
      await checkSources(db,c,live.sources);
      next = { ...live, assignee: cmd.assignee };
    } else if (cmd.kind === 'commented') {
      message = cmd.message;
    } else if (cmd.kind === 'submitted') {
      if (live.state === 'review' || live.state === 'done') fail('This issue already has a result.');
      if (
        a
          ? live.assignee?.kind !== 'agent' || live.assignee.id !== a.id
          : live.assignee && (live.assignee.kind !== 'person' || live.assignee.id !== c.userId)
      )
        fail('Only the assignee can submit this result.', 403);
      await checkSources(db, c, [...live.sources, ...cmd.evidence]);
      if (a) await finishAssignment(db, c, previous, cmd.summary);
      else {
        const reviewer = await db.query(
          `SELECT 1 FROM memberships WHERE space_id=$1 AND user_id<>$2
           AND role IN ('editor','owner') LIMIT 1 FOR SHARE`,
          [c.spaceId, c.userId],
        );
        if (!reviewer.rowCount)
          fail('Review needs another editor or owner. Move this issue to Done to finish it yourself.');
      }
      next = {
        ...live,
        state: 'review',
        outcome: {
          summary: cmd.summary,
          evidence: cmd.evidence,
          userId: c.userId,
          agentId: a?.id ?? null,
          submittedAt: new Date().toISOString(),
          decision: null,
          reason: null,
        },
      };
    } else {
      if (!live.outcome || live.state !== 'review') fail('There is no result awaiting review.');
      if (!live.outcome.agentId && live.outcome.userId === c.userId)
        fail('Another member must review your result.', 403);
      if (cmd.decision === 'accept') await checkSources(db, c, [...live.sources, ...live.outcome.evidence]);
      else if (live.outcome.agentId && previous) {
        // Reopen only the original manual handoff. Keep the reason behind read_issue
        // and require a fresh acceptance. Never opt a listener into a new run.
        const reopened = await db.query(
          `UPDATE agent_work SET state='pending',version=version+1,updated_at=now()
           WHERE space_id=$1 AND id=$2 AND agent=$3 AND state='completed' AND kind='handoff'
             AND (creator IS NULL OR detail#>>'{issue,id}'=$4) AND pickup_id IS NULL AND NOT background_run AND picked_at IS NULL`,
          [c.spaceId, previous, live.outcome.agentId, issue],
        );
        if (reopened.rowCount)
          await audit(
            db,
            c,
            'changes_requested',
            previous,
            'Changes requested. Read issue ' + issue + ' at version ' + number + ' before accepting again.',
          );
      }
      message = cmd.reason;
      next = {
        ...live,
        state: cmd.decision === 'accept' ? 'done' : 'active',
        outcome: {
          ...live.outcome,
          decision: cmd.decision === 'accept' ? 'accepted' : 'rejected',
          reason: cmd.reason,
        },
      };
    }
    const changes = differences(live, next);
    if (cmd.kind === 'edited' && !Object.keys(changes).length)
      fail('No changes to save. Read the latest version.');
    if (cmd.kind !== 'commented')
      await dependencies(db, c.spaceId, issue, next.blockers, next.state === 'done' || next.state === 'review');
    const handoff = isDeepStrictEqual(next.assignee, live.assignee)
      ? previous
      : await assign(db, c, issue, next, previous, cmd.requestId, number);
    if (cmd.kind === 'created')
      await db.query(
        `INSERT INTO workspace_issues(space_id,id,created_by,data,handoff_id)
      VALUES($1,$2,$3,$4,$5)`,
        [c.spaceId, issue, c.userId, next, handoff],
      );
    else
      await db.query(
        `UPDATE workspace_issues SET version=$3,data=$4,handoff_id=$5,updated_at=clock_timestamp()
      WHERE space_id=$1 AND id=$2`,
        [c.spaceId, issue, number, next, handoff],
      );
    const {
      rows: [event],
    } = await db.query(
      `INSERT INTO issue_log(space_id,issue_id,version,user_id,agent_id,request_id,
       fingerprint,action,message,changes,snapshot) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       RETURNING ${logColumns}`,
      [c.spaceId, issue, number, c.userId, a?.id, cmd.requestId, fingerprint, action, message, changes, next],
    );
    await recordSurfaceChange(
      db,
      c.spaceId,
      'issue',
      issue,
      a?.id,
      number === 1 ? 'create' : 'edit',
      event.eventId,
    );
    return { event, replayed: false };
  });
  if (!result.replayed)
    bus.publish({
      spaceId: c.spaceId,
      type: 'issue_updated',
      payload: { id: result.event.issueId, version: result.event.version, eventId: result.event.eventId },
    });
  return result.event;
}
