import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { one, q } from '../db.js';
import { requireSpace, requireUser } from '../lib/http.js';
import { recordActivity } from '../team/activity.js';
import { config } from '../config.js';
import { verifyInviteToken } from '../lib/tokens.js';
import { inviteOne, inviteBulk, SiteAdminRequiredError } from './invite.js';
import { withCloudStatus } from '../billing/subscriptions.js';
import { isCloud, spaceActive } from '../lib/cloud-access.js';

export async function spaceRoutes(app: FastifyInstance) {

  app.get('/spaces', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const rows = await q(
      `SELECT s.*, m.role FROM spaces s JOIN memberships m ON m.space_id = s.id
       WHERE m.user_id = $1 ORDER BY s.created_at`,
      [user.id]
    );
    reply.header('Cache-Control', 'no-store');
    return { spaces: await withCloudStatus(rows, user.id) };
  });

  app.post('/spaces', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const body = z.object({ name: z.string().min(1).max(120), icon: z.string().optional() }).parse(req.body);
    const space = await one(`WITH created AS (
        INSERT INTO spaces (name, kind, icon, owner_id)
        SELECT $1, 'team', $2, $3 WHERE NOT $4 OR NOT EXISTS (
          SELECT 1 FROM spaces s WHERE s.owner_id=$3
          AND NOT EXISTS (SELECT 1 FROM cloud_subscriptions b WHERE b.space_id=s.id
            AND (b.subscription_id IS NOT NULL OR b.billing_space_id IS NOT NULL))
        ) RETURNING *
      ), owner AS (
        INSERT INTO memberships (user_id, space_id, role) SELECT owner_id,id,'owner' FROM created RETURNING role
      ) SELECT created.*, owner.role FROM created CROSS JOIN owner`,
      [body.name, body.icon ?? '', user.id, isCloud()]);
    if (!space) return reply.code(409).send({ error: 'Finish subscribing your existing workspace first.' });
    return { space: (await withCloudStatus([space]))[0] };
  });

  app.get('/spaces/:spaceId/members', async (req, reply) => {
    if (!(await requireSpace(req, reply, (req.params as any).spaceId))) return;
    const rows = await q(
      `SELECT u.id, u.name, u.email, m.role,
              (s.kind = 'team' AND s.owner_id = m.user_id AND m.role = 'owner') AS super_admin
       FROM memberships m JOIN users u ON u.id = m.user_id JOIN spaces s ON s.id = m.space_id
       WHERE m.space_id = $1 ORDER BY m.created_at`,
      [(req.params as any).spaceId]
    );
    return { members: rows };
  });

  app.post('/spaces/:spaceId/invite', async (req, reply) => {
    const spaceId = (req.params as any).spaceId;
    if (!(await requireSpace(req, reply, spaceId, 'owner'))) return;
    const body = z
      .object({ email: z.string().email(), role: z.enum(['editor', 'viewer']).default('editor') })
      .parse(req.body);
    try {
      const out = await inviteOne(String(spaceId), req.user!, body.email.toLowerCase(), body.role);
      return {
        ok: true,
        added: out.result === 'added',
        invited: out.result === 'invited' || out.result === 'provisioned',
        emailed: out.result === 'invited' || out.result === 'provisioned' ? out.emailed : undefined,
        ...(out.result === 'invited' && !out.emailed ? { link: out.link } : {}),
      };
    } catch (e) {
      if (e instanceof SiteAdminRequiredError) return reply.code(403).send({ error: e.message });
      throw e;
    }
  });

  /** Roster import: CSV text with an email column (+ optional role column). Header row tolerated. */
  app.post('/spaces/:spaceId/invite-bulk', async (req, reply) => {
    const spaceId = (req.params as any).spaceId;
    if (!(await requireSpace(req, reply, spaceId, 'owner'))) return;
    const body = z
      .object({ csv: z.string().min(1).max(200_000), defaultRole: z.enum(['editor', 'viewer']).default('editor') })
      .parse(req.body);
    try {
      return await inviteBulk(String(spaceId), req.user!, body.csv, body.defaultRole);
    } catch (e) {
      if (e instanceof SiteAdminRequiredError) return reply.code(403).send({ error: e.message });
      throw e;
    }
  });

  /** Redeem an emailed invite: requires being signed in as the invited email. */
  app.post('/spaces/join', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const body = z.object({ token: z.string().min(10) }).parse(req.body);
    const invite = verifyInviteToken(body.token);
    if (!invite) return reply.code(400).send({ error: 'This invite link is invalid or has expired (invites last 7 days)' });
    if (user.email.toLowerCase() !== invite.email)
      return reply.code(403).send({ error: `This invite was sent to ${invite.email} — sign in with that email address to accept it` });
    if (!(await spaceActive(invite.spaceId))) return reply.code(402).send({ error: 'Workspace subscription required' });
    const space = await one<{ id: string; name: string }>(`SELECT id, name FROM spaces WHERE id = $1`, [invite.spaceId]);
    if (!space) return reply.code(404).send({ error: 'The workspace for this invite no longer exists' });
    await q(
      `INSERT INTO memberships (user_id, space_id, role) VALUES ($1, $2, $3)
       ON CONFLICT (user_id, space_id) DO NOTHING`,
      [user.id, invite.spaceId, invite.role]
    );
    void recordActivity(invite.spaceId, user.id, 'member_joined', { email: user.email, role: invite.role, via: 'invite_link' });
    return { ok: true, spaceId: space.id, spaceName: space.name, role: invite.role };
  });

  app.patch('/spaces/:spaceId/members/:userId', async (req, reply) => {
    const spaceId = (req.params as any).spaceId;
    if (!(await requireSpace(req, reply, spaceId, 'owner'))) return;
    const body = z.object({ role: z.enum(['owner', 'editor', 'viewer']) }).parse(req.body);
    if (isCloud() && body.role !== 'owner' && (req.params as any).userId === req.user!.id) {
      return reply.code(409).send({ error: 'Another workspace owner must change your billing access.' });
    }
    const targetId = (req.params as any).userId;
    const target = await one<{ email: string; protected: boolean; changed: boolean }>(
      `WITH target AS (
         SELECT m.user_id, u.email, m.role,
                (s.kind = 'team' AND s.owner_id = m.user_id AND m.role = 'owner') AS protected
         FROM memberships m JOIN spaces s ON s.id = m.space_id JOIN users u ON u.id = m.user_id
         WHERE m.space_id = $1 AND m.user_id = $2 FOR UPDATE OF m
       ), changed AS (
         UPDATE memberships m SET role = $3 FROM target t
         WHERE m.space_id = $1 AND m.user_id = t.user_id AND NOT t.protected AND t.role <> $3
         RETURNING m.user_id
       ) SELECT email, protected, EXISTS (SELECT 1 FROM changed) AS changed FROM target`,
      [spaceId, targetId, body.role]
    );
    if (!target) return reply.code(404).send({ error: 'Member not found.' });
    if (target.protected && body.role !== 'owner') {
      return reply.code(409).send({ error: 'The team super admin cannot be demoted.' });
    }
    if (!target.changed) return { ok: true };
    void recordActivity(String(spaceId), req.user!.id, 'member_role_changed', {
      email: target.email,
      role: body.role,
    });
    return { ok: true };
  });

  app.get('/spaces/:spaceId/settings', async (req, reply) => {
    if (!(await requireSpace(req, reply, (req.params as any).spaceId))) return;
    const row = await one<{ data: any }>(`SELECT data FROM settings WHERE space_id = $1`, [
      (req.params as any).spaceId,
    ]);
    return { settings: row?.data ?? {} };
  });

  app.patch('/spaces/:spaceId/settings', async (req, reply) => {
    if (!(await requireSpace(req, reply, (req.params as any).spaceId, 'owner'))) return;
    const body = z.object({ settings: z.object({
      googleDrive: z.boolean().optional(), googleGmail: z.boolean().optional(), googleCalendar: z.boolean().optional(),
    }).passthrough() }).parse(req.body);
    await q(
      `INSERT INTO settings (space_id, data) VALUES ($1, $2)
       ON CONFLICT (space_id) DO UPDATE SET data = settings.data || EXCLUDED.data`,
      [(req.params as any).spaceId, JSON.stringify(body.settings)]
    );
    return { ok: true };
  });
}
