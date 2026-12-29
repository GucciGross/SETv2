import type { PoolClient } from 'pg';
import { z } from 'zod';
import { q } from '../db.js';
import { assertTrainingMarkdown, DocumentError } from '../learning/documents.js';
import { needsEditor } from '../learning/lessonContent.js';
import { allowEdit } from '../spaces/resource-rules.js';
import { getSurfaces } from '../surfaces.js';
import { actor, fail, hash, id, offset, operation, tx, type Ctx } from './core.js';
import { resultContract } from './contract.js';
import { suggestionReads } from './surfaceReferences.js';
import { evidencePin, requireEvidence, resolveEvidence } from '../learning/sopEvidence.js';

const suggestion = z.object({
  pageId: id, releaseId: id, requestId: id,
  reason: z.string().trim().min(1).max(500).regex(/^[^\p{Cc}]+$/u),
  markdown: z.string().trim().min(1).max(200000),
  sourceId: id.optional().describe('Supporting notebook source in the same workspace.'),
  evidence: evidencePin.optional().describe('An independent, current workspace observation and version. Do not include sourceId.'),
}).strict();

export function sopReads(name: string, args: unknown) {
  if (name === 'read_sop_suggestion' || (name === 'prepare_sop_update' && (args as { evidence?: unknown })?.evidence))
    return suggestionReads;
}

function review(space: string, path: string, suggestionId: string) {
  return `/app/space/${space}/paths?procedure=${path}#suggestion-${suggestionId}`;
}

export async function proposeSop(db: PoolClient, c: Ctx, input: z.infer<typeof suggestion>) {
  const a = suggestion.parse(input);
  if (!(await db.query(`SELECT 1 FROM settings WHERE space_id=$1 AND data @> '{"surfaces":{"paths":true}}'`, [c.spaceId])).rowCount)
    fail('Enable Learning Paths first.', 403);
  try { assertTrainingMarkdown(a.markdown); } catch (err) {
    if (err instanceof DocumentError) fail(err.message, 400);
    throw err;
  }
  const { rows: [page] } = await db.query(`SELECT p.id,p.title,p.content,p.markdown,p.history_id,h.path_id,
    g.release_id,g.working_copy,g.markdown AS approved
    FROM guidance_pages g JOIN pages p ON p.id=g.id AND p.space_id=g.space_id
    JOIN procedure_guidance h ON h.space_id=g.space_id AND h.page_id=g.id
    WHERE g.id=$1 AND g.space_id=$2 AND NOT g.superseded FOR SHARE OF p`, [a.pageId, c.spaceId]);
  if (!page) fail('Approved SOP not found.', 404);
  for (const [table, target] of [['pages', page.id], ['learning_paths', page.path_id]]) {
    if (!await allowEdit(c.spaceId, c.userId, table, target, !c.personal, db)) fail('You need edit access to the SOP and its path.', 403);
  }
  if (a.sourceId && !(await db.query(`SELECT s.id FROM sources s JOIN notebooks n ON n.id=s.notebook_id
    WHERE s.id=$1 AND n.space_id=$2 FOR KEY SHARE OF s`, [a.sourceId, c.spaceId])).rowCount)
    fail('Supporting source not found.', 404);
  if (page.release_id !== a.releaseId || page.working_copy) fail('This SOP has changed. Review the approved edition and any pending edits.');
  if (needsEditor(page) || page.markdown !== page.approved) fail('This lesson has rich content or block references. Edit the source in SET.');
  if (page.markdown.trim() === a.markdown) fail('The proposed wording is already in the approved edition.', 400);
  if (a.evidence) {
    if (a.sourceId) fail('Choose one supporting source.', 400);
    await requireEvidence(db, c, a.evidence, page.path_id, [page.id]);
  }

  const fingerprint = hash([a, actor(c)?.id ?? null]);
  const { rows: [saved] } = await db.query(`INSERT INTO sop_suggestions
    (space_id,path_id,page_id,release_id,history_id,author,agent_id,source_id,request_id,fingerprint,reason,markdown,
      observation_id,observation_version)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) ON CONFLICT DO NOTHING RETURNING id`,
    [c.spaceId, page.path_id, a.pageId, a.releaseId, page.history_id, c.userId, actor(c)?.id ?? null,
      a.sourceId ?? null, a.requestId, fingerprint, a.reason, a.markdown, a.evidence?.observationId, a.evidence?.version]);
  const row = saved ?? (await db.query(`SELECT id FROM sop_suggestions WHERE space_id=$1 AND author=$2 AND request_id=$3
    AND fingerprint=$4 AND dismissed_at IS NULL AND history_id=$5`, [c.spaceId, c.userId, a.requestId, fingerprint, page.history_id])).rows[0];
  if (!row) fail('That request ID belongs to a changed or dismissed suggestion.');
  return { suggestionId: row.id, pathId: page.path_id, pageId: page.id, status: 'needs_review', repeated: !saved,
    reviewUrl: review(c.spaceId, page.path_id, row.id) };
}

const decision = z.strictObject({
  suggestionId: id, requestId: id, pathId: id, pageId: id, releaseId: id, spaceId: id,
  authorId: id, agentId: id.nullable(), suggestedAt: z.string().datetime(),
  status: z.enum(['needs_review', 'in_review', 'accepted', 'dismissed', 'declined', 'outdated']),
  evidence: evidencePin.extend({ status: z.enum(['current', 'withheld']) }).nullable(),
  acceptedReleaseId: id.nullable(), editionId: id.nullable(), approvedAt: z.string().datetime().nullable(),
  currentReleaseId: id.nullable(), wordingEdited: z.boolean().nullable(),
});

