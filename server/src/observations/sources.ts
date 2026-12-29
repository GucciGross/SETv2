import type { PoolClient } from 'pg';
import { pool } from '../db.js';
import { actor, allowed, fail, type Ctx } from '../operations/core.js';
import { readNote } from '../notes/service.js';

type DB = Pick<PoolClient, 'query'>;
export function caller(c: Ctx) {
  const a = actor(c);
  if (!a && !c.personal) fail('Open Memory in your session or use a scoped installation.', 403);
  return a;
}
export function readTool(sourceKind: string) {
  return sourceKind === 'note' ? 'read_private_note' : 'read_page';
}

export async function observationAgents(db: DB, c: Ctx, sourceKind: string, sourceId: string) {
  const names = ['recall_observations', readTool(sourceKind)];
  const { rows } = await db.query(
    `SELECT a.id,coalesce(a.label,cl.client_name,'Content API') AS name,
      a.policy,a.allowed_tools,a.review_tools
    FROM workspace_agents a JOIN memberships m USING(space_id,user_id) JOIN users u ON u.id=a.user_id
    LEFT JOIN mcp_clients cl ON cl.client_id=a.client_id
    WHERE a.space_id=$1 AND a.user_id=$2 AND a.revoked_at IS NULL AND a.policy<>'paused'
    AND ((a.api_id IS NOT NULL AND a.api_expires_at>now() AND a.api_session_version=u.session_version
      AND 'tools:call'=ANY(a.api_scopes) AND a.api_tools @> $3::text[]
      AND NOT EXISTS (SELECT 1 FROM revoked_sessions r WHERE r.session_id=a.api_session AND r.expires_at>now())
      AND (m.role='owner' OR coalesce((m.access_rules->>'contentApi')::boolean,true)))
    OR (EXISTS(SELECT 1 FROM mcp_tokens t WHERE t.agent_id=a.id AND t.status='active'
        AND 'mcp:read'=ANY(string_to_array(t.scope,' ')))
      AND (m.role='owner' OR coalesce((m.access_rules->>'mcpUse')::boolean,true))))
    AND ($4='page' OR EXISTS(SELECT 1 FROM note_access g
      JOIN memory_link_pages n USING(link_id,source_key) JOIN memory_links l ON l.id=n.link_id
      WHERE g.agent_id=a.id AND l.mode='notes' AND l.user_id=a.user_id AND l.space_id=a.space_id
      AND n.page_id=$5 AND NOT (n.note_details->>'archived')::boolean))
    ORDER BY name,a.id`,
    [c.spaceId, c.userId, names, sourceKind, sourceId],
  );
  return rows
    .filter((r) => names.every((name) => allowed(r, name, true)))
    .map(({ id, name }) => ({ id, name }));
}

export async function source(
  c: Ctx,
  sourceKind: 'page' | 'note',
  sourceId: string,
  db: DB = pool,
  agentId = caller(c)?.id,
) {
  const root = '/app/space/' + c.spaceId;
  if (sourceKind === 'note') {
    const note = await readNote(c, sourceId, agentId, db);
    if (note.archived) fail('This note is no longer available.', 404);
    return {
      sourceKind,
      sourceId,
      revision: note.baseId,
      releaseId: null,
      markdown: note.markdown,
      title: note.title,
      url: root + '/notes/' + sourceId,
    };
  }
  const {
    rows: [row],
  } = await db.query(
    `SELECT title,markdown,revision,release_id AS "releaseId",edition_url AS url
    FROM guidance_pages WHERE space_id=$1 AND id=$2 AND NOT is_template AND NOT superseded
      AND (release_id IS NULL OR edition_url IS NOT NULL)`,
    [c.spaceId, sourceId],
  );
  if (!row) fail('Choose a current page or an available approved edition.', 404);
  return {
    sourceKind,
    sourceId,
    revision: row.revision as string,
    releaseId: row.releaseId as string | null,
    markdown: row.markdown as string,
    title: row.title as string,
    url: row.url ?? root + '/page/' + sourceId,
  };
}
