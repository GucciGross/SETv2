import type { PoolClient } from 'pg';
import type { Actor } from '../mcp/actor.js';
import { activeSpaceSql } from '../lib/cloud-access.js';
import { allowed, fail, type Ctx } from './core.js';

// An installation can have two credentials with different scopes. Select
// one by the authenticated actor, never by the presence of another grant.
export async function currentConnection(db: PoolClient, c: Ctx, a: Actor, lockWrite = false) {
  if (!a.apiId && !a.tokenId) fail('Use a current connection.', 403);
  const {
    rows: [current],
  } = await db.query(
    `SELECT a.policy,a.allowed_tools,a.review_tools,a.api_tools
      FROM workspace_agents a JOIN memberships m USING(space_id,user_id) JOIN users u ON u.id=m.user_id
      WHERE a.space_id=$1 AND a.user_id=$2 AND a.id=$3 AND a.revoked_at IS NULL AND m.role=$4
      AND ` +
      activeSpaceSql('m.space_id') +
      ` AND (m.role='owner' OR coalesce((m.access_rules->>$7::text)::boolean,true))
      AND CASE WHEN $5::uuid IS NOT NULL THEN a.api_id=$5 AND a.api_expires_at>now()
        AND a.api_session_version=u.session_version AND 'tools:call'=ANY(a.api_scopes)
        AND NOT EXISTS(SELECT 1 FROM revoked_sessions r WHERE r.session_id=a.api_session AND r.expires_at>now())
      ELSE EXISTS(SELECT 1 FROM mcp_tokens t WHERE t.agent_id=a.id AND t.id=$6 AND t.status='active'
        AND 'mcp:read'=ANY(string_to_array(t.scope,' '))
        ${lockWrite ? "AND 'mcp:write'=ANY(string_to_array(t.scope,' ')) FOR SHARE OF t" : ''}) END
        ${lockWrite ? 'FOR SHARE OF a,m' : ''}`,
    [c.spaceId, c.userId, a.id, c.role, a.apiId, a.tokenId, a.apiId ? 'contentApi' : 'mcpUse'],
  );
  if (!current) fail('Connection is no longer active.', 403);
  return current;
}

// Recheck after waiting for the mutation lock. Permission to suggest a
// correction or assign someone is always explicit, even in a write session.
export async function requireNamedAction(
  db: PoolClient,
  c: Ctx,
  a: Actor | undefined,
  action: 'handoff_issue' | 'propose_observation_correction',
  reads: string[],
  writes: string[] = [],
) {
  if (!a || a.tool !== action || c.role === 'viewer') fail('Use an authorized connection.', 403);
  const current = await currentConnection(db, c, a, true);
  const named = a.apiId ? current.api_tools : current.allowed_tools;
  const permits = (name: string, read: boolean) =>
    allowed(current, name, read) && (!a.apiId || named?.includes(name));
  if (
    current.policy !== 'granted' ||
    !named?.includes(action) ||
    ![action, ...writes].every((name) => permits(name, false)) ||
    !reads.every((name) => permits(name, true))
  )
    fail('Check the connection’s grants for ' + action + ' and its required tools.', 403);
}
