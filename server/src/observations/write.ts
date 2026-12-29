import type { PoolClient } from 'pg';
import { bus } from '../lib/events.js';
import { checkAgent, fail, hash, tx, type Ctx } from '../operations/core.js';
import { recordSurfaceChange } from '../operations/surfaceEvents.js';
import { caller, observationAgents, source } from './sources.js';
import { record, type Claim, type Command } from './model.js';
import { closeSuggestions } from './resolution.js';

type Head = {
  id: string;
  scope: 'workspace' | 'personal' | 'agent';
  agent_id: string | null;
  version: number;
  source_kind: 'note' | 'page';
  source_id: string;
  created_by: string;
  agent_author: string | null;
  data: Claim;
};

export function verify(data: Claim, markdown: string, now: number) {
  if (!markdown.includes(data.evidence)) fail('Select an exact passage from the current source.', 422);
  if (data.kind === 'instruction' && (!data.releaseId || data.statement !== data.evidence))
    fail('An instruction must quote its approved edition exactly. Save interpretations as insights.', 422);
  if (Date.parse(data.observedAt) > now + 60_000) fail('The observation time is in the future.', 422);
  if (data.expiresAt && Date.parse(data.expiresAt) <= Math.max(now, Date.parse(data.observedAt)))
    fail('Choose an expiry after the observation and the current time.', 422);
}

async function target(db: PoolClient, c: Ctx, cmd: Command) {
  const a = caller(c);
  if (cmd.action === 'retained') {
    if (a && cmd.scope !== 'agent') fail('An installation can retain observations only in its own scope.', 403);
    if (cmd.sourceKind === 'note' && cmd.scope === 'workspace')
      fail('Private notes cannot supply shared memory.', 403);
    if (cmd.agentId && cmd.scope !== 'agent')
      fail('Choose the agent scope before selecting an installation.', 422);
    const agentId = a?.id ?? cmd.agentId;
    if (
      cmd.scope === 'agent' &&
      (!agentId ||
        !(await observationAgents(db, c, cmd.sourceKind, cmd.sourceId)).some((r) => r.id === agentId))
    )
      fail('Choose an active connection with access to this source and memory.', 403);
    if (a && cmd.agentId && cmd.agentId !== a.id) fail('Use your own connection.', 403);
    return {
      scope: cmd.scope,
      source_id: cmd.sourceId,
      agent_id: agentId,
      version: 1,
      id: undefined,
      previous: undefined,
    };
  }
  const {
    rows: [row],
  } = await db.query<Head>(
    `SELECT o.*,v.agent_id AS agent_author,v.data FROM observations o
    JOIN observation_versions v ON v.space_id=o.space_id AND v.observation_id=o.id AND v.version=o.version
    WHERE o.space_id=$1 AND o.id=$2 AND o.source_kind=$3 AND o.removed_at IS NULL
      AND (o.scope='workspace' OR o.custodian=$4) AND ($5::uuid IS NULL OR o.agent_id=$5)
    FOR UPDATE OF o`,
    [c.spaceId, cmd.observationId, cmd.sourceKind, c.userId, a?.id],
  );
  if (!row) fail('This memory is unavailable.', 404);
  if (a && (!row.agent_author || row.agent_author !== a.id || cmd.action === 'forgotten'))
    fail('Only the member can change this record.', 403);
  if (row.scope === 'workspace' && row.created_by !== c.userId && c.role !== 'owner')
    fail('Ask the author or an owner to change shared memory.', 403);
  if (row.version !== cmd.version)
    fail('This memory changed. Read its latest version before making a correction.');
  return { ...row, version: row.version + 1, previous: row.data };
}

