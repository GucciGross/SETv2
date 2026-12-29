import { z } from 'zod';
import { pool } from '../db.js';
import { bus } from '../lib/events.js';
import { requireNamedAction } from '../operations/surfaceAccess.js';
import { proposalReads } from '../operations/surfaceReferences.js';
import { fail, hash, id, offset, operation, tx, type Ctx } from '../operations/core.js';
import { resultContract } from '../operations/contract.js';
import { propose, proposalReceipt, record, review, type Claim } from './model.js';
import { caller, source } from './sources.js';
import { proposedKind } from './resolution.js';
import { verify } from './write.js';

const receipt = `p.id AS "proposalId",p.observation_id AS "observationId",p.version,p.request_id AS "requestId",
  p.created_at AS "createdAt",coalesce(p.decision,'pending') AS decision,
  p.decided_at AS "decidedAt",p.result_version AS "resultVersion"`;

function changed(c: Ctx) {
  bus.publish({ spaceId: c.spaceId, type: 'memory_updated', payload: {} });
}

async function submit(c: Ctx, f: z.output<typeof propose>) {
  const a = caller(c);
  if (!a) fail('Use an authorized connection. Members can correct their own memories directly.', 403);
  const fingerprint = hash([a.id, f]);
  const saved = await tx(async (db) => {
    await db.query("SELECT pg_advisory_xact_lock(hashtextextended('proposal:'||$1||':'||$2,0))", [
      c.spaceId,
      c.userId,
    ]);
    await requireNamedAction(db, c, a, 'propose_observation_correction', proposalReads);
    const {
      rows: [prior],
    } = await db.query(
      `SELECT ${receipt},p.fingerprint FROM observation_proposals p
       WHERE p.space_id=$1 AND p.submitted_by=$2 AND p.request_id=$3`,
      [c.spaceId, c.userId, f.requestId],
    );
    if (prior) {
      if (prior.fingerprint !== fingerprint) fail('Use a different request ID for this suggestion.');
      const { fingerprint: _, ...result } = prior;
      return { result, created: false };
    }
    // Match a known shared ID and version. Never return the prior claim, which
    // may be stale, to the connection proposing a fresh source passage.
    const {
      rows: [head],
    } = await db.query<{ version: number; data: Claim }>(
      `SELECT o.version,v.data FROM observations o JOIN observation_versions v
         ON v.space_id=o.space_id AND v.observation_id=o.id AND v.version=o.version
       WHERE o.space_id=$1 AND o.id=$2 AND o.scope='workspace' AND o.source_kind='page'
         AND o.source_id=$3 AND o.removed_at IS NULL FOR UPDATE OF o`,
      [c.spaceId, f.observationId, f.sourceId],
    );
    if (!head) fail('This shared memory is unavailable.', 404);
    if (head.version !== f.version) fail('This memory changed. Check the current version.');
    const page = await source(c, 'page', f.sourceId, db);
    if (page.revision !== f.revision || page.releaseId !== f.releaseId)
      fail('The page changed. Choose a passage from the current source.');
    const previous = head.data;
    if (
      previous.revision === f.revision &&
      previous.releaseId === f.releaseId &&
      previous.statement === f.statement &&
      previous.evidence === f.evidence
    )
      fail('The memory already matches this suggestion.');
    const suggested = record.parse({
      ...previous,
      kind: proposedKind(previous, f.statement, f.evidence),
      revision: f.revision,
      releaseId: f.releaseId,
      evidence: f.evidence,
      statement: f.statement,
      observedAt: new Date().toISOString(),
    });
    verify(suggested, page.markdown, Date.now());
    if (
      previous.statement === previous.evidence &&
      suggested.statement === previous.statement &&
      !page.markdown.includes(previous.evidence)
    )
      fail('Use a current passage or a new interpretation.', 422);
    // A replacement can retire this installation's outdated suggestion only.
    const fields = [c.spaceId, f.observationId, a.id];
    await db.query(
      `UPDATE observation_proposals SET decision='superseded',decided_at=clock_timestamp(),data=NULL
       WHERE space_id=$1 AND observation_id=$2 AND agent_id=$3 AND decision IS NULL
         AND ((data->'suggested'->>'revision')<>$4 OR (data->'suggested'->>'releaseId')::uuid IS DISTINCT FROM $5)`,
      [...fields, f.revision, f.releaseId],
    );
    const {
      rows: [result],
    } = await db.query(
      `INSERT INTO observation_proposals AS p
         (space_id,observation_id,agent_id,version,submitted_by,request_id,fingerprint,data)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING RETURNING ${receipt}`,
      [...fields, f.version, c.userId, f.requestId, fingerprint, { suggested, reason: f.reason }],
    );
    if (!result) fail('Your connection already has a suggestion awaiting review for this memory.');
    return { result, created: true };
  });
  if (saved.created) changed(c);
  return saved.result;
}

async function status(c: Ctx, proposalId: string) {
  const a = caller(c);
  const {
    rows: [row],
  } = await pool.query(
    `SELECT ${receipt} FROM observation_proposals p JOIN observations o
       ON o.space_id=p.space_id AND o.id=p.observation_id
     WHERE p.space_id=$1 AND p.id=$2 AND CASE WHEN $3::uuid IS NOT NULL
       THEN p.agent_id=$3 AND p.submitted_by=$4 ELSE o.created_by=$4 OR $5 END`,
    [c.spaceId, proposalId, a?.id, c.userId, c.role === 'owner'],
  );
  if (!row) fail('Suggestion unavailable.', 404);
  return row;
}

