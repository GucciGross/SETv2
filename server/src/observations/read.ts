import type { PoolClient } from 'pg';
import { pool } from '../db.js';
import { fail, tx, type Ctx } from '../operations/core.js';
import { caller } from './sources.js';
import { procedureUses } from '../learning/sourceUses.js';
import { authority, reasons, result, search, timeWindow, type Search, type Result } from './model.js';

// Keep the visibility test, source revision and ranking in one database
// snapshot. Filter for the caller *before* grouping possible contradictions.
// A private observation can never change another member's counts or ranking.
const candidates = `WITH permitted AS (
  SELECT o.id,o.space_id,o.scope,o.agent_id,o.source_kind,o.source_id,o.created_by,
    o.version,o.created_at,o.updated_at,v.user_id,v.agent_id AS recorded_by,v.data,
    CASE WHEN o.scope='agent' THEN coalesce(a.label,cl.client_name,'Content API') END AS agent_name,
    CASE WHEN o.source_kind='page' THEN g.title ELSE n.title END AS source_title,
    CASE WHEN o.source_kind='page' THEN g.revision ELSE n.history_id::text END AS live,
    g.release_id, g.edition_url,
    lower(v.data->>'topic') AS topic,lower(coalesce(v.data->>'project','')) AS project,
    v.data->>'kind' AS kind, lower(v.data->>'statement') AS assertion
  FROM observations o
  JOIN memberships m ON m.space_id=o.space_id AND m.user_id=$2
  JOIN observation_versions v ON v.space_id=o.space_id AND v.observation_id=o.id AND v.version=o.version
  LEFT JOIN workspace_agents a ON a.id=o.agent_id AND a.space_id=o.space_id AND a.user_id=$2
  LEFT JOIN mcp_clients cl USING(client_id)
  LEFT JOIN guidance_pages g ON o.source_kind='page' AND g.space_id=o.space_id AND g.id=o.source_id
    AND NOT g.superseded AND NOT g.is_template AND (g.release_id IS NULL OR g.edition_url IS NOT NULL)
  LEFT JOIN LATERAL (
    SELECT n.title,n.history_id FROM memory_link_pages n JOIN memory_links l ON l.id=n.link_id
    WHERE n.page_id=o.source_id AND l.space_id=o.space_id AND l.mode='notes' AND l.user_id=$2
      AND NOT (n.note_details->>'archived')::boolean
      AND ($3::uuid IS NULL OR EXISTS (SELECT 1 FROM note_access x
        WHERE x.link_id=n.link_id AND x.source_key=n.source_key AND x.agent_id=$3))
  ) n ON o.source_kind='note'
  WHERE o.space_id=$1 AND o.removed_at IS NULL AND v.data IS NOT NULL
    AND (o.scope='workspace' OR o.custodian=$2)
    AND ($3::uuid IS NULL OR o.scope='workspace' OR
      (o.scope='agent' AND o.agent_id=$3 AND a.revoked_at IS NULL AND a.policy<>'paused'))
    AND ($4::text IS NULL OR o.scope=$4)
    AND ($5::uuid IS NULL OR o.agent_id=$5)
    AND ($6::text IS NULL OR o.source_kind=$6)
    AND ($7::text IS NULL OR lower(v.data->>'project')=lower($7))
    AND ($8::text IS NULL OR v.data->>'kind'=$8)
), checked AS (
  SELECT p.*,CASE WHEN live IS NULL THEN 'unavailable'
    WHEN live<>data->>'revision' OR release_id IS DISTINCT FROM (data->>'releaseId')::uuid THEN 'changed'
    WHEN (data->>'expiresAt')::timestamptz<=now() THEN 'expired' ELSE 'current' END AS state
  FROM permitted p
), counted AS (
  SELECT c.*,
    count(*) FILTER(WHERE state='current') OVER (PARTITION BY scope,agent_id,project,topic,kind) AS total,
    count(*) FILTER(WHERE state='current') OVER (PARTITION BY scope,agent_id,project,topic,kind,assertion) AS same
  FROM checked c
), reviewed AS (
  SELECT c.*,CASE WHEN state='current' AND kind IN ('preference','fact','decision') AND total>same
    THEN 'disputed' ELSE state END AS status,
    (data->>'topic')||' '||(data->>'statement')||' '||(data->>'evidence') AS terms
  FROM counted c
)
SELECT id AS "observationId",scope,agent_id AS "agentId",agent_name AS "agentName",
  source_kind AS "sourceKind",source_id AS "sourceId",source_title AS "sourceTitle",
  CASE WHEN live IS NULL THEN NULL ELSE coalesce(edition_url,
    '/app/space/'||space_id||CASE WHEN source_kind='page' THEN '/page/' ELSE '/notes/' END||source_id) END AS url,
  version,created_at AS "createdAt",updated_at AS "updatedAt",user_id AS "userId",recorded_by AS "recordedBy",
  status,CASE WHEN live IS NULL THEN NULL ELSE data END AS data,
  CASE WHEN state='current' THEN (same-1)::int ELSE 0 END AS duplicates,
  CASE WHEN status='disputed' THEN (total-same)::int ELSE 0 END AS conflicts,created_by AS creator
FROM reviewed
WHERE ($9::uuid IS NULL OR id=$9) AND ($10::uuid IS NULL OR source_id=$10)
  AND ($11::timestamptz IS NULL OR (data->>'observedAt')::timestamptz>=$11)
  AND ($12::timestamptz IS NULL OR (data->>'observedAt')::timestamptz<=$12)
  AND ($13::timestamptz IS NULL OR (updated_at<=$13 AND (data->>'observedAt')::timestamptz<=$13))
  AND (CASE $14::text WHEN 'current' THEN status='current'
    WHEN 'attention' THEN status<>'current' OR same>1 ELSE true END)
  AND ($15::text='' OR (live IS NOT NULL AND
    (strpos(lower(terms),lower($15))>0 OR to_tsvector('simple',terms) @@ plainto_tsquery('simple',$15))))
ORDER BY (topic=lower($15)) DESC,(strpos(assertion,lower($15))>0) DESC,
  (data->>'observedAt')::timestamptz DESC,updated_at DESC,id`;