async function suggestionStatus(db: PoolClient, c: Ctx, ref: { suggestionId?:string; requestId?:string }) {
  const a = actor(c);
  if (!!ref.suggestionId === !!ref.requestId) fail('Supply either suggestionId or the original requestId.',400);
  if (!c.personal && !a) fail('Use a scoped installation or a personal session.', 403);
  const { rows: [row] } = await db.query(
    `SELECT x.id AS "suggestionId",x.request_id AS "requestId",x.space_id AS "spaceId",x.page_id AS "pageId",x.path_id AS "pathId",
      x.author AS "authorId",x.agent_id AS "agentId",x.created_at AS "suggestedAt",x.release_id AS "releaseId",
      x.observation_id,x.observation_version,x.accepted_release_id AS "acceptedReleaseId",
      g.release_id AS "currentReleaseId",r.edition_id AS "editionId",r.approved_at AS "approvedAt",
      (SELECT l->>'markdown'<>x.markdown FROM jsonb_array_elements(e.snapshot->'lessons') l
         WHERE l->>'pageId'=x.page_id::text LIMIT 1) AS "wordingEdited",
      CASE WHEN x.accepted_release_id IS NOT NULL THEN 'accepted'
        WHEN x.dismissed_at IS NOT NULL THEN 'dismissed'
        WHEN x.release_id IS DISTINCT FROM g.release_id OR x.history_id IS DISTINCT FROM p.history_id THEN 'outdated'
        WHEN review.submitted_at IS NULL THEN 'needs_review'
        WHEN review.decided_at IS NULL THEN 'in_review' ELSE 'declined' END AS status
    FROM sop_suggestions x JOIN settings s ON s.space_id=x.space_id AND s.data @> '{"surfaces":{"paths":true}}'
    LEFT JOIN pages p ON p.id=x.page_id AND p.space_id=x.space_id AND p.deleted_at IS NULL
    LEFT JOIN procedure_guidance g ON g.page_id=p.id AND g.path_id=x.path_id AND g.space_id=x.space_id
    LEFT JOIN procedure_releases r ON r.id=x.accepted_release_id AND r.space_id=x.space_id
    LEFT JOIN path_editions e ON e.id=r.edition_id AND e.path_id=x.path_id
    LEFT JOIN LATERAL (SELECT submitted_at,decided_at FROM procedure_proposals pp WHERE pp.space_id=x.space_id
      AND pp.suggestion_id=x.id ORDER BY submitted_at DESC LIMIT 1) review ON true
    WHERE (x.id=$1 OR (x.request_id=$6 AND x.author=$4 AND x.agent_id IS NOT DISTINCT FROM $3::uuid))
      AND x.space_id=$2 AND CASE WHEN $3::uuid IS NOT NULL
      THEN x.agent_id=$3 AND x.author=$4 ELSE x.author=$4 OR $5 END`,
    [ref.suggestionId, c.spaceId, a?.id, c.userId, c.role === 'owner',ref.requestId]);
  if (!row) fail('Suggestion unavailable.', 404);
  const { observation_id, observation_version, ...receipt } = row;
  if (!observation_id) return { ...receipt, evidence: null };
  const pin = { observationId: observation_id, version: observation_version };
  const current = (await resolveEvidence(db, c, pin)).status === 'current';
  if (!current && ['needs_review','in_review'].includes(receipt.status)) receipt.status = 'outdated';
  return { ...receipt, evidence: { ...pin, status: current ? 'current' : 'withheld' } };
}

export const sopTools = [
  resultContract(operation('read_sop_suggestion', 'Check the decision on my procedure suggestion', 'editor',
    { suggestionId: id.optional(), requestId: id.optional() }, (f,c) => tx(db => suggestionStatus(db,c,f)),
    'Give suggestionId or the original requestId after a lost response. Only your own installation’s receipts. Requires list_sops, read_page, recall_observations and inspect_observation. Check currentReleaseId before retrieving guidance. Human edits may differ from your suggestion.'), decision),
  operation('list_sops', 'Find approved SOP lessons', 'read', {
    query: z.string().trim().max(180).default(''), offset,
  }, async (a, c) => {
    if (!(await getSurfaces(c.spaceId)).paths) fail('Enable Learning Paths first.', 403);
    const rows = await q(`SELECT g.id AS "pageId",g.release_id AS "releaseId",g.title,g.edition_url AS url,
      g.working_copy AS "workingCopy",h.path_id AS "pathId",h.approved_at AS "approvedAt",p.tags
      FROM guidance_pages g JOIN procedure_guidance h ON h.page_id=g.id AND h.space_id=g.space_id
      JOIN pages p ON p.id=g.id
      WHERE g.space_id=$1 AND NOT g.superseded AND strpos(lower(g.title),lower($2))>0
      ORDER BY g.title,g.id LIMIT 51 OFFSET $3`, [c.spaceId, a.query, a.offset]);
    return { lessons: rows.slice(0, 50), nextOffset: rows.length > 50 ? a.offset + 50 : null };
  }, 'Find current approved procedures by lesson title. Use read_page with pageId to verify the approved text. A working copy is not approved.'),
  operation('prepare_sop_update', 'Suggest revised SOP wording', 'write', suggestion.shape,
    (a, c) => tx(db => proposeSop(db, c, a)),
    'Propose a replacement for one approved plain-text lesson. Use pageId and releaseId from list_sops, verify with read_page and reuse requestId on retry. Optional evidence requires those reads plus recall_observations and inspect_observation. Never edits the page, publishes or assigns.'),
];