async function pending(c: Ctx, start: number) {
  if (caller(c)) fail('Only a member can review these suggestions.', 403);
  const { rows } = await pool.query(
    `SELECT ${receipt},p.agent_id AS "agentId",coalesce(a.label,cl.client_name,'Content API') AS "agentName",
       o.source_id AS "sourceId",g.title,CASE WHEN g.id IS NOT NULL THEN
         coalesce(g.edition_url,'/app/space/'||o.space_id||'/page/'||g.id) END AS url,
       CASE WHEN g.id IS NULL THEN 'unavailable'
         WHEN g.revision<>p.data->'suggested'->>'revision'
           OR g.release_id IS DISTINCT FROM (p.data->'suggested'->>'releaseId')::uuid THEN 'changed'
         WHEN (v.data->>'expiresAt')::timestamptz<=now() THEN 'expired' ELSE 'ready' END AS status,
       CASE WHEN g.id IS NOT NULL THEN v.data END AS previous,
       CASE WHEN g.id IS NOT NULL THEN p.data->'suggested' END AS suggested,
       CASE WHEN g.id IS NOT NULL THEN p.data->>'reason' END AS reason
     FROM observation_proposals p JOIN observations o ON o.space_id=p.space_id AND o.id=p.observation_id
     JOIN observation_versions v ON v.space_id=p.space_id AND v.observation_id=o.id AND v.version=p.version
     LEFT JOIN guidance_pages g ON g.space_id=p.space_id AND g.id=o.source_id AND NOT g.is_template
        AND NOT g.superseded AND (g.release_id IS NULL OR g.edition_url IS NOT NULL)
     LEFT JOIN workspace_agents a ON a.space_id=p.space_id AND a.id=p.agent_id
     LEFT JOIN mcp_clients cl ON cl.client_id=a.client_id
     WHERE p.space_id=$1 AND p.decision IS NULL AND (o.created_by=$2 OR $3)
       AND o.version=p.version AND o.removed_at IS NULL AND o.scope='workspace'
     ORDER BY p.created_at,p.id LIMIT 11 OFFSET $4`,
    [c.spaceId, c.userId, c.role === 'owner', start],
  );
  return { proposals: rows.slice(0, 10), nextOffset: rows.length > 10 ? start + 10 : null };
}

async function dismiss(c: Ctx, proposalId: string, requestId: string) {
  if (caller(c)) fail('Only a member can decide on a suggestion.', 403);
  const result = await tx(async (db) => {
    const {
      rows: [row],
    } = await db.query(
      `SELECT ${receipt},p.decided_by,p.decision_request FROM observation_proposals p
       JOIN observations o ON o.space_id=p.space_id AND o.id=p.observation_id
       JOIN memberships m ON m.space_id=o.space_id AND m.user_id=$3
       WHERE p.space_id=$1 AND p.id=$2 AND m.role=$4 AND m.role<>'viewer'
         AND (o.created_by=$3 OR m.role='owner') FOR UPDATE OF p FOR SHARE OF m`,
      [c.spaceId, proposalId, c.userId, c.role],
    );
    if (!row) fail('Suggestion unavailable.', 404);
    if (row.decision !== 'pending') {
      const { decided_by, decision_request, ...previous } = row;
      if (decided_by === c.userId && decision_request === requestId && row.decision === 'rejected')
        return previous;
      fail('This suggestion is already closed.');
    }
    const {
      rows: [closed],
    } = await db.query(
      `UPDATE observation_proposals p SET decision='rejected',decided_by=$3,decision_request=$4,
       decided_at=clock_timestamp(),data=NULL WHERE p.space_id=$1 AND p.id=$2 RETURNING ${receipt}`,
      [c.spaceId, proposalId, c.userId, requestId],
    );
    return closed;
  });
  changed(c);
  return result;
}

export const proposalTools = [
  resultContract(
    operation(
      'propose_observation_correction',
      'Suggest a correction to shared memory',
      'write',
      propose.shape,
      (f, c) => submit(c, f),
      'Explicit grant only. Quote the current page or approved edition for a known workspace observation version. A paraphrase becomes an inference. A member must review. Retry with the same requestId.',
    ),
    proposalReceipt,
  ),
  resultContract(
    operation(
      'read_observation_proposal',
      'Check a memory suggestion',
      'editor',
      { proposalId: id },
      (f, c) => status(c, f.proposalId),
      'Check your own receipt after an observations refresh. An acceptance may include edits. Read the current observation before relying on it.',
    ),
    proposalReceipt,
  ),
  resultContract(
    operation(
      'list_observation_proposals',
      'Review memory suggestions',
      'editor',
      { offset },
      (f, c) => pending(c, f.offset),
      'Member session only. List pending suggestions for shared memories you can correct.',
    ),
    z.strictObject({ proposals: z.array(review), nextOffset: z.number().nullable() }),
  ),
  resultContract(
    operation(
      'reject_observation_proposal',
      'Reject a memory suggestion',
      'write',
      { proposalId: id, requestId: id },
      (f, c) => dismiss(c, f.proposalId, f.requestId),
      'Member session only. Close a suggestion and discard its wording. The memory remains unchanged.',
    ),
    proposalReceipt,
  ),
];
