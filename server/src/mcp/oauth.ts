import crypto from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import type { PoolClient } from 'pg';
import jwt from 'jsonwebtoken';
import { one, q } from '../db.js';
import { config } from '../config.js';
import { getUser } from '../lib/http.js';

/**
 * First-party OAuth 2.1 authorization server for MCP (RFC 9728 + 7591 + PKCE S256).
 * Access/refresh tokens are JWTs carrying { sub, space, scope, client_id, jti };
 * the raw values are also stored hashed so operators can revoke them.
 */

export interface McpTokenClaims {
  sub: string;
  space: string;
  scope: string;
  client_id: string;
  jti: string;
  typ: 'access' | 'refresh';
}

const sha = (v: string) => crypto.createHash('sha256').update(v).digest('hex');

export function issuerUrl(req: FastifyRequest): string {
  // Use the configured origin, including its port, across all proxies.
  if (config.appUrl) return new URL(config.appUrl).origin;
  // An empty APP_URL is used by the dual HTTP/HTTPS local ingress fixture.
  const host = req.headers.host ?? '';
  if (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host)) throw new Error('Configure APP_URL for MCP');
  return (req.headers['x-forwarded-proto'] === 'https' ? 'https' : req.protocol) + '://' + host;
}

export function verifyMcpToken(token: string): McpTokenClaims | null {
  try {
    const claims = jwt.verify(token, config.jwtSecret) as any;
    if (claims.typ !== 'access') return null;
    return claims as McpTokenClaims;
  } catch {
    return null;
  }
}

export async function issueTokenPair(userId: string, spaceId: string, clientId: string, scope: string,
  previous?: string, installationDb?: PoolClient) {
  const access = jwt.sign({ sub: userId, space: spaceId, scope, client_id: clientId, typ: 'access' }, config.jwtSecret, {
    expiresIn: '12h',
    jwtid: crypto.randomUUID(),
  });
  const refresh = jwt.sign({ sub: userId, space: spaceId, scope, client_id: clientId, typ: 'refresh' }, config.jwtSecret, {
    expiresIn: '30d',
    jwtid: crypto.randomUUID(),
  });
  const args = [userId, spaceId, clientId, scope, sha(access), sha(refresh)];
  const insert = `INSERT INTO mcp_tokens (user_id, space_id, client_id, scope, token_hash, refresh_hash)
    VALUES ($1, $2, $3, $4, $5, $6) RETURNING agent_id`;
  const saved = previous
    ? await one(`WITH installation AS (
        SELECT a.id FROM workspace_agents a JOIN mcp_tokens t ON t.agent_id=a.id
        WHERE t.refresh_hash=$7 AND t.user_id=$1 AND t.space_id=$2 AND t.client_id=$3
          AND a.revoked_at IS NULL AND a.policy<>'paused' FOR UPDATE OF a
      ), used AS (
        UPDATE mcp_tokens SET status = 'revoked'
        WHERE refresh_hash=$7 AND status='active' AND agent_id IN (SELECT id FROM installation)
        RETURNING agent_id
      ) INSERT INTO mcp_tokens(user_id,space_id,client_id,scope,token_hash,refresh_hash,agent_id)
        SELECT $1,$2,$3,$4,$5,$6,agent_id FROM used RETURNING agent_id`, [...args,sha(previous)])
    : installationDb ? (await installationDb.query<{ agent_id: string }>(insert, args)).rows[0] : await one(insert, args);
  if (!saved) throw Object.assign(new Error('Inactive refresh token'), { code: 'invalid_grant' });
  return { access_token: access, refresh_token: refresh, token_type: 'Bearer', expires_in: 12 * 3600, scope, installation_id: saved.agent_id };
}

export async function touchToken(accessToken: string, userId: string, clientId: string) {
  await q(
    `UPDATE mcp_tokens SET last_used_at = now() WHERE token_hash = $1 AND user_id = $2`,
    [sha(accessToken), userId]
  ).catch(() => {});
  await q(`UPDATE mcp_clients SET last_seen_at = now() WHERE client_id = $1`, [clientId]).catch(() => {});
}

export async function connectionForToken(accessToken: string) {
  return one<{ status: string; policy: string; token_id: string; agent_id: string; agent_name: string; allowed_tools: string[] | null; review_tools: string[] }>(
    `SELECT t.status, a.policy, a.allowed_tools, a.review_tools, t.id AS token_id, a.id AS agent_id, COALESCE(a.label, c.client_name, 'MCP client') AS agent_name
     FROM mcp_tokens t JOIN workspace_agents a ON a.id=t.agent_id AND a.revoked_at IS NULL
     LEFT JOIN mcp_clients c ON c.client_id = t.client_id
     WHERE t.token_hash = $1`, [sha(accessToken)]);
}

/** In-flight requests and codes are short lived and single process. Entries
 * expire in insertion order. Reject new requests at capacity. */
export function pendingGrants<T>() {
  const entries = new Map<string, { value: T; expires: number }>();
  function get(key: string) {
    const item = entries.get(key);
    if (item && item.expires > Date.now()) return item.value;
    entries.delete(key);
  }
  return {
    get,
    store(value: T) {
      const now = Date.now();
      for (const [key, item] of entries) {
        if (item.expires > now) break;
        entries.delete(key);
      }
      if (entries.size >= 4096) return null;
      const key = crypto.randomBytes(32).toString('hex');
      entries.set(key, { value, expires: now + 10 * 60_000 });
      return key;
    },
    take(key: string) {
      const value = get(key);
      entries.delete(key);
      return value;
    },
  };
}
const codes = pendingGrants<{ userId: string; spaceId: string; clientId: string; scope: string; challenge: string; redirectUri: string; runInSet?: true }>();

export function storeCode(userId: string, spaceId: string, clientId: string, scope: string, challenge: string, redirectUri: string, runInSet?: true) {
  return codes.store({ userId, spaceId, clientId, scope, challenge, redirectUri, runInSet });
}

export function takeCode(code: string) {
  return codes.take(code);
}

export function pkceMatches(challenge: string, verifier: string): boolean {
  return /^[a-zA-Z0-9._~-]{43,128}$/.test(verifier)
    && crypto.createHash('sha256').update(verifier).digest('base64url') === challenge;
}

export const MCP_SCOPES = ['mcp:read', 'mcp:write', 'mcp:drafts', 'mcp:reply'];

// Keep a canonical order on grants, regardless of the client's scope order.
export function normalizeMcpScope(value: string): string | null {
  const requested = value.split(' ').filter(Boolean);
  if (!requested.includes('mcp:read') || requested.some(s => !MCP_SCOPES.includes(s))) return null;
  return MCP_SCOPES.filter(s => requested.includes(s)).join(' ');
}

export function scopeIncludes(allowed: string, requested: string): boolean {
  const scopes = allowed.split(' ');
  return requested.split(' ').every(s => scopes.includes(s));
}

export { sha, getUser };
