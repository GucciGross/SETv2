import { opsStamp, opsUri } from '../operations/alerts.js';
import { allowed } from '../operations/core.js';
import type { FastifyInstance } from 'fastify';
import { config } from '../config.js';
import { one, pool, q } from '../db.js';
import { canvasReads, canvasState, issueState, observationState, proposalReads, suggestionReads, suggestionState } from '../operations/surfaceReferences.js';
import { getRole } from '../lib/http.js';
import { connectionForToken, verifyMcpToken, scopeIncludes } from './oauth.js';
import { accessible } from '../spaces/collections.js';
import { createHash } from 'node:crypto';

export const surfaceUri = 'set://changes';
export async function surfaceStamp(space: string, user: string, agent: string, conn: Parameters<typeof allowed>[0]) {
  const can=(name:string)=>allowed(conn,name,true);
  // Never expose the global counter, including indirectly through a stamp
  // based on another member's private activity.
  const state=await one(`SELECT
    CASE WHEN $7 AND EXISTS(SELECT 1 FROM settings WHERE space_id=$1 AND data @> '{"surfaces":{"paths":true}}')
      THEN (SELECT max(tick) FROM connector_events WHERE space_id=$1 AND kind='procedure') END AS procedures,
    CASE WHEN $4 THEN (SELECT max(tick) FROM connector_events WHERE space_id=$1 AND kind='issue') END AS work,
    CASE WHEN $5 AND EXISTS(SELECT 1 FROM settings WHERE space_id=$1 AND data @> '{"surfaces":{"canvas":true}}')
      THEN (SELECT max(tick) FROM connector_events WHERE space_id=$1 AND kind='canvas') END AS canvas,
    CASE WHEN $6 THEN (SELECT md5(string_agg(n.page_id::text||n.history_id::text||g.can_edit::text,',' ORDER BY n.page_id))
      FROM note_access g JOIN memory_link_pages n USING(link_id,source_key)
      JOIN memory_links l ON l.id=n.link_id WHERE l.space_id=$1 AND l.user_id=$2 AND g.agent_id=$3 AND l.mode='notes'
      AND NOT (n.note_details->>'archived')::boolean) END AS notes`,
    [space,user,agent,can('read_issue'),can('read_canvas'),can('read_private_note'),can('list_sops')]);
  const work=can('read_issue') ? await issueState(pool,space) : null;
  const checkSuggestions = can('read_sop_suggestion') && suggestionReads.every(can);
  const checkProposals = can('read_observation_proposal') && proposalReads.every(can);
  const editor = (checkSuggestions || checkProposals) && ['editor','owner'].includes((await getRole(user,space)) ?? '');
  const memory=can('recall_observations')
    ? await observationState(pool,space,user,agent,can('read_page'),can('read_private_note'),editor && checkProposals) : null;
  const receipts=checkSuggestions && editor
    ? await suggestionState(pool,space,user,agent) : null;
  const linked=await canvasState(pool,space,canvasReads(can));
  return createHash('sha256').update(JSON.stringify([space,agent,state,work,memory,receipts,linked])).digest('hex');
}

export const knowledgeUri = 'set://knowledge';
export async function stamp(space: string, user: string, agent: string, includeMemory=false) {
  const collections = await accessible(space, user, agent);
  const state = await one(
    `SELECT COALESCE((SELECT tick FROM knowledge_clocks WHERE space_id=$1),0)::text AS pages,
  (SELECT md5(string_agg(id::text||':'||revision::text,',' ORDER BY id)) FROM collection_notes
   WHERE collection_id=ANY($2::uuid[])) AS notes`,
    [space, collections.map((c) => c.id)],
  );
  const memory = includeMemory ? await one(`SELECT md5(string_agg(l.id::text||':'||coalesce(last.tick,0)::text,',' ORDER BY l.id)) AS notes
    FROM memory_access($1,$2) a JOIN memory_links l ON l.id=a.link_id
    LEFT JOIN LATERAL (SELECT tick FROM connector_events WHERE space_id=$1 AND container_id=l.id AND kind='memory'
      ORDER BY tick DESC LIMIT 1) last ON true WHERE l.agents`,[space,user]) : null;
  return createHash('sha256')
    .update(JSON.stringify([state, collections,memory]))
    .digest('hex');
}

