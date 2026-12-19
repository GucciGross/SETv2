import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { pool } from '../db.js';
import { bus } from '../lib/events.js';
import { requireSpace } from '../lib/http.js';
import { presentedSession } from '../auth/session.js';
import { assignmentSchema, catalog, defaultPermissions, editorPermissions, policySchema } from './permissions.js';

const input = z.object({
  version: z.string().length(64), policy: policySchema,
  assignments: z.array(assignmentSchema),
}).strict().refine(({ policy, assignments }) => {
  const ids = new Set(policy.roles.map(r => r.id));
  return new Set(assignments.map(m => m.id)).size === assignments.length &&
    assignments.every(m => m.roles.every(id => ids.has(id)));
});

async function snapshot(db: PoolClient, space: string) {
  const policy: z.infer<typeof policySchema> = (await db.query(
    'SELECT roles, defaults FROM workspace_access WHERE space_id=$1', [space])).rows[0] ?? { roles: [], defaults: {} };
  const members = (await db.query(
    `SELECT m.user_id AS id, u.name, u.email, m.role, m.suspended_at, m.membership_version, m.custom_roles AS roles, m.overrides
     FROM workspace_members m JOIN users u ON u.id=m.user_id WHERE m.space_id=$1
     ORDER BY m.user_id FOR UPDATE OF m`, [space])).rows;
  const version = createHash('sha256').update(JSON.stringify([policy, members])).digest('hex');
  return { version, policy, members, catalog, editorPermissions, defaultPermissions };
}

export async function accessRoutes(app: FastifyInstance) {
  async function studio(req: FastifyRequest, reply: FastifyReply) {
    const { spaceId } = req.params as { spaceId: string };
    if (!await requireSpace(req, reply, spaceId, 'owner')) return;
    if (presentedSession(req)?.userId !== req.user!.id)
      return reply.code(403).send({ error: 'Sign in personally to manage roles.' });
    reply.header('Cache-Control', 'no-store');
    const parsed = req.method === 'PUT' ? input.safeParse(req.body) : null;
    if (parsed && !parsed.success)
      return reply.code(400).send({ error: 'Check role names, colors, permissions and assignments. Use unique names and IDs.' });
    const db = await pool.connect();
    try {
      await db.query('BEGIN');
      // Serialize writers even before the first policy exists.
      await db.query('SELECT id FROM spaces WHERE id=$1 FOR UPDATE', [spaceId]);
      const before = await snapshot(db, spaceId);
      if (!before.members.some(m => m.id === req.user!.id && m.role === 'owner')) {
        await db.query('ROLLBACK');
        return reply.code(403).send({ error: 'Owner access required.' });
      }
      if (!parsed) {
        await db.query('COMMIT');
        return before;
      }
      const { version, policy, assignments } = parsed.data;
      const existing = new Map(before.members.filter(m => m.role !== 'owner').map(m => [m.id, m]));
      if (existing.size !== assignments.length || assignments.some(m => !existing.has(m.id))) {
        await db.query('ROLLBACK');
        return reply.code(409).send({ error: 'Membership changed. Reload access before saving.' });
      }
      const changes = assignments.filter(m => {
        const prev = existing.get(m.id)!;
        return !isDeepStrictEqual(prev.roles, m.roles) || !isDeepStrictEqual(prev.overrides, m.overrides);
      });
      if (!changes.length && isDeepStrictEqual(before.policy, policy)) {
        await db.query('COMMIT');
        return before;
      }
      if (before.version !== version) {
        await db.query('ROLLBACK');
        return reply.code(409).send({ error: 'Another owner changed access. Reload to review their changes.' });
      }
      await db.query(
        `INSERT INTO workspace_access(space_id,roles,defaults) VALUES($1,$2,$3)
         ON CONFLICT(space_id) DO UPDATE SET roles=excluded.roles,defaults=excluded.defaults`,
        [spaceId, JSON.stringify(policy.roles), policy.defaults]);
      if (changes.length) await db.query(
        `UPDATE workspace_members m SET custom_roles=a.roles, overrides=a.overrides
         FROM jsonb_to_recordset($2::jsonb) AS a(id uuid, roles uuid[], overrides jsonb)
         WHERE m.space_id=$1 AND m.user_id=a.id AND m.role<>'owner'`, [spaceId, JSON.stringify(changes)]);
      await db.query(
        `INSERT INTO activities(space_id,user_id,type,payload) VALUES($1,$2,'workspace_access_changed',$3)`,
        [spaceId, req.user!.id, { roles: policy.roles.map(r => r.name), membersChanged: changes.length }]);
      const after = await snapshot(db, spaceId);
      await db.query('COMMIT');
      bus.publish({ spaceId, type: 'access_changed', payload: {} });
      return after;
    } catch (err) {
      await db.query('ROLLBACK');
      throw err;
    } finally { db.release(); }
  }
  app.get('/spaces/:spaceId/access', studio);
  app.put('/spaces/:spaceId/access', studio);
}
