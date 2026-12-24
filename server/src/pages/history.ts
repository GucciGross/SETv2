import type { PoolClient } from 'pg';
import { randomUUID } from 'node:crypto';
import { pool, q, one } from '../db.js';
import { docToMd, mdToDoc } from '../lib/markdown.js';
import { bus } from '../lib/events.js';
import { allowEdit } from '../spaces/resource-rules.js';
import { requestHash, setWriter, writerIdentity } from './writer.js';
import { syncLinks, relinkSpace } from './routes.js';

export function conflict(message = 'This item changed. Compare the latest revision before saving.', statusCode = 409): never {
  throw Object.assign(new Error(message), { statusCode });
}
export type VersionCheck = { baseId?: string; requestId?: string };
type Edit = VersionCheck & {
  expectedReleaseId?: string | null;
  title?: string; icon?: string | null; sortOrder?: number; parentId?: string | null;
  markdown?: string; content?: any; revision?: string; restore?: string; append?: string;
};

export async function writeTransaction<T>(run: (db: PoolClient) => Promise<T>) {
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    const result = await run(db);
    await db.query('COMMIT');
    return result;
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally { db.release(); }
}

// Serialize the retry check with the mutation. A key cannot be reused for
// different text, a different resource or a different agent of this sponsor.
export async function prepareWrite(db: PoolClient, space: string, user: string, kind: 'page' | 'file' | 'memory',
  id: string | null, input: VersionCheck, operation?: 'restore' | 'replace') {
  const key = input.requestId ?? randomUUID();
  const hash = requestHash(input);
  const writer = writerIdentity({ user, key, hash, operation });
  await setWriter(db, writer);
  if (!input.requestId) return;
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', ['write:' + space + ':' + key]);
  const { rows: [prior] } = await db.query(`SELECT id,kind,resource_id,request_hash FROM knowledge_revisions
    WHERE space_id=$1 AND retry_key=$2 AND actor_id=$3 AND sponsor_id=$4 LIMIT 1`,
    [space, key, writer.agent ?? user, user]);
  if (prior && (prior.kind !== kind || prior.request_hash !== hash || (id && prior.resource_id !== id)))
    conflict('This retry key was used for another change.');
  return prior as { id: string; resource_id: string } | undefined;
}

const fields = '*,CASE WHEN NOT is_template THEN md5(markdown) END AS revision';

