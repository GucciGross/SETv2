import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { pool } from '../db.js';
import { presentedSession } from '../auth/session.js';
import { requireSpace } from '../lib/http.js';
import { bus } from '../lib/events.js';

const actions = {
  suspend: 'member_suspended', restore: 'member_restored',
  remove: 'member_removed', transfer: 'ownership_transferred',
};
const change = z.object({
  action: z.enum(['suspend', 'restore', 'remove', 'transfer']),
  version: z.string().uuid(),
}).strict();

export function lifecycleRoutes(app: FastifyInstance) {
  app.post('/spaces/:spaceId/members/:userId/lifecycle', async (req, reply) => {
    const { spaceId, userId } = z.object({ spaceId: z.string().uuid(), userId: z.string().uuid() }).parse(req.params);
    if (!await requireSpace(req, reply, spaceId, 'owner')) return;
    const actor = req.user!.id;
    if (presentedSession(req)?.userId !== actor)
      return reply.code(403).send({ error: 'Sign in personally to manage members.' });
    const { action, version } = change.parse(req.body);
    const db = await pool.connect();
    async function reject(status: number, error: string) {
      await db.query('ROLLBACK');
      return reply.code(status).send({ error });
    }
    try {
      await db.query('BEGIN');
      const space = (await db.query('SELECT owner_id FROM spaces WHERE id=$1 FOR UPDATE', [spaceId])).rows[0];
      const members = (await db.query(
        `SELECT user_id, role, suspended_at, membership_version, (SELECT email FROM users WHERE id=user_id) AS email FROM workspace_members
         WHERE space_id=$1 AND user_id IN ($2,$3) ORDER BY user_id FOR UPDATE`, [spaceId, actor, userId])).rows;
      if (!space || !members.some(m => m.user_id === actor && m.role === 'owner'))
        return await reject(403, 'Owner access required.');
      const target = members.find(m => m.user_id === userId.toLowerCase());
      if (!target || target.membership_version !== version)
        return await reject(409, 'Membership changed. Refresh the roster and try again.');
      if (target.user_id === actor || target.user_id === space.owner_id)
        return await reject(409, 'Choose another member. Transfer ownership before changing the primary owner.');
      const ids = [spaceId, userId];
      if (action === 'transfer') {
        if (space.owner_id !== actor) return await reject(403, 'Only the primary owner can transfer ownership.');
        if (target.suspended_at) return await reject(409, 'Restore this member before transferring ownership.');
        await db.query('UPDATE spaces SET owner_id=$2 WHERE id=$1', ids);
        await db.query(
          `UPDATE workspace_members SET role=CASE WHEN user_id=$2 THEN 'owner' ELSE 'editor' END,
           membership_version=gen_random_uuid(), custom_roles='{}', overrides='{}'
           WHERE space_id=$1 AND user_id IN ($2,$3)`, [...ids, actor]);
      } else {
        if (target.role === 'owner') return await reject(409, 'Change this owner to editor or viewer first.');
        if (action === 'remove') {
          await db.query('INSERT INTO membership_removals(space_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING', ids);
          await db.query(`DELETE FROM collection_grants g USING knowledge_collections c
            WHERE g.collection_id=c.id AND c.space_id=$1 AND ((g.kind='user' AND g.principal=$2)
            OR (g.kind='agent' AND g.principal IN (SELECT id FROM workspace_agents WHERE space_id=$1 AND user_id=$2)))`, ids);
          await db.query(`UPDATE workspace_agents SET policy='paused',revoked_at=now(),api_id=NULL,api_session=NULL,api_expires_at=NULL
            WHERE space_id=$1 AND user_id=$2 AND revoked_at IS NULL`, ids);
          await db.query("UPDATE mcp_tokens SET status='revoked' WHERE space_id=$1 AND user_id=$2", ids);
          await db.query('DELETE FROM workspace_members WHERE space_id=$1 AND user_id=$2', ids);
        } else {
          if (!!target.suspended_at !== (action === 'restore')) return await reject(409, 'Membership status already changed.');
          await db.query(`UPDATE workspace_members SET suspended_at=CASE WHEN $3 THEN now() ELSE NULL END,
            membership_version=gen_random_uuid() WHERE space_id=$1 AND user_id=$2`, [...ids, action === 'suspend']);
        }
      }
      await db.query('INSERT INTO activities(space_id,user_id,type,payload) VALUES($1,$2,$3,$4)',
        [spaceId, actor, actions[action], { userId, email: target.email, previousRole: target.role }]);
      await db.query('COMMIT');
      bus.publish({ spaceId, type: 'access_changed', payload: {} });
      return { ok: true };
    } catch (err) {
      await db.query('ROLLBACK');
      throw err;
    } finally { db.release(); }
  });
}
