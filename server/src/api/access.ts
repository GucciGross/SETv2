import { apiWriter } from '../pages/writer.js';
import { contentAccess } from '../billing/enterpriseUsage.js';
import { one } from '../db.js';
import { mcpActor, type Actor } from '../mcp/actor.js';
import { allowed } from '../operations/core.js';
import { hasGrant, type Permission } from '../spaces/permissions.js';
import { randomUUID } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { readSession, sessionActive, type SessionIdentity } from '../auth/session.js';
import { config } from '../config.js';
import { ContentError } from '../learning/editions.js';
import { getRole } from '../lib/http.js';
import { delegatedUser } from '../lib/delegation.js';
import { getSurfaces } from '../surfaces.js';

const audience = 'set-content-v1';
export const scopes = ['intelligence:read','intelligence:ask','documents:read', 'documents:write', 'courses:impact', 'courses:read', 'courses:create', 'courses:publish', 'courses:assign', 'progress:write', 'canvas:read', 'canvas:write',
  'drafts:read', 'drafts:write', 'drafts:suggest', 'drafts:publish', 'tools:call'] as const;
export type Scope = typeof scopes[number];
export const grantSchema = z.object({
  installationId: z.string().uuid().optional().describe('Rotate the Content API credential on your existing installation. Omit to create an independent installation.'),
  scopes: z.array(z.enum(scopes)).min(1).max(scopes.length),
  toolNames: z.array(z.string().regex(/^[a-z0-9_]{1,64}$/)).min(1).max(32).optional()
    .describe('Required with tools:call. Explicit names of permitted workspace tools.'),
  resourceId: z.string().uuid().optional().describe('Restrict all operations to one document or course UUID.'),
}).strict().refine(g => g.scopes.includes('tools:call') ? !!g.toolNames && !g.resourceId : !g.toolNames);
type Grant = z.infer<typeof grantSchema>;
type Access = { spaceId: string; userId: string; role: string; session?: SessionIdentity; agent?: Actor };
type Action = { name:string; read:boolean; requestApproval?:boolean };

export function asInstallation<T>(access: Pick<Access,'agent'>, run: () => T) {
  return access.agent ? mcpActor.run(access.agent,run) : run();
}
const editor = (scope: Scope) => scope.startsWith('drafts:') ||
  ['documents:write', 'courses:impact', 'courses:create', 'courses:publish', 'courses:assign', 'canvas:write'].includes(scope);
// Browser clients also use the versioned API. Never widen issued token scopes.
const interactive: Partial<Record<Scope, Permission>> = {
  'courses:impact': 'editions', 'courses:publish': 'editions', 'courses:assign': 'editions',
  'courses:create': 'training', 'canvas:write': 'canvas', 'documents:write': 'pages',
  'drafts:read': 'drafts', 'drafts:write': 'drafts', 'drafts:suggest': 'drafts', 'drafts:publish': 'drafts',
};
const denied = () => new ContentError(403, 'Current membership or grant does not allow this action.');
const unauthorized = () => new ContentError(401, 'Sign in again or request a new access token.');

export function issueGrant(actor: Access, grant: Grant, credentialId: string = randomUUID()) {
  if (!actor.session || actor.agent || mcpActor.getStore() || (actor.role === 'viewer' && grant.scopes.some(editor))) throw denied();
  const { userId, version, sessionId, expires } = actor.session;
  const exp = Math.min(expires, Math.floor(Date.now() / 1000) + 900);
  const installationId = grant.installationId ?? randomUUID();
  // No id claim. These tokens must never work as SET logins, MCP, or asset cookies.
  const token = jwt.sign({ ...grant, installationId, kind: 'content', space: actor.spaceId, sid: sessionId, ver: version, exp },
    config.jwtSecret, { algorithm: 'HS256', audience, subject: userId, jwtid: credentialId });
  return { token, installationId, expiresAt: new Date(exp * 1000).toISOString() };
}