export async function mutate(c: Ctx, cmd: Command) {
  const a = caller(c);
  const proposalId = cmd.action === 'corrected' ? cmd.proposalId : undefined;
  if (a && proposalId) fail('Only the author or a workspace owner can accept a suggestion.', 403);
  if (a) await checkAgent(c, a.id, a.tokenId, a.tool, false, a.apiId);
  const fingerprint = hash([a?.id, cmd]);
  const saved = await tx(async (db) => {
    await db.query("SELECT pg_advisory_xact_lock(hashtextextended('memory:'||$1||':'||$2,0))", [
      c.spaceId,
      c.userId,
    ]);
    const {
      rows: [m],
    } = await db.query('SELECT role FROM memberships WHERE space_id=$1 AND user_id=$2 FOR SHARE', [
      c.spaceId,
      c.userId,
    ]);
    if (!m || m.role !== c.role || m.role === 'viewer') fail('Editor access required.', 403);
    const {
      rows: [prior],
    } = await db.query(
      `SELECT observation_id AS "observationId",event_id AS "eventId",request_id AS "requestId",
      version,action,fingerprint FROM observation_versions WHERE space_id=$1 AND user_id=$2 AND request_id=$3`,
      [c.spaceId, c.userId, cmd.requestId],
    );
    if (prior) {
      if (prior.fingerprint !== fingerprint) fail('Use a different request ID for this change.');
      const { fingerprint: _, ...receipt } = prior;
      return { receipt, audience: null };
    }
    const owner = await target(db, c, cmd);
    if (proposalId && owner.scope !== 'workspace') fail('Choose a shared memory.', 422);
    let data: Claim | null = null;
    if (cmd.action !== 'forgotten') {
      const page = await source(c, cmd.sourceKind, owner.source_id, db, owner.agent_id ?? undefined);
      if (page.revision !== cmd.revision || page.releaseId !== cmd.releaseId)
        fail('The source changed. Check the latest passage and select it again.');
      data = record.parse({
        topic: cmd.topic,
        statement: cmd.statement,
        kind: cmd.kind,
        evidence: cmd.evidence,
        observedAt: cmd.observedAt ?? owner.previous?.observedAt ?? new Date().toISOString(),
        expiresAt: cmd.expiresAt,
        project: cmd.project,
        revision: cmd.revision,
        releaseId: cmd.releaseId,
      });
      verify(data, page.markdown, Date.now());
      const prior = owner.previous;
      if (
        prior &&
        prior.statement === prior.evidence &&
        data.statement === prior.statement &&
        data.evidence !== prior.evidence &&
        !page.markdown.includes(prior.evidence)
      )
        fail('This statement quotes a passage that was removed. Use the new passage or write a summary.', 422);
    }
    let id = owner.id;
    if (!id) {
      const {
        rows: [created],
      } = await db.query(
        `INSERT INTO observations
        (space_id,scope,custodian,created_by,agent_id,source_kind,source_id,version)
        VALUES($1,$2,$3,$4,$5,$6,$7,1) RETURNING id`,
        [
          c.spaceId,
          owner.scope,
          owner.scope === 'workspace' ? null : c.userId,
          c.userId,
          owner.agent_id,
          cmd.sourceKind,
          owner.source_id,
        ],
      );
      id = created.id;
    } else {
      await db.query(
        `UPDATE observations SET version=$3,updated_at=clock_timestamp(),
        removed_at=CASE WHEN $4 THEN clock_timestamp() END WHERE space_id=$1 AND id=$2`,
        [c.spaceId, id, owner.version, !data],
      );
      if (!data)
        await db.query('UPDATE observation_versions SET data=NULL WHERE space_id=$1 AND observation_id=$2', [
          c.spaceId,
          id,
        ]);
    }
    const {
      rows: [receipt],
    } = await db.query(
      `INSERT INTO observation_versions
      (space_id,observation_id,version,user_id,agent_id,request_id,fingerprint,action,data)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)
      RETURNING observation_id AS "observationId",version,event_id AS "eventId",request_id AS "requestId",action`,
      [c.spaceId, id, owner.version, c.userId, a?.id, cmd.requestId, fingerprint, cmd.action, data],
    );
    if (owner.previous && owner.scope === 'workspace')
      await closeSuggestions(db, c, receipt.observationId, owner.version, cmd.requestId, owner.previous, data, proposalId);
    await recordSurfaceChange(
      db,
      c.spaceId,
      'observation',
      receipt.observationId,
      a?.id,
      !data ? 'delete' : owner.version === 1 ? 'create' : 'edit',
      receipt.eventId,
    );
    return { receipt, audience: owner.scope };
  });
  if (saved.audience)
    bus.publish({
      spaceId: c.spaceId,
      recipient: saved.audience === 'workspace' ? undefined : c.userId,
      type: 'memory_updated',
      payload: {},
    });
  return saved.receipt;
}
