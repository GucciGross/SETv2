import type { PoolClient } from 'pg';
import { one } from '../db.js';
import { pageActor } from '../mcp/actor.js';

export const collectionEditDenied = 'Collection edit permission required.';

// A row's backing page and its database can each impose a restriction.
const targets: Record<string, string> = {
  pages: "SELECT 'pages', $1::uuid UNION SELECT 'databases',database_id FROM db_rows WHERE page_id=$1",
  db_rows:
    "SELECT 'databases',database_id FROM db_rows WHERE id=$1 UNION SELECT 'pages',page_id FROM db_rows WHERE id=$1",
  db_views: "SELECT 'databases',database_id FROM db_views WHERE id=$1",
  databases: "SELECT 'databases',$1::uuid",
  learning_paths: "SELECT 'learning_paths',$1::uuid",
  files: "SELECT 'files',$1::uuid UNION SELECT 'files',series_id FROM files WHERE id=$1 AND series_id IS NOT NULL",
  share_links: "SELECT 'pages',page_id FROM share_links WHERE id=$1",
};
export async function allowEdit(space: string, user: string, kind: string, id: string, delegated = false, client?: PoolClient) {
  const target = targets[kind];
  if (!target) return true;
  const agent = pageActor(space, user)?.id;
  const read = client ? async (sql: string, args: unknown[]) => (await client.query(sql, args)).rows[0] : one;
  const denied = await read(
    `WITH targets(kind,id) AS (${target})
 SELECT 1 AS blocked FROM targets t JOIN resource_rules b ON b.resource_id=t.id AND b.kind=t.kind
 JOIN knowledge_collections c ON c.id=b.collection_id
 WHERE c.space_id<>$2 OR NOT EXISTS (
 SELECT 1 FROM memberships m WHERE m.space_id=$2 AND m.user_id=$3 AND
 (m.role='owner' OR (m.role='editor' AND EXISTS (
 SELECT 1 FROM collection_grants g JOIN collection_roles r ON r.id=g.role_id
 WHERE g.collection_id=c.id AND g.kind='user' AND g.principal=$3 AND r.can_edit)))
 AND (CASE WHEN $4::uuid IS NULL THEN NOT $5::boolean ELSE EXISTS(
 SELECT 1 FROM collection_grants g JOIN collection_roles r ON r.id=g.role_id
 JOIN workspace_agents a ON a.id=g.principal AND a.space_id=$2 AND a.user_id=$3
 WHERE g.collection_id=c.id AND g.kind='agent' AND g.principal=$4 AND r.can_edit AND a.policy IN ('granted','pages')
 ) END)) LIMIT 1`,
    [id, space, user, agent ?? null, delegated],
  );
  return !denied;
}
export async function assertEdit(space: string, user: string, kind: string, id: string, delegated = false) {
  if (!(await allowEdit(space, user, kind, id, delegated)))
    throw Object.assign(new Error(collectionEditDenied), { statusCode: 403 });
}
