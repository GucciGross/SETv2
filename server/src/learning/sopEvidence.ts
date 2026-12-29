import type { PoolClient } from 'pg';
import { z } from 'zod';
import { recall } from '../observations/read.js';
import { search, type Claim } from '../observations/model.js';
import { actor, fail, id, version, type Ctx } from '../operations/core.js';

export const evidencePin = z.strictObject({ observationId: id, version });
type Pin = z.infer<typeof evidencePin>;
type DB = Pick<PoolClient, 'query'>;
type Reviewer = { spaceId: string; userId: string; owner: boolean };

function reviewer(c: Reviewer): Ctx {
  return { spaceId: c.spaceId, userId: c.userId, role: c.owner ? 'owner' : 'editor', personal: true };
}

// Resolve on every read, including after approval. Never persist the quote,
// label or statement in a procedure preview. Only people can inspect an
// earlier quote, and only while its shared source is still accessible.
export async function resolveEvidence(db: DB, c: Ctx, pin: Pin) {
  const installation = actor(c);
  const {
    observations: [item],
  } = await recall(
    c,
    search.parse({
      sourceKind: 'page',
      scope: 'workspace',
      status: installation ? 'current' : 'all',
    }),
    db,
    pin.observationId,
  );
  if (!item || item.scope !== 'workspace' || !item.data || item.version < pin.version)
    return { ...pin, status: 'unavailable' as const };
  const superseded = item.version !== pin.version;
  let data: Claim = item.data;
  if (superseded) {
    if (installation) return { ...pin, status: 'unavailable' as const };
    const {
      rows: [old],
    } = await db.query(
      'SELECT data FROM observation_versions WHERE space_id=$1 AND observation_id=$2 AND version=$3',
      [c.spaceId, pin.observationId, pin.version],
    );
    if (!old?.data) return { ...pin, status: 'unavailable' as const };
    data = old.data;
  }
  const status = superseded ? 'superseded' : item.status;
  return {
    ...pin,
    status,
    sourceId: item.sourceId,
    sourceTitle: item.sourceTitle,
    url: item.url,
    sourceRevision: data.revision,
    sourceReleaseId: data.releaseId,
    topic: data.topic,
    passage: data.evidence,
    kind: data.kind,
  };
}

export async function requireEvidence(db: DB, c: Ctx, pin: Pin, pathId: string, lessonIds: string[]) {
  const source = await resolveEvidence(db, c, pin);
  if (source.status !== 'current' || !source.sourceId)
    fail(
      'This evidence is unavailable or has changed. Check the current workspace memory and suggest again.',
    );
  if (source.kind === 'insight')
    fail('Choose an observation with direct evidence. An inference cannot support this approval.', 422);
  // A path cannot support itself, including indirectly via a second path.
  // UNION deduplicates visited pages so existing data cannot loop.
  const cycle = await db.query(
    `WITH RECURSIVE origins(id) AS (
      SELECT $2::uuid
      UNION
      SELECT o.source_id FROM origins s
        JOIN procedure_guidance g ON g.space_id=$1 AND g.page_id=s.id
        JOIN sop_suggestions x ON x.space_id=g.space_id AND x.accepted_release_id=g.release_id
        JOIN observations o ON o.space_id=x.space_id AND o.id=x.observation_id AND o.scope='workspace'
    ) SELECT 1 FROM origins s WHERE s.id=ANY($3::uuid[]) OR EXISTS (
      SELECT 1 FROM procedure_guidance g WHERE g.space_id=$1 AND g.page_id=s.id AND g.path_id=$4
    ) LIMIT 1`,
    [c.spaceId, source.sourceId, lessonIds, pathId],
  );
  if (cycle.rowCount)
    fail('Choose independent evidence. This passage depends on the procedure being edited.', 422);
  return source;
}

export async function validateSuggestion(
  db: DB,
  c: Reviewer & { pathId: string },
  suggestionId: string,
  releaseId: string | undefined,
  lessonIds: string[],
) {
  const {
    rows: [x],
  } = await db.query(
    `SELECT x.observation_id,x.observation_version FROM sop_suggestions x
      JOIN pages p ON p.id=x.page_id AND p.history_id=x.history_id AND p.space_id=x.space_id
      WHERE x.id=$1 AND x.space_id=$2 AND x.path_id=$3 AND x.release_id=$4
      AND (x.author=$5 OR $6) AND x.dismissed_at IS NULL AND x.accepted_release_id IS NULL AND x.page_id=ANY($7::uuid[])`,
    [suggestionId, c.spaceId, c.pathId, releaseId, c.userId, c.owner, lessonIds],
  );
  if (!x) fail('This suggestion changed. Review the current procedure.');
  if (x.observation_id)
    return requireEvidence(
      db,
      reviewer(c),
      { observationId: x.observation_id, version: x.observation_version },
      c.pathId,
      lessonIds,
    );
}

// Call only for an already authorized suggestion, pending proposal or release.
export async function evidenceForReview(
  db: DB,
  c: Reviewer,
  ref: { suggestion: string } | { release: string },
) {
  const {
    rows: [x],
  } = await db.query(
    `SELECT x.id AS "suggestionId",x.observation_id AS "observationId",x.observation_version AS version,
      x.author AS "authorId",u.name AS author,x.agent_id AS "agentId",x.created_at AS "suggestedAt",
      x.accepted_release_id AS "acceptedReleaseId",r.approved_by AS "approvedBy",r.approved_at AS "approvedAt",
      x.page_id AS "lessonId",x.release_id AS "previousReleaseId"
    FROM sop_suggestions x JOIN users u ON u.id=x.author
    LEFT JOIN procedure_releases r ON r.id=x.accepted_release_id AND r.space_id=x.space_id
    WHERE x.space_id=$1 AND x.observation_id IS NOT NULL AND
      (` +
      ('suggestion' in ref ? 'x.id' : 'x.accepted_release_id') +
      '=$2)',
    [c.spaceId, 'suggestion' in ref ? ref.suggestion : ref.release],
  );
  if (!x) return;
  const source = await resolveEvidence(db, reviewer(c), {
    observationId: x.observationId,
    version: x.version,
  });
  return { ...x, ...source };
}
