import { z } from 'zod';
import type { PoolClient } from 'pg';
import { pool } from '../db.js';
import { actor, allowed, fail, hash, id, operation, type Ctx } from '../operations/core.js';
import { activeSpaceSql } from '../lib/cloud-access.js';
import { accessible } from '../spaces/collections.js';
import { openSecret, sealSecret } from '../spaces/memorySecrets.js';

const name = 'sync_knowledge_changes';
const counter = z.string().regex(/^\d{1,19}$/);
const continuation = z.object({ after:counter, through:counter }).strict();
const options = {
  cursor:z.string().min(1).max(1024).optional(),
  limit:z.number().int().min(1).max(100).default(50),
  confirm:z.object({ conflicts:z.array(id).max(100) }).strict().optional(),
};
const request = z.object(options).strict();

// Every read and confirmation uses one database snapshot. Check the active
// credential even for a previously authorized JSON-RPC batch or tool call.
async function permissions(db:PoolClient,c:Ctx) {
  const a = actor(c);
  if (!a || (!a.apiId && !a.tokenId)) fail('Use an authorized installation.',403);
  const { rows:[current] } = await db.query(`
    SELECT a.policy,a.allowed_tools,a.review_tools,a.api_tools,a.sync_conflicts
    FROM workspace_agents a JOIN memberships m USING(space_id,user_id)
    JOIN users u ON u.id=m.user_id
    WHERE a.space_id=$1 AND a.user_id=$2 AND a.id=$3 AND a.revoked_at IS NULL
      AND m.role=$6 AND ` + activeSpaceSql('m.space_id') + `
      AND (m.role='owner' OR coalesce((m.access_rules->>$7::text)::boolean,true))
      AND (CASE WHEN $4::uuid IS NOT NULL THEN
        a.api_id=$4 AND a.api_expires_at>now() AND a.api_session_version=u.session_version
        AND 'tools:call'=ANY(a.api_scopes) AND 'sync_knowledge_changes'=ANY(a.api_tools)
        AND NOT EXISTS(SELECT 1 FROM revoked_sessions s WHERE s.session_id=a.api_session AND s.expires_at>now())
      ELSE EXISTS (SELECT 1 FROM mcp_tokens t WHERE t.agent_id=a.id AND t.id=$5
        AND t.status='active' AND 'mcp:read'=ANY(string_to_array(t.scope,' '))) END)`,
    [c.spaceId,c.userId,a.id,a.apiId,a.tokenId,c.role,a.apiId?'contentApi':'mcpUse']);
  if (!current || !allowed(current,name,true)) fail('Connection is no longer active.',403);
  const permits = (tool:string) => allowed(current,tool,true) && (!a.apiId || current.api_tools.includes(tool));
  const collections = permits('read_collection_note')
    ? (await accessible(c.spaceId,c.userId,a.id,db)).map(row=>row.id).sort() : [];
  const links = permits('recall_memory') ? (await db.query(`
    SELECT l.id FROM memory_access($1,$2) a JOIN memory_links l ON l.id=a.link_id
    WHERE l.agents ORDER BY l.id`,[c.spaceId,c.userId])).rows.map(r=>r.id) : [];
  const filters = [c.spaceId,a.id,permits('read_page'),permits('read_workspace_file'),collections,links];
  const binding = hash([c.userId,c.role,...filters]);
  return { filters,binding,known:current.sync_conflicts as string[],agent:a.id };
}

const visible = `space_id=$1 AND origin IS DISTINCT FROM $2 AND (
  (kind='page' AND $3) OR (kind='file' AND $4)
  OR (kind='collection' AND container_id=ANY($5::uuid[]))
  OR (kind='memory' AND container_id=ANY($6::uuid[])))`;

function unpack(binding:string,cursor?:string) {
  if (!cursor) return { after:'0', through:'0' };
  try {
    return continuation.parse(openSecret('connector-cursor',binding,cursor));
  } catch {
    fail('Invalid cursor or access changed. Clear the local view and start again.',409);
  }
}

async function replay(db:PoolClient,c:Ctx,input:z.infer<typeof request>) {
  const {filters,binding,known,agent} = await permissions(db,c);
  const {after,through} = unpack(binding,input.cursor);
  // Freeze a high-water mark while paging. Later commits belong to the next pass.
  const head = (await db.query('SELECT tick FROM connector_heads WHERE space_id=$1',[c.spaceId])).rows[0]?.tick ?? '0';
  if (BigInt(through)>BigInt(head)) fail('The workspace has been restored. Start a new sync.',409);
  const until = after===through ? head : through;
  const conflicts = [...new Set(input.confirm?.conflicts ?? known)];
  const unresolved = conflicts.length ? (await db.query(
    `SELECT event_id FROM connector_events WHERE ` + visible +
    ' AND tick<=$7 AND event_id=ANY($8::uuid[]) ORDER BY tick',[...filters,after,conflicts])).rows.map(r=>r.event_id) : [];
  if (input.confirm) {
    if (!input.cursor || unresolved.length!==conflicts.length) fail('Confirm only events from an authorized cursor.',400);
    const receipt = hash([input.cursor,unresolved]);
    await db.query(`UPDATE workspace_agents SET sync_tick=$2,sync_confirmed=$3,sync_conflicts=$4,
      synced_at=CASE WHEN $5 THEN now() ELSE synced_at END
      WHERE id=$1 AND sync_tick<=$2 AND sync_confirmed IS DISTINCT FROM $3`,
      [agent,after,receipt,unresolved,after===through && unresolved.length===0]);
  }
  const {rows} = await db.query(`SELECT tick,event_id AS "eventId",kind,resource_id AS "resourceId",
    CASE WHEN kind='collection' THEN container_id END AS "collectionId", file_id AS "fileId",operation
    FROM connector_events WHERE ` + visible +
    ' AND tick>$7 AND tick<=$8 ORDER BY tick LIMIT $9',[...filters,after,until,input.limit+1]);
  const more = rows.length>input.limit;
  if (more) rows.pop();
  const next = more ? rows[rows.length-1].tick : until;
  return {
    events:rows.map(({tick,...event})=>event),
    cursor:sealSecret('connector-cursor',binding,{after:next,through:until}),more,conflicts:unresolved,
  };
}

export const replayChanges = operation(name,'Resume authorized knowledge changes for this installation','read',options,
  async (input,c) => {
    const db = await pool.connect();
    try {
      await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
      const result = await replay(db,c,input);
      await db.query('COMMIT');
      return result;
    } catch (e) {
      await db.query('ROLLBACK');
      if ((e as {code?:string}).code==='40001') fail('Sync already advanced. Retry the last cursor.',409);
      throw e;
    } finally { db.release(); }
  },
  'Read ordered changes after a disconnect. Start without a cursor. Deduplicate by eventId and upsert by resourceId. '+
  'Read current content with read_page, read_workspace_file, read_collection_note or recall_memory. Remove deleted IDs locally. '+
  'Never write a received change back to SET. Persist the cursor with the local updates, then send it with confirm.conflicts '+
  'containing all unresolved event IDs. Continue while more is true. If access changes clear the local view and restart.');