export async function subscribe(tokenId: string, enabled: boolean) {
  await q(
    enabled
      ? 'INSERT INTO mcp_subscriptions(token_id) VALUES($1) ON CONFLICT DO NOTHING'
      : 'DELETE FROM mcp_subscriptions WHERE token_id=$1',
    [tokenId],
  );
}

export function subscribeRoutes(app: FastifyInstance) {
  app.get('/mcp', async (req, reply) => {
    if (!config.mcpEnabled) return reply.code(404).send();
    const token = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1] ?? '';
    async function check() {
      const claims = verifyMcpToken(token);
      if (!claims || !scopeIncludes(claims.scope, 'mcp:read')) return null;
      const conn = await connectionForToken(token);
      if (
        !conn ||
        conn.status !== 'active' ||
        conn.policy === 'paused' ||
        !(await getRole(claims.sub, claims.space, 'mcpUse'))
      )
        return null;
      return { conn, claims };
    }
    if (!(await check())) return reply.code(401).send({ error: 'Active MCP grant required.' });
    if (!req.headers.accept?.includes('text/event-stream')) return reply.code(406).send();
    reply.hijack();
    const stream = reply.raw;
    stream.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-store',
      'X-Accel-Buffering': 'no',
    });
    stream.write(': connected\n\n');
    let last = '',
      lastOps = '',
      lastSurfaces = '',
      closed = false,
      timer: ReturnType<typeof setTimeout>;
    stream.on('close', () => {
      closed = true;
      clearTimeout(timer);
    });
    async function poll() {
      try {
        const active = await check();
        if (!active) {
          stream.end();
          return;
        }
        const { conn, claims } = active;
        const surfaces = allowed(conn,'sync_surface_changes',true) &&
          await one('SELECT 1 FROM surface_subscriptions WHERE token_id=$1',[conn.token_id])
          ? await surfaceStamp(claims.space, claims.sub, conn.agent_id, conn) : '';
        if (closed) return;
        if (surfaces && surfaces!==lastSurfaces && !stream.write('event: message\ndata: '+
          JSON.stringify({jsonrpc:'2.0',method:'notifications/resources/updated',params:{uri:surfaceUri}})+'\n\n')) {
          stream.end();
          return;
        }
        lastSurfaces=surfaces;
        const watching =
          allowed(conn, 'get_agent_updates', true) &&
          (await one('SELECT 1 FROM operations_subscriptions WHERE token_id=$1', [conn.token_id]));
        const ops = watching ? await opsStamp(claims.space, claims.sub, conn.agent_id) : '';
        if (
          !closed &&
          ops &&
          ops !== lastOps &&
          !stream.write(
            'event: message\ndata: ' +
              JSON.stringify({
                jsonrpc: '2.0',
                method: 'notifications/resources/updated',
                params: { uri: opsUri },
              }) +
              '\n\n',
          )
        ) {
          stream.end();
          return;
        }
        lastOps = ops;
        const sub =
          allowed(conn, 'search_intelligence', true) &&
          (await one('SELECT subscribed_at FROM mcp_subscriptions WHERE token_id=$1', [conn.token_id]));
        if (!sub) last = '';
        const next = sub ? await stamp(claims.space, claims.sub, conn.agent_id,allowed(conn,'recall_memory',true)) : '';
        if (closed) return;
        const packet =
          next !== last
            ? 'event: message\ndata: ' +
              JSON.stringify({
                jsonrpc: '2.0',
                method: 'notifications/resources/updated',
                params: { uri: knowledgeUri },
              }) +
              '\n\n'
            : ': keepalive\n\n';
        if (!stream.write(packet)) {
          stream.end();
          return;
        }
        last = next;
        timer = setTimeout(poll, 5000);
      } catch {
        stream.end();
      }
    }
    await poll();
  });
}
