import type { PoolClient } from 'pg';
import { fail, type Ctx } from '../operations/core.js';
import type { Claim } from './model.js';

// A paraphrase from a connection is always an interpretation, even if an
// editor accepts it. Operating instructions can only remain exact quotes.
export function proposedKind(prior: Claim, statement: string, evidence: string) {
  return statement === evidence || prior.kind === 'instruction' ? prior.kind : 'insight';
}

// Called in the observation write transaction with the observation locked.
// Only the wording may differ. Source, audience, dates and project are fixed.
export async function closeSuggestions(
  db: PoolClient,
  c: Ctx,
  observationId: string,
  version: number,
  requestId: string,
  previous: Claim,
  data: Claim | null,
  proposalId?: string,
) {
  if (proposalId) {
    if (!data || data.kind !== proposedKind(previous, data.statement, data.evidence))
      fail('A summary must be saved as an inferred insight.', 422);
    const accepted = await db.query(
      `UPDATE observation_proposals SET
        decision=CASE WHEN data->'suggested'->>'statement'=$5 THEN 'accepted' ELSE 'edited' END,
        data=NULL,decided_by=$6,decided_at=clock_timestamp(),decision_request=$7,result_version=$4
      WHERE space_id=$1 AND observation_id=$2 AND id=$3 AND version=$4::int-1 AND decision IS NULL
        AND (data->'suggested')-'statement'-'kind'=$8::jsonb-'statement'-'kind'`,
      [c.spaceId, observationId, proposalId, version, data.statement, c.userId, requestId, data],
    );
    if (!accepted.rowCount) fail('This suggestion changed or closed. Open the current review.');
  }
  await db.query(
    `UPDATE observation_proposals SET data=NULL,decision='superseded',decided_at=clock_timestamp(),
      decided_by=$3 WHERE space_id=$1 AND observation_id=$2 AND decision IS NULL`,
    [c.spaceId, observationId, c.userId],
  );
}
