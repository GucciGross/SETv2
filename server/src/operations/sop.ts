import type { PoolClient } from 'pg';
import { z } from 'zod';
import { q } from '../db.js';
import { assertTrainingMarkdown, DocumentError } from '../learning/documents.js';
import { needsEditor } from '../learning/lessonContent.js';
import { allowEdit } from '../spaces/resource-rules.js';
import { getSurfaces } from '../surfaces.js';
import { actor, fail, hash, id, offset, operation, tx, type Ctx } from './core.js';

const suggestion = z.object({
  pageId: id, releaseId: id, requestId: id,
  reason: z.string().trim().min(1).max(500).regex(/^[^\p{Cc}]+$/u),
  markdown: z.string().trim().min(1).max(200000),
  sourceId: id.optional().describe('Supporting notebook source in the same workspace.'),
}).strict();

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

  const fingerprint = hash([a, actor(c)?.id ?? null]);
  const { rows: [saved] } = await db.query(`INSERT INTO sop_suggestions
    (space_id,path_id,page_id,release_id,history_id,author,agent_id,source_id,request_id,fingerprint,reason,markdown)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT DO NOTHING RETURNING id`,
    [c.spaceId, page.path_id, a.pageId, a.releaseId, page.history_id, c.userId, actor(c)?.id ?? null,
      a.sourceId ?? null, a.requestId, fingerprint, a.reason, a.markdown]);
  const row = saved ?? (await db.query(`SELECT id FROM sop_suggestions WHERE space_id=$1 AND author=$2 AND request_id=$3
    AND fingerprint=$4 AND dismissed_at IS NULL AND history_id=$5`, [c.spaceId, c.userId, a.requestId, fingerprint, page.history_id])).rows[0];
  if (!row) fail('That request ID belongs to a changed or dismissed suggestion.');
  return { suggestionId: row.id, pathId: page.path_id, pageId: page.id, status: 'needs_review', repeated: !saved,
    reviewUrl: review(c.spaceId, page.path_id, row.id) };
}

export const sopTools = [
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
    'Propose a full replacement for one approved plain-text lesson. Use pageId and releaseId from list_sops, verify with read_page, and reuse requestId on retry. The author and owners can review it in SET. Never edits the page, publishes or assigns.'),
];
