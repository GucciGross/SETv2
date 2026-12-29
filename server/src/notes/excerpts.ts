import type { PoolClient } from 'pg';
import { q } from '../db.js';
import { conflict } from '../pages/history.js';
import { library, readNote, type Owner } from './service.js';

export type Origin = { noteId: string; baseId: string };

export function locatePassage(markdown: string, passage: string) {
  // Links to private files or other private records have no place on a
  // team page. A reference in code is also sensitive in a public excerpt.
  if (/\[\[|\/api\/files\/|\/app\/space\/|!\[|\]\s*\(|<\s*(?:img|a|video|audio)\b/i.test(passage))
    conflict('Choose plain text without links, attachments or embedded content.', 422);
  const start = markdown.indexOf(passage);
  if (start < 0) conflict('That passage is missing. Reopen the saved note and select it again.');
  if (markdown.indexOf(passage, start + 1) !== -1)
    conflict('That passage appears more than once. Include enough surrounding text to identify it.', 422);
  return start;
}

// Inside the idempotent createPage transaction, before any activity or
// links are published. Recheck the saved note under the normal library lock.
export async function recordExcerpt(
  db: PoolClient,
  owner: Owner,
  origin: Origin,
  page: { id: string; history_id: string; markdown: string },
) {
  const link = await library(db, owner);
  const n = await readNote(owner, origin.noteId, undefined, db, true);
  if (n.archived || n.baseId !== origin.baseId)
    conflict('The note changed. Open the latest version and select the passage again.');
  const start = locatePassage(n.markdown, page.markdown);
  const write = await db.query(
    `INSERT INTO private_note_excerpts(space_id,link_id,author,note_id,note_revision,page_id,page_revision,start_offset,characters)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT DO NOTHING`,
    [
      owner.spaceId,
      link,
      owner.userId,
      n.id,
      n.baseId,
      page.id,
      page.history_id,
      start,
      page.markdown.length,
    ],
  );
  if (!write.rowCount)
    conflict('You already shared this passage. Open Links and backlinks to find the page.');
}

export async function listExcerpts(owner: Owner, noteId: string, offset: number) {
  await readNote(owner, noteId);
  const rows = await q(
    `SELECT x.note_revision AS "noteRevision",x.page_id AS "pageId",x.page_revision AS "pageRevision",
        x.created_at AS "createdAt",x.start_offset AS "start",x.characters,x.author,
        p.title, CASE WHEN p.id IS NULL THEN 'unavailable' WHEN p.history_id=x.page_revision THEN 'current'
          ELSE 'changed' END AS status
     FROM private_note_excerpts x JOIN memory_links l ON l.id=x.link_id AND l.space_id=x.space_id
     LEFT JOIN pages p ON p.space_id=x.space_id AND p.id=x.page_id AND p.deleted_at IS NULL
     WHERE x.space_id=$1 AND x.note_id=$2 AND x.author=$3 AND l.user_id=$3 AND l.mode='notes'
     ORDER BY x.created_at DESC,x.page_id LIMIT 21 OFFSET $4`,
    [owner.spaceId, noteId, owner.userId, offset],
  );
  return { excerpts: rows.slice(0, 20), nextOffset: rows.length > 20 ? offset + 20 : null };
}
