import { setWriter } from '../pages/writer.js';
import type { PoolClient } from 'pg';
import { one, pool, q } from '../db.js';
import { activeSpaceSql } from '../lib/cloud-access.js';
import { bus } from '../lib/events.js';
import { mdToDoc } from '../lib/markdown.js';
import { assertTrainingMarkdown } from '../learning/documents.js';
import { syncLinks } from '../pages/routes.js';
import { recordActivity } from '../team/activity.js';
import { DraftError, fromPages, verifySnapshots, type Content, type Source, type SourcePage } from './content.js';

export type Scope = { spaceId: string; userId: string };
type Key = Scope & { id: string };
type Row = {
  id: string; version: number; content: Content; updatedAt: Date; publishedPageId: string | null;
};
const fields = 'id, version, updated_at AS "updatedAt", published_page_id AS "publishedPageId"';
const match = 'space_id=$1 AND author_id=$2 AND id=$3';
const key = ({ spaceId, userId, id }: Key) => [spaceId, userId, id];
const detail = ({ content, ...metadata }: Row) => ({ ...content, ...metadata });
const changed = () => new DraftError('This draft changed or was discarded. Keep your edits and check My drafts before retrying.', 409);

export async function readSources(spaceId: string, ids: string[], db?: PoolClient) {
  if (!ids.length) return [];
  const sql = `SELECT id, title, markdown FROM pages WHERE space_id=$1 AND id=ANY($2::uuid[])
    AND NOT is_template AND deleted_at IS NULL ORDER BY id`;
  const rows = db ? (await db.query<SourcePage>(sql + ' FOR SHARE', [spaceId, ids])).rows
    : await q<SourcePage>(sql, [spaceId, ids]);
  return fromPages(ids, rows);
}

export async function checkSources(spaceId: string, sources: Source[], db?: PoolClient) {
  const ids = sources.filter(s => s.kind === 'page').map(s => s.id);
  verifySnapshots(sources, await readSources(spaceId, ids, db));
}

export async function listDrafts({ spaceId, userId }: Scope) {
  return q(`SELECT ${fields}, content->>'title' AS title FROM page_drafts
    WHERE space_id=$1 AND author_id=$2 AND content IS NOT NULL ORDER BY updated_at DESC, id`, [spaceId, userId]);
}

export async function getDraft(scope: Key) {
  const row = await one<Row>(`SELECT ${fields}, content FROM page_drafts WHERE ${match} AND content IS NOT NULL`, key(scope));
  if (!row) throw new DraftError('Draft not found.', 404);
  return detail(row);
}

export async function saveDraft(scope: Key, version: number, content: Content) {
  const params = [...key(scope), JSON.stringify(content)];
  const saved = version === 0
    ? await one<Row>(`INSERT INTO page_drafts (space_id,author_id,id,content) VALUES ($1,$2,$3,$4::jsonb)
        ON CONFLICT DO NOTHING RETURNING ${fields}, content`, params)
    : await one<Row>(`UPDATE page_drafts SET content=$4::jsonb, version=version+1, updated_at=now()
        WHERE ${match} AND version=$5 AND content <> $4::jsonb AND published_page_id IS NULL
        RETURNING ${fields}, content`, [...params, version]);
  if (saved) return detail(saved);
  // An identical retry after a lost response is safe. A newer draft, a
  // publication, or a tombstone must never be replaced by a late save.
  const replay = await one<Row>(`SELECT ${fields}, content FROM page_drafts WHERE ${match}
    AND content=$4::jsonb AND published_page_id IS NULL AND version IN ($5::int,$5::int+1)`, [...params, version]);
  if (!replay) throw changed();
  return detail(replay);
}

export async function discardDraft(scope: Key, version: number) {
  const params = [...key(scope), version];
  const discarded = await one(`UPDATE page_drafts SET content=NULL, version=version+1, updated_at=now()
    WHERE ${match} AND version=$4 AND content IS NOT NULL RETURNING id`, params);
  if (!discarded && !await one(`SELECT 1 FROM page_drafts WHERE ${match} AND version=$4::int+1 AND content IS NULL`, params)) {
    throw changed();
  }
  return { ok: true };
}

export async function publishCopy(scope: Key, version: number) {
  const { spaceId, userId } = scope;
  const db = await pool.connect();
  let pageId: string;
  try {
    await db.query('BEGIN');
    await setWriter(db);
    const access = await db.query(`SELECT 1 FROM memberships WHERE space_id=$1 AND user_id=$2
      AND (role IN ('owner','editor') OR ((access_rules->>'drafts')::boolean AND (access_rules->>'pages')::boolean)) AND ${activeSpaceSql('space_id')} FOR SHARE`, [spaceId, userId]);
    if (!access.rowCount) throw new DraftError('Editor access required.', 403);
    const { rows: [draft] } = await db.query<Row>(`SELECT ${fields}, content FROM page_drafts
      WHERE ${match} AND content IS NOT NULL FOR UPDATE`, key(scope));
    if (!draft) throw new DraftError('Draft not found.', 404);
    if (draft.version !== version) throw changed();
    if (draft.publishedPageId) {
      await db.query('COMMIT');
      return { pageId: draft.publishedPageId };
    }
    const { text, sources } = draft.content;
    const title = draft.content.title.trim();
    if (!title || !text.trim()) throw new DraftError('Give the copy a title and some text.');
    assertTrainingMarkdown(text);
    await checkSources(spaceId, sources, db);
    // The database assigns a fresh page ID. There is deliberately no target
    // field or update path, including when the title matches a source.
    const created = await db.query<{ id: string }>(`INSERT INTO pages (space_id,title,markdown,content,created_by)
      VALUES ($1,$2,$3,$4::jsonb,$5) RETURNING id`, [spaceId, title, text, JSON.stringify(mdToDoc(text)), userId]);
    pageId = created.rows[0].id;
    if (text.includes('[[')) await syncLinks(pageId, spaceId, text, async (sql, args) => (await db.query(sql, args)).rows);
    await db.query(`UPDATE page_drafts SET published_page_id=$4, updated_at=now() WHERE ${match}`, [...key(scope), pageId]);
    await db.query('COMMIT');
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally { db.release(); }
  bus.publish({ spaceId, type: 'page_created', payload: { pageId } });
  void recordActivity(spaceId, userId, 'page_created', { pageId });
  return { pageId };
}