export async function editPage(space: string, user: string, id: string, input: Edit, markdownOnly = false) {
  const { page, renamed, changed } = await writeTransaction(async db => {
    const prior = await prepareWrite(db, space, user, 'page', id, input, input.restore ? 'restore' : undefined);
    const { rows: [live] } = await db.query(`SELECT ${fields} FROM pages
      WHERE id=$1 AND space_id=$2 AND deleted_at IS NULL FOR UPDATE`, [id, space]);
    if (!live) conflict('Page unavailable.', 404);
    if (!await allowEdit(space, user, 'pages', id, false, db)) conflict('Collection edit permission required.', 403);
    if (prior && live.history_id === prior.id) return { page: live, changed: false, renamed: false };
    if (prior || (input.baseId && input.baseId !== live.history_id) ||
        (input.revision && input.revision !== live.revision)) conflict();
    // Approval takes the same source page lock, including for a release
    // that changes another lesson while this page text stays identical.
    if (input.expectedReleaseId !== undefined) {
      const { rows: [current] } = await db.query(
        'SELECT release_id FROM procedure_guidance WHERE space_id=$1 AND page_id=$2', [space, id]);
      if ((current?.release_id ?? null) !== input.expectedReleaseId)
        conflict('The approved release changed. Review the current procedure before applying this draft.');
    }
    let edit = input;
    if (input.restore) {
      const { rows: [v] } = await db.query(`SELECT base_snapshot FROM knowledge_revisions
        WHERE id=$1 AND kind='page' AND space_id=$2 AND resource_id=$3`, [input.restore, space, id]);
      const before = v?.base_snapshot;
      if (!before) conflict('Earlier version unavailable.', 404);
      edit = { title: before.title, icon: before.icon, sortOrder: before.sort_order, parentId: before.parent_id,
        content: before.content, markdown: before.markdown };
    }
    if (edit.parentId) {
      const parent = await db.query(`WITH RECURSIVE tree AS (
        SELECT id,parent_id FROM pages WHERE id=$1 AND space_id=$2 AND deleted_at IS NULL
        UNION SELECT p.id,p.parent_id FROM pages p JOIN tree t ON p.id=t.parent_id WHERE p.space_id=$2
      ) SELECT 1 FROM tree HAVING count(*)>0 AND NOT bool_or(id=$3)`, [edit.parentId, space, id]);
      if (!parent.rowCount) conflict('The original parent is missing or would create a cycle.');
    }
    let markdown = edit.markdown;
    if (edit.append !== undefined) markdown = (live.markdown ? live.markdown + '\n\n' : '') + edit.append;
    if (markdownOnly && markdown !== undefined && markdown !== live.markdown && live.content !== null) {
      const same = await db.query('SELECT $1::jsonb=$2::jsonb ok',
        [JSON.stringify(live.content), JSON.stringify(mdToDoc(live.markdown))]);
      if (!same.rows[0].ok) conflict('This page has rich content. Review it in SET before replacing it.');
    }
    const content = edit.content !== undefined ? edit.content
      : markdown === undefined || (markdown === live.markdown && !input.restore) ? live.content : mdToDoc(markdown);
    if (markdown === undefined) markdown = edit.content !== undefined ? docToMd(edit.content) : live.markdown;
    const { rows: [saved] } = await db.query(`UPDATE pages SET title=$2,icon=$3,parent_id=$4,sort_order=$5,
        markdown=$6,content=$7,updated_at=now() WHERE id=$1 RETURNING ${fields}`,
      [id, edit.title ?? live.title, edit.icon === undefined ? live.icon : edit.icon,
        edit.parentId === undefined ? live.parent_id : edit.parentId, edit.sortOrder ?? live.sort_order,
        markdown, JSON.stringify(content)]);
    if (saved.history_id === live.history_id) return { page: saved, changed: false, renamed: false };
    const agent = writerIdentity({ user });
    // Keep historical API and activity links readable under the same UUID.
    await db.query(`INSERT INTO page_versions(id,page_id,space_id,title,markdown,edited_by,agent_id,agent_name,agent_tool,result_markdown)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, [saved.history_id,id,space,live.title,live.markdown,user,
      agent.agent,agent.name,agent.tool,markdown]);
    if (agent.agent) await db.query(`INSERT INTO activities(space_id,user_id,type,payload) VALUES($1,$2,'agent_edit',$3)`,
      [space, user, { agentId: agent.agent, agentName: agent.name, tool: agent.tool,
        pageId: id, title: saved.title, versionId: saved.history_id }]);
    await syncLinks(id, space, markdown!, async (sql, args) => (await db.query(sql,args)).rows);
    return { page: saved, changed: true, renamed: saved.title !== live.title };
  });
  if (changed) {
    if (renamed) await relinkSpace(space);
    bus.publish({ spaceId: space, type: 'page_updated', payload: { pageId: id } });
  }
  return page;
}

export function pageHistory(space: string, id: string, offset: number) {
  return q(`SELECT v.id,v.base_id,v.actor_id,v.sponsor_id AS edited_by,v.source,v.operation,
      v.agent_name,v.tool AS agent_tool,v.created_at,v.retry_key,
      v.base_snapshot->>'title' AS title,v.result_snapshot->>'title' AS result_title,
      v.base_snapshot->'content' IS DISTINCT FROM v.result_snapshot->'content' AS rich_changed,
      length(v.base_snapshot->>'markdown') AS size,u.name AS edited_by_name
    FROM knowledge_revisions v LEFT JOIN users u ON u.id=v.sponsor_id
    WHERE v.space_id=$1 AND v.kind='page' AND v.resource_id=$2 AND v.base_snapshot IS NOT NULL
    ORDER BY v.seq DESC LIMIT 100 OFFSET $3`, [space,id,offset]);
}

export function pageChange(space: string, id: string, version: string) {
  return one(`SELECT id,base_id,created_at,operation,source,base_snapshot,result_snapshot,
      base_snapshot->>'title' AS title,base_snapshot->>'markdown' AS markdown,
      result_snapshot->>'markdown' AS result_markdown
    FROM knowledge_revisions WHERE space_id=$1 AND kind='page' AND resource_id=$2 AND id=$3
    UNION ALL SELECT id,NULL,created_at,'legacy','unknown',NULL,NULL,title,markdown,result_markdown
      FROM page_versions WHERE space_id=$1 AND page_id=$2 AND id=$3 LIMIT 1`, [space,id,version]);
}