type Row = Result & { creator: string };
function selection(c: Ctx, f: Search, exact?: string) {
  const a = caller(c);
  if (
    a &&
    (!f.sourceKind ||
      (!exact && f.scope === 'personal') ||
      f.status !== 'current' ||
      (f.agentId && f.agentId !== a.id))
  )
    fail('Choose workspace or agent scope, an explicit sourceKind and current status.', 403);
  if (!timeWindow(f.since, f.until)) fail('The end of the time range precedes the start.', 422);
  const values = [
    c.spaceId,
    c.userId,
    a?.id,
    exact ? null : f.scope,
    f.agentId,
    f.sourceKind,
    f.project,
    f.kind,
    exact,
    f.sourceId,
    f.since,
    f.until,
    f.asOf,
    f.status,
    f.query.trim(),
  ];
  const format = ({ creator, ...row }: Row): Result => ({
    ...row,
    authority: authority(row.data, row.recordedBy, row.status),
    why: reasons(row.data, f.query, f.project),
    canEdit:
      c.role !== 'viewer' &&
      (a
        ? row.scope === 'agent' && row.recordedBy === a.id
        : row.scope !== 'workspace' || creator === c.userId || c.role === 'owner'),
  });
  return { values, format };
}

export async function recall(c: Ctx, f: Search, db: Pick<PoolClient, 'query'> = pool, exact?: string) {
  const { values, format } = selection(c, f, exact);
  const { rows } = await db.query<Row>(candidates + ' LIMIT $16 OFFSET $17', [
    ...values,
    f.limit + 1,
    f.offset,
  ]);
  return {
    observations: rows.slice(0, f.limit).map(format),
    nextOffset: rows.length > f.limit ? f.offset + f.limit : null,
  };
}

// One read-only cursor keeps the result consistent if someone corrects a
// statement during export. Bound memory on the server to one batch. A broken
// connection or revoked grant cannot turn a partial stream into a valid file.
export async function* exportMatches(c: Ctx, f: Search, permitted: () => Promise<boolean>) {
  if (caller(c)) fail('Sign in to export memories.', 403);
  const { values, format } = selection(c, f);
  const db = await pool.connect();
  try {
    await db.query('BEGIN READ ONLY');
    await db.query('DECLARE memory_export NO SCROLL CURSOR FOR ' + candidates, values);
    let count = 0;
    for (;;) {
      const { rows } = await db.query<Row>('FETCH FORWARD 100 FROM memory_export');
      if (!(await permitted())) throw Error('Export access changed.');
      if (!count) yield '{"format":1,"scope":' + JSON.stringify(f.scope) + ',"observations":[';
      for (const row of rows) {
        const record = result.parse(JSON.parse(JSON.stringify(format(row))));
        yield (count++ ? ',\n' : '') + JSON.stringify(record);
      }
      if (rows.length < 100) break;
    }
    yield '],"count":' + count + '}';
  } finally {
    try {
      await db.query('ROLLBACK');
      db.release();
    } catch {
      db.release(true);
    }
  }
}

export async function inspect(c: Ctx, observationId: string, sourceKind: 'page' | 'note', offset: number) {
  const a = caller(c);
  return tx(async (db) => {
    // Only the member can inspect withdrawn wording. The installation is
    // restricted to the current, source-checked version on every request.
    const {
      observations: [observation],
    } = await recall(c, search.parse({ sourceKind, status: a ? 'current' : 'all' }), db, observationId);
    if (!observation) fail('This memory is unavailable or needs review.', 404);
    if (a || !observation.data) return { observation, history: [], nextOffset: null };
    const { rows } = await db.query(
      `SELECT v.version,v.created_at AS "createdAt",v.user_id AS "userId",v.agent_id AS "recordedBy",
        v.action,v.data,CASE WHEN v.version<$3 THEN v.version+1 END AS "supersededBy",
        CASE WHEN p.id IS NOT NULL THEN jsonb_build_object(
          'proposalId',p.id,'agentId',p.agent_id,'decision',p.decision) END AS suggestion
      FROM observation_versions v LEFT JOIN observation_proposals p
        ON p.space_id=v.space_id AND p.observation_id=v.observation_id AND p.result_version=v.version
      WHERE v.space_id=$1 AND v.observation_id=$2 AND v.version<=$3 AND v.data IS NOT NULL
      ORDER BY v.version DESC LIMIT 21 OFFSET $4`,
      [c.spaceId, observationId, observation.version, offset],
    );
    const uses = observation.scope === 'workspace' ? await procedureUses(db, c.spaceId, { observation: observationId }) : undefined;
    return { observation, ...(uses && { uses }), history: rows.slice(0, 20), nextOffset: rows.length > 20 ? offset + 20 : null };
  });
}

export async function reflect(c: Ctx, filters: Search) {
  if (caller(c)) fail('An owner or member reviews consolidation suggestions.', 403);
  return recall(c, { ...filters, status: 'attention' });
}
