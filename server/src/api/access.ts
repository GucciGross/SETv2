import { randomUUID } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { readSession, sessionActive, type SessionIdentity } from '../auth/session.js';
import { config } from '../config.js';
import { ContentError } from '../learning/editions.js';
import { getRole } from '../lib/http.js';
import { getSurfaces } from '../surfaces.js';

const audience = 'set-content-v1';
export const scopes = ['documents:read', 'documents:write', 'courses:impact', 'courses:read', 'courses:create', 'courses:publish', 'courses:assign', 'progress:write', 'canvas:read', 'canvas:write'] as const;
export type Scope = typeof scopes[number];
export const grantSchema = z.object({
  scopes: z.array(z.enum(scopes)).min(1).max(scopes.length),
  resourceId: z.string().uuid().optional().describe('Restrict all operations to one document or course UUID.'),
}).strict();
type Grant = z.infer<typeof grantSchema>;
type Access = { spaceId: string; userId: string; role: string; session?: SessionIdentity };
const editor = (scope: Scope) => ['documents:write', 'courses:impact', 'courses:create', 'courses:publish', 'courses:assign', 'canvas:write'].includes(scope);
const denied = () => new ContentError(403, 'Current membership or grant does not allow this action.');
const unauthorized = () => new ContentError(401, 'Sign in again or request a new access token.');

export function issueGrant(actor: Access, grant: Grant) {
  if (!actor.session || (actor.role === 'viewer' && grant.scopes.some(editor))) throw denied();
  const { userId, version, sessionId, expires } = actor.session;
  const exp = Math.min(expires, Math.floor(Date.now() / 1000) + 900);
  // No id claim. These tokens must never work as SET logins, MCP, or asset cookies.
  const token = jwt.sign({ ...grant, kind: 'content', space: actor.spaceId, sid: sessionId, ver: version, exp },
    config.jwtSecret, { algorithm: 'HS256', audience, subject: userId, jwtid: randomUUID() });
  return { token, expiresAt: new Date(exp * 1000).toISOString() };
}

export async function authorize(req: FastifyRequest, spaceId: string, scope: Scope | 'session', resource?: string): Promise<Access> {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) throw unauthorized();
  const raw = header.slice(7);
  const session = readSession(raw);
  let userId: string;
  if (session) {
    // The global session guard has checked revocation for personal sessions.
    userId = session.userId;
  } else {
    let claims: jwt.JwtPayload;
    try {
      claims = jwt.verify(raw, config.jwtSecret, { algorithms: ['HS256'], audience }) as jwt.JwtPayload;
    } catch { throw unauthorized(); }
    if (claims.kind !== 'content' || !claims.sub || !claims.exp || !claims.sid || !Array.isArray(claims.scopes)) throw unauthorized();
    if (scope === 'session' || claims.space !== spaceId || !claims.scopes.includes(scope)
      || (claims.resourceId && claims.resourceId !== resource)) throw denied();
    userId = claims.sub;
    if (!(await sessionActive({ userId, version: claims.ver, sessionId: claims.sid, expires: claims.exp }))) throw unauthorized();
  }
  const role = await getRole(userId, spaceId);
  if (!role) throw new ContentError(404, 'Workspace not found.');
  if (scope !== 'session' && editor(scope) && role === 'viewer') throw denied();
  if ((scope.startsWith('courses:') || scope === 'progress:write') && !(await getSurfaces(spaceId)).paths) {
    throw new ContentError(403, 'Enable Learning Paths in workspace settings.');
  }
  return { spaceId, userId, role, session: session ?? undefined };
}