export async function registerGrant(actor: Access, grant: Grant) {
  const apiId = randomUUID();
  const signed = issueGrant(actor,grant,apiId);
  const args = [signed.installationId,actor.spaceId,actor.userId,apiId,signed.expiresAt,grant.scopes,
    grant.toolNames ?? [],actor.session!.sessionId,actor.session!.version];
  const saved = grant.installationId
    ? await one(`UPDATE workspace_agents SET api_id=$4,api_expires_at=$5,api_scopes=$6,api_tools=$7,
        api_session=$8,api_session_version=$9
        WHERE id=$1 AND space_id=$2 AND user_id=$3 AND client_id<>'set-background'
          AND revoked_at IS NULL AND policy<>'paused' RETURNING id`, args)
    : await one(`INSERT INTO workspace_agents(id,space_id,user_id,client_id,api_id,api_expires_at,
        api_scopes,api_tools,api_session,api_session_version)
        VALUES($1,$2,$3,'set-content',$4,$5,$6,$7,$8,$9) RETURNING id`, args);
  if (!saved) throw denied();
  return signed;
}

export async function authorize(req: FastifyRequest, spaceId: string, scope: Scope | 'session', resource?: string, action?: Action): Promise<Access> {
  const delegated = delegatedUser(req);
  const header = req.headers.authorization;
  if (!delegated && !header?.startsWith('Bearer ')) throw unauthorized();
  const raw = header?.slice(7) ?? '';
  const session = readSession(raw);
  let userId: string;
  let credential: {id:string;apiId:string} | undefined;
  if (delegated) {
    if (scope === 'session' || scope === 'tools:call') throw denied();
    userId = delegated.id;
  } else if (session) {
    // The global session guard has checked revocation for personal sessions.
    userId = session.userId;
  } else {
    let claims: jwt.JwtPayload;
    try {
      claims = jwt.verify(raw, config.jwtSecret, { algorithms: ['HS256'], audience }) as jwt.JwtPayload;
    } catch { throw unauthorized(); }
    if (claims.kind !== 'content' || !claims.sub || !claims.exp || !claims.sid || !claims.installationId ||
      !claims.jti || !Array.isArray(claims.scopes)) throw unauthorized();
    if (scope === 'session' || claims.space !== spaceId || !claims.scopes.includes(scope)
      || (scope === 'tools:call' && (!Array.isArray(claims.toolNames) || !claims.toolNames.includes(resource)))
      || (claims.resourceId && claims.resourceId !== resource)) throw denied();
    userId = claims.sub;
    if (!(await sessionActive({ userId, version: claims.ver, sessionId: claims.sid, expires: claims.exp }))) throw unauthorized();
    credential = { id:claims.installationId, apiId:claims.jti };
  }
  const role = await getRole(userId, spaceId, scope === 'session' || (!session && !delegated) ? 'contentApi' : undefined);
  if (scope === 'intelligence:ask' && !await getRole(userId, spaceId, 'aiUse')) throw denied();
  if (!role) throw new ContentError(404, 'Workspace not found.');
  let agent: Actor | undefined;
  if (credential) {
    const installation = await one(`SELECT a.policy,a.allowed_tools,a.review_tools,
       coalesce(a.label,c.client_name,'Content API') name
       FROM workspace_agents a LEFT JOIN mcp_clients c USING(client_id)
       WHERE a.id=$1 AND a.api_id=$2 AND a.space_id=$3 AND a.user_id=$4
       AND a.revoked_at IS NULL AND a.api_expires_at>now()`, [credential.id,credential.apiId,spaceId,userId]);
    if (!installation) throw unauthorized();
    if (!action || !allowed(installation,action.name,action.read,action.requestApproval)) throw denied();
    agent = { ...credential, spaceId,userId,name:installation.name,tool:action.name };
  }
  if (scope !== 'session' && editor(scope) && role === 'viewer') {
    const permission = interactive[scope];
    if (!session || !permission || !await hasGrant(spaceId, userId, permission)) throw denied();
  }
  if ((scope.startsWith('courses:') || scope === 'progress:write') && !(await getSurfaces(spaceId)).paths) {
    throw new ContentError(403, 'Enable Learning Paths in workspace settings.');
  }
  contentAccess(req, spaceId);
  apiWriter(userId);
  return { spaceId, userId, role, session: session ?? undefined, agent };
}
