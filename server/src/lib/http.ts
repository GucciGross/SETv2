import { hasGrant, type Permission } from '../spaces/permissions.js';
import { presentedSession } from '../auth/session.js';
import { allowEdit } from '../spaces/resource-rules.js';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { one } from '../db.js';
import { pairedBrowser, delegatedUser, withinGrant } from './delegation.js';
import { activeSpaceSql, isCloud } from './cloud-access.js';
import { verifyToken, SERVICE_IDENTITY, type JwtUser } from './tokens.js';

declare module 'fastify' {
  interface FastifyRequest {
    user?: JwtUser;
  }
}

export function getUser(req: FastifyRequest): JwtUser | null {
  const actor = delegatedUser(req);
  if (actor) return actor;
  const header = req.headers.authorization;
  const token = header?.startsWith('Bearer ') ? header.slice(7) : ((req.query as any)?.token as string);
  return token ? verifyToken(token) : null;
}

export async function requireUser(req: FastifyRequest, reply: FastifyReply): Promise<JwtUser | null> {
  const user = getUser(req);
  if (!user) {
    reply.code(401).send({ error: 'Unauthorized' });
    return null;
  }
  req.user = user;
  return user;
}

/** Guard internal service endpoints (channels listener). Sends the reply when denied. */
export async function requireService(req: FastifyRequest, reply: FastifyReply): Promise<boolean> {
  const user = getUser(req);
  if (!user || user.id !== SERVICE_IDENTITY.id) {
    reply.code(403).send({ error: 'Service token required' });
    return false;
  }
  req.user = user;
  return true;
}

export type Role = 'owner' | 'editor' | 'viewer';

const ROLE_RANK: Record<Role, number> = { viewer: 0, editor: 1, owner: 2 };

/** Billing and account recovery only. This does not authorize workspace use. */
export async function getMembershipRole(userId: string, spaceId: string, feature?: Permission): Promise<Role | null> {
  if (!withinGrant(userId, spaceId)) return null;
  const row = await one<{ role: Role }>(
    'SELECT role FROM memberships WHERE user_id = $1 AND space_id = $2' + featureFilter(feature),
    feature ? [userId, spaceId, feature] : [userId, spaceId]
  );
  return row?.role ?? null;
}

// Features open to readers by default can be disabled without changing
// a member's base role. Apply the same policy to already issued tokens.
function featureFilter(feature?: Permission) {
  return feature ? " AND (role='owner' OR COALESCE((access_rules->>$3::text)::boolean, true))" : '';
}

async function membership(userId: string, spaceId: string, feature?: Permission) {
  if (!withinGrant(userId, spaceId)) return null;
  if (!isCloud()) {
    const role = await getMembershipRole(userId, spaceId, feature);
    return role ? { role, active: true } : null;
  }
  return one<{ role: Role; active: boolean }>(
    `SELECT role, ${activeSpaceSql('space_id')} AS active FROM memberships WHERE user_id = $1 AND space_id = $2` + featureFilter(feature),
    feature ? [userId, spaceId, feature] : [userId, spaceId]);
}

export async function getRole(userId: string, spaceId: string, feature?: Permission): Promise<Role | null> {
  const member = await membership(userId, spaceId, feature);
  return member?.active ? member.role : null;
}

async function checkRole(userId: string, spaceId: string, min: Role, reply: FastifyReply, missing: string,
  req: FastifyRequest, permission?: Permission) {
  const member = await membership(userId, spaceId, min === 'viewer' ? permission : undefined);
  if (!member) {
    reply.code(404).send({ error: missing });
    return null;
  }
  if (ROLE_RANK[member.role] < ROLE_RANK[min] &&
      !(permission && member.active && (pairedBrowser(req) || (!delegatedUser(req) && presentedSession(req)?.userId === userId)) &&
        await hasGrant(spaceId, userId, permission))) {
    reply.code(403).send({ error: `Requires ${min} access` });
    return null;
  }
  if (!member.active) {
    reply.code(402).header('Cache-Control', 'no-store').send({ error: 'Workspace access is paused. Ask an owner to check access in SET.' });
    return null;
  }
  return member.role;
}

/** Guard a space-scoped request. Returns null (and sends the reply) when denied. */
export async function requireSpace(
  req: FastifyRequest,
  reply: FastifyReply,
  spaceId: unknown,
  min: Role = 'viewer',
  permission?: Permission
): Promise<Role | null> {
  if (typeof spaceId !== 'string' || !/^[0-9a-f-]{36}$/i.test(spaceId)) {
    reply.code(400).send({ error: 'Invalid space id' });
    return null;
  }
  const user = await requireUser(req, reply);
  if (!user) return null;
  return checkRole(user.id, spaceId, min, reply, 'Space not found', req, permission);
}

/** Resolve the owning space of a resource (some tables need a join). */
const SPACE_LOOKUP: Record<string, string> = {
  comments: 'SELECT p.space_id FROM comments c JOIN pages p ON p.id = c.page_id WHERE c.id = $1',
  chunks: `SELECT n.space_id FROM chunks c JOIN notebooks n ON n.id = c.notebook_id WHERE c.id = $1`,
  sources: `SELECT n.space_id FROM sources s JOIN notebooks n ON n.id = s.notebook_id WHERE s.id = $1`,
  db_rows: `SELECT d.space_id FROM db_rows r JOIN databases d ON d.id = r.database_id WHERE r.id = $1`,
  db_views: `SELECT d.space_id FROM db_views v JOIN databases d ON d.id = v.database_id WHERE v.id = $1`,
};

/** Resolve the owning space of a resource and check access. */
export async function requireResourceSpace(
  req: FastifyRequest,
  reply: FastifyReply,
  table: string,
  id: unknown,
  min: Role = 'viewer',
  permission?: Permission
): Promise<{ spaceId: string; role: Role } | null> {
  if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) {
    reply.code(400).send({ error: 'Invalid id' });
    return null;
  }
  const user = await requireUser(req, reply);
  if (!user) return null;
  const lookup = SPACE_LOOKUP[table] ?? `SELECT space_id FROM ${table} WHERE id = $1`;
  const row = await one<{ space_id: string }>(lookup, [id]);
  if (!row) {
    reply.code(404).send({ error: 'Not found' });
    return null;
  }
  const role = await checkRole(user.id, row.space_id, min, reply, 'Not found', req, permission);
  if(role && min==='editor' && !await allowEdit(row.space_id,user.id,table,id,!!delegatedUser(req))){
    reply.code(403).send({error:'Collection edit permission required.'});
    return null;
  }
  return role ? { spaceId: row.space_id, role } : null;
}

/** Coerce a request param to a uuid string ('' when invalid — guards downstream revalidate). */
export const rid = (v: unknown): string =>
  typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v) ? v : '';
