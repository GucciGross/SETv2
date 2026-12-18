import { q } from '../db.js';
import { mdToDoc } from '../lib/markdown.js';
import { assertTrainingMarkdown } from '../learning/documents.js';
import { syncLinks } from '../pages/routes.js';
import { bus } from '../lib/events.js';
import { assertEdit } from '../spaces/resource-rules.js';
import { z } from 'zod';
import { operation, id, offset, fail, actor, tx, audit, type Ctx } from './core.js';

const revision = z.string().regex(/^[a-f0-9]{32}$/);
export const batch = z
  .object({
    edits: z
      .array(z.object({ documentId: id, revision, markdown: z.string().max(200000) }).strict())
      .min(1)
      .max(25),
    preview: z.boolean().default(true),
  })
  .strict();
export const restore = z.object({ documentId: id, versionId: id, revision }).strict();
async function apply(c: Ctx, items: z.infer<typeof batch>['edits'], preview: boolean) {
  if (
    new Set(items.map((x) => x.documentId)).size !== items.length ||
    items.reduce((n, x) => n + x.markdown.length, 0) > 500000
  )
    fail('Use distinct documents and at most 500,000 characters.', 400);
  const a = actor(c);
  for (const item of items) {
    if (item.markdown) assertTrainingMarkdown(item.markdown);
    await assertEdit(c.spaceId, c.userId, 'pages', item.documentId, !c.personal);
  }
  const pages = await tx(async (db) => {
    const { rows } = await db.query(
      `SELECT id,title,markdown,md5(markdown) revision,content FROM pages
 WHERE space_id=$1 AND id=ANY($2::uuid[]) AND deleted_at IS NULL AND NOT is_template ORDER BY id FOR UPDATE`,
      [c.spaceId, items.map((x) => x.documentId)],
    );
    if (rows.length !== items.length) fail('Document unavailable.', 404);
    const changes = [];
    for (const p of rows) {
      const edit = items.find((x) => x.documentId === p.id)!;
      if (p.revision !== edit.revision && p.markdown !== edit.markdown)
        fail('Revision changed. Review the latest document.');
      const changed = p.markdown !== edit.markdown;
      if (
        changed &&
        p.content !== null &&
        !(
          await db.query('SELECT $1::jsonb=$2::jsonb same', [
            JSON.stringify(p.content),
            JSON.stringify(mdToDoc(p.markdown)),
          ])
        ).rows[0].same
      )
        fail('This document contains rich content. Edit it in SET.');
      let versionId: string | undefined;
      if (changed && !preview) {
        const history = await db.query(
          `INSERT INTO page_versions(page_id,space_id,title,markdown,edited_by,agent_id,agent_name,agent_tool,result_markdown) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
          [p.id, c.spaceId, p.title, p.markdown, c.userId, a?.id, a?.name, a?.tool, edit.markdown],
        );
        versionId = history.rows[0].id;
        await db.query('UPDATE pages SET markdown=$2,content=$3,updated_at=now() WHERE id=$1', [
          p.id,
          edit.markdown,
          JSON.stringify(mdToDoc(edit.markdown)),
        ]);
        await audit(db, c, 'document_changed', undefined, versionId);
        await syncLinks(
          p.id,
          c.spaceId,
          edit.markdown,
          async <T>(sql: string, values?: any[]) => (await db.query(sql, values)).rows as T[],
        );
      }
      changes.push({
        documentId: p.id,
        title: p.title,
        changed,
        versionId,
        previousRevision: p.revision,
        revision: (await db.query('SELECT md5($1::text) AS revision', [edit.markdown])).rows[0].revision,
      });
    }
    return changes;
  });
  for (const p of pages)
    if (p.versionId) {
      bus.publish({ spaceId: c.spaceId, type: 'page_updated', payload: { pageId: p.documentId } });
    }
  return { preview, pages };
}
export const documentTools = [
  operation(
    'bulk_update_documents',
    'Preview or atomically apply up to 25 Markdown edits',
    'write',
    batch.shape,
    ({ edits, preview }, c) => apply(c, edits, preview),
    'Defaults to preview. Pass the reviewed revisions from read_document and preview=false to commit. Rich content is protected.',
  ),
  operation(
    'list_document_revisions',
    'Inspect document edit history and agent attribution',
    'read',
    { documentId: id, offset },
    async (a, c) => ({
      revisions: await q(
        `SELECT v.id,v.created_at,v.edited_by,v.agent_id,v.agent_name,v.agent_tool,md5(v.markdown) as before,md5(v.result_markdown) as after,left(v.markdown,300) excerpt
 FROM page_versions v JOIN pages p ON p.id=v.page_id AND p.space_id=v.space_id WHERE p.deleted_at IS NULL AND v.space_id=$1 AND v.page_id=$2 ORDER BY v.created_at DESC,v.id LIMIT 50 OFFSET $3`,
        [c.spaceId, a.documentId, a.offset],
      ),
    }),
  ),
  operation(
    'read_document_revision',
    'Compare the Markdown before and after an edit',
    'read',
    { documentId: id, versionId: id },
    async (a, c) => {
      const [row] = await q(
        'SELECT v.id,v.markdown,v.result_markdown,v.agent_name,v.agent_tool,v.created_at FROM page_versions v JOIN pages p ON p.id=v.page_id AND p.space_id=v.space_id WHERE p.deleted_at IS NULL AND v.space_id=$1 AND v.page_id=$2 AND v.id=$3',
        [c.spaceId, a.documentId, a.versionId],
      );
      return row ?? fail('Revision unavailable.', 404);
    },
  ),
  operation(
    'restore_document_revision',
    'Restore the Markdown before one edit at the current revision',
    'write',
    restore.shape,
    async (a, c) => {
      const [v] = await q('SELECT markdown FROM page_versions WHERE space_id=$1 AND page_id=$2 AND id=$3', [
        c.spaceId,
        a.documentId,
        a.versionId,
      ]);
      if (!v) fail('Revision unavailable.', 404);
      return apply(c, [{ ...a, markdown: v.markdown }], false);
    },
  ),
];
