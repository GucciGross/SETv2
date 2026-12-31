import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { lifecycleRoutes } from './lifecycle.js';
import { one, pool, q } from '../db.js';
import { requireSpace, requireUser } from '../lib/http.js';
import { recordActivity } from '../team/activity.js';
import { accessRoutes } from './access.js';
import { knowledgeHealthRoutes } from './knowledgeHealth.js';
import { catalog, effectivePermissions } from './permissions.js';
import { authRateLimited } from '../auth/rate-limit.js';
import { presentedSession } from '../auth/session.js';
import { delegatedUser } from '../lib/delegation.js';
import { workspaceBotInput } from '../auth/mascot.js';
import { sendReset } from '../auth/routes.js';
import { previewEnabled } from '../auth/preview.js';
import { bus } from '../lib/events.js';
import { verifyInviteToken } from '../lib/tokens.js';
import { inviteOne, inviteBulk, SiteAdminRequiredError } from './invite.js';
import { withCloudStatus } from '../billing/subscriptions.js';
import { isCloud, spaceActive } from '../lib/cloud-access.js';
import { currentCompany } from '../billing/enterpriseHost.js';
import { companyWorkspace } from '../billing/enterprise.js';
import { personalCloudSession } from '../billing/enterpriseAccess.js';
import { hostedEnrollmentOpen } from '../billing/plans.js';
import { tx } from '../operations/core.js';

export async function spaceRoutes(app: FastifyInstance) {

  await accessRoutes(app);
  knowledgeHealthRoutes(app);
  lifecycleRoutes(app);
  app.get('/spaces', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const rows = await q(
      `SELECT s.*, m.role, m.custom_roles, m.overrides, a.roles, a.defaults,
        CASE WHEN b.revision IS NOT NULL THEN jsonb_build_object('revision', b.revision, 'profile', b.profile) END AS private_bot,
        m.role='viewer' AND EXISTS (SELECT 1 FROM procedure_group_members p
          WHERE p.space_id=m.space_id AND p.user_id=m.user_id AND p.membership_version=m.membership_version
            AND (p.report OR p.assign)) AS "procedureManager"
       FROM spaces s JOIN memberships m ON m.space_id = s.id
       LEFT JOIN workspace_access a ON a.space_id=s.id
       LEFT JOIN workspace_bots b ON $2 AND b.space_id=m.space_id AND b.user_id=m.user_id
       WHERE m.user_id = $1 ORDER BY s.created_at`,
      [user.id, !delegatedUser(req) && presentedSession(req)?.userId === user.id]
    );
    reply.header('Cache-Control', 'no-store');
    const company = currentCompany();
    const spaces = rows.filter(row => !company || company.spaces.includes(row.id)).map(row => {
      const { custom_roles, overrides, roles, defaults, private_bot, ...space } = row;
      return { ...space, ...(private_bot && { personalBot: private_bot }), permissions: effectivePermissions(row),
        roleNames: (roles ?? []).filter((r: { id: string }) => custom_roles.includes(r.id))
          .map(({ name, color }: { name: string; color: string }) => ({ name, color })) };
    });
    return { spaces: await withCloudStatus(spaces, user.id), permissionCatalog: catalog };
  });

  app.put('/spaces/:spaceId/my-bot', async (req, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    const space = (req.params as { spaceId: string }).spaceId;
    if (!(await requireSpace(req, reply, space))) return;
    const user = req.user!.id;
    if (delegatedUser(req) || presentedSession(req)?.userId !== user || !req.headers.authorization?.startsWith('Bearer ')) {
      return reply.code(403).send({ error: 'Use your personal session to change your bot.' });
    }
    const parsed = workspaceBotInput.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Check your bot settings and saved looks.' });
    const { profile, revision } = parsed.data;
    // A retry is a no-op only if its entire profile still matches. Never
    // recreate a former member's customization from a stale device.
    const saved = await one(
      `INSERT INTO workspace_bots AS b (user_id,space_id,profile)
       SELECT m.user_id, m.space_id, $3::jsonb FROM memberships m
       WHERE m.user_id=$1 AND m.space_id=$2 AND ($4::integer=0 OR EXISTS (
         SELECT 1 FROM workspace_bots WHERE user_id=$1 AND space_id=$2))
       ON CONFLICT (user_id,space_id) DO UPDATE SET profile=excluded.profile,
         revision=b.revision+(b.profile IS DISTINCT FROM excluded.profile)::int
       WHERE b.revision=$4 OR b.profile IS NOT DISTINCT FROM excluded.profile
       RETURNING revision, profile`,
      [user, space, profile === null ? null : JSON.stringify(profile), revision]);
    if (!saved) return reply.code(409).send({ error: 'Your bot changed on another device. Load the latest design.' });
    return saved;
  });

  app.post('/spaces', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    if (currentCompany() || (req.body as any)?.enterpriseSpaceId !== undefined) return companyWorkspace(req, reply, user.id);
    const body = z.object({ name: z.string().min(1).max(120), icon: z.string().optional() }).parse(req.body);
    const create = `WITH created AS (
        INSERT INTO spaces (name, kind, icon, owner_id)
        SELECT $1, 'team', $2, $3 WHERE NOT $4 OR NOT EXISTS (
          SELECT 1 FROM spaces s WHERE s.owner_id=$3
          AND NOT EXISTS (SELECT 1 FROM cloud_subscriptions b WHERE b.space_id=s.id
            AND (b.subscription_id IS NOT NULL OR b.billing_space_id IS NOT NULL OR b.enterprise_id IS NOT NULL))
        ) RETURNING *
      ), owner AS (
        INSERT INTO memberships (user_id, space_id, role) SELECT owner_id,id,'owner' FROM created RETURNING role
      ) SELECT created.*, owner.role FROM created CROSS JOIN owner`;
    const values = [body.name, body.icon ?? '', user.id, isCloud()];
    const restricted = isCloud() && !hostedEnrollmentOpen;
    if (restricted && !personalCloudSession(req, user.id)) {
      return reply.code(403).send({ error: 'Sign in directly to create a workspace.' });
    }
    const space = restricted ? await tx(async db => {
      // Serialize retries with other owners' coverage changes. The second
      // statement sees any unlinked workspace created while waiting.
      const sponsor = await db.query(`SELECT b.space_id FROM cloud_subscriptions b
        JOIN memberships m ON m.space_id=b.space_id
        WHERE m.user_id=$1 AND m.role='owner' AND b.plan='multi' AND b.billing_space_id IS NULL
          AND b.status='active' AND b.paid_through > clock_timestamp()
          AND (SELECT count(*) FROM cloud_subscriptions c WHERE c.billing_space_id=b.space_id) < b.workspace_limit - 1
        ORDER BY b.space_id LIMIT 1 FOR UPDATE OF m,b`, [user.id]);
      if (!sponsor.rowCount) return null;
      return (await db.query(create, values)).rows[0];
    }) : await one(create, values);
    if (space === null) return reply.code(403).send({ error: 'No existing subscription has room for another workspace.' });
    if (!space) return reply.code(409).send({ error: 'Link your existing workspace before creating another.' });
    return { space: (await withCloudStatus([space]))[0] };
  });

  app.get('/spaces/:spaceId/members', async (req, reply) => {
    const role = await requireSpace(req, reply, (req.params as any).spaceId);
    if (!role) return;
    reply.header('Cache-Control', 'no-store');
    const rows = await q(
      `SELECT u.id, u.name, u.email, m.role, m.membership_version, m.suspended_at,
              (s.owner_id = m.user_id AND m.role = 'owner') AS super_admin
       FROM workspace_members m JOIN users u ON u.id = m.user_id JOIN spaces s ON s.id = m.space_id
       WHERE m.space_id = $1 AND ($2 OR m.suspended_at IS NULL) ORDER BY m.created_at`,
      [(req.params as any).spaceId, role === 'owner']
    );
    return { members: rows.filter(m => !m.suspended_at), suspended: rows.filter(m => m.suspended_at) };
  });

  app.post('/spaces/:spaceId/members/:userId/reset', async (req, reply) => {
    const { spaceId, userId } = req.params as { spaceId: string; userId: string };
    if (!await requireSpace(req, reply, spaceId, 'owner', 'reset')) return;
    if (presentedSession(req)?.userId !== req.user!.id || !z.string().uuid().safeParse(userId).success)
      return reply.code(403).send({ error: 'Sign in personally and choose a member.' });
    const member = await one<{ id: string; email: string }>(
      `SELECT u.id,u.email FROM users u JOIN memberships m ON m.user_id=u.id
       WHERE m.space_id=$1 AND m.user_id=$2 AND m.role<>'owner'`, [spaceId, userId]);
    if (!member) return reply.code(404).send({ error: 'Choose a non-owner in this workspace.' });
    if (await authRateLimited('member-reset', req.user!.id, 5) ||
        await authRateLimited('reset-recipient', member.email, 5, 15 * 60_000))
      return reply.code(429).send({ error: 'Too many requests. Try again later.' });
    if (!await sendReset(member)) return reply.code(503).send({ error: 'Email unavailable. Ask the server operator to check mail delivery.' });
    void recordActivity(spaceId, req.user!.id, 'member_reset_sent', { userId });
    return { ok: true };
  });

  app.post('/spaces/:spaceId/invite', async (req, reply) => {
    const spaceId = (req.params as any).spaceId;
    const body = z
      .object({ email: z.string().email(), role: z.enum(['editor', 'viewer']).default('editor') })
      .parse(req.body);
    if (!await requireSpace(req, reply, spaceId, 'owner',
        body.role === 'viewer' && !previewEnabled() ? 'invite' : undefined)) return;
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
    const db = await pool.connect();
    try {
      await db.query('BEGIN');
      await db.query('SELECT id FROM spaces WHERE id=$1 FOR UPDATE', [space.id]);
      await db.query(
        `INSERT INTO workspace_members (user_id,space_id,role) SELECT $1,$2,$3
         WHERE NOT EXISTS (SELECT 1 FROM membership_removals WHERE user_id=$1 AND space_id=$2)
         ON CONFLICT (user_id,space_id) DO NOTHING`, [user.id, space.id, invite.role]);
      const active = await db.query('SELECT role FROM memberships WHERE user_id=$1 AND space_id=$2', [user.id, space.id]);
      await db.query('COMMIT');
      if (!active.rowCount) return reply.code(403).send({ error: 'Contact the workspace owner for access.' });
    } catch (err) {
      await db.query('ROLLBACK');
      throw err;
    } finally { db.release(); }
    void recordActivity(invite.spaceId, user.id, 'member_joined', { email: user.email, role: invite.role, via: 'invite_link' });
    return { ok: true, spaceId: space.id, spaceName: space.name, role: invite.role };
  });

  app.patch('/spaces/:spaceId/members/:userId', async (req, reply) => {
    const spaceId = (req.params as any).spaceId;
    if (!(await requireSpace(req, reply, spaceId, 'owner'))) return;
    const body = z.object({ role: z.enum(['owner', 'editor', 'viewer']) }).parse(req.body);
    if (body.role !== 'owner' && String((req.params as any).userId).toLowerCase() === req.user!.id) {
      return reply.code(409).send({ error: 'Another owner must change your workspace role.' });
    }
    const targetId = (req.params as any).userId;
    const target = await one<{ email: string; protected: boolean; changed: boolean }>(
      `WITH target_members AS MATERIALIZED (
         SELECT user_id, role, space_id FROM memberships
         WHERE space_id=$1 AND user_id IN ($2,$4) ORDER BY user_id FOR UPDATE
       ), target AS (
         SELECT m.user_id, u.email, m.role,
                (s.owner_id = m.user_id AND m.role = 'owner') AS protected
         FROM target_members m JOIN spaces s ON s.id = m.space_id JOIN users u ON u.id = m.user_id
         WHERE m.space_id = $1 AND m.user_id = $2
           AND EXISTS (SELECT 1 FROM target_members WHERE user_id=$4 AND role='owner')
       ), changed AS (
         UPDATE memberships m SET role = $3, membership_version=gen_random_uuid(), custom_roles='{}', overrides='{}' FROM target t
         WHERE m.space_id = $1 AND m.user_id = t.user_id AND NOT t.protected AND t.role <> $3
         RETURNING m.user_id
       ) SELECT email, protected, EXISTS (SELECT 1 FROM changed) AS changed FROM target`,
      [spaceId, targetId, body.role, req.user!.id]
    );
    if (!target) return reply.code(404).send({ error: 'Member not found.' });
    if (target.protected && body.role !== 'owner') {
      return reply.code(409).send({ error: 'The team super admin cannot be demoted.' });
    }
    if (!target.changed) return { ok: true };
    bus.publish({ spaceId, type: 'access_changed', payload: {} });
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
    const settings = row?.data ?? {};
    // Members need report styles. The server alone needs the configured key.
    if (settings.research && typeof settings.research === 'object') {
      const { firecrawlKey, ...research } = settings.research;
      return { settings: { ...settings, research: { ...research, firecrawlConfigured: !!firecrawlKey } } };
    }
    return { settings };
  });

  app.patch('/spaces/:spaceId/settings', async (req, reply) => {
    const spaceId = (req.params as any).spaceId;
    const delegatedSurfaces = z.object({ settings: z.object({ surfaces: z.record(
      z.enum(['paths', 'canvas', 'library', 'threeD']), z.boolean()) }).strict() }).strict().safeParse(req.body);
    const development = z.object({ settings: z.object({ surfaces: z.record(
      z.enum(['coding', 'terminal', 'wandgx']), z.boolean()) }).strict() }).strict().safeParse(req.body);
    const google = z.object({ settings: z.record(
      z.enum(['googleDrive', 'googleGmail', 'googleCalendar']), z.boolean()) }).strict().safeParse(req.body);
    const role = await requireSpace(req, reply, spaceId, 'owner', delegatedSurfaces.success ? 'surfaces' :
      development.success ? 'developmentTools' : google.success ? 'google' : undefined);
    if (!role) return;
    const tools = delegatedSurfaces.success ? delegatedSurfaces : development;
    if (role !== 'owner' && tools.success) {
      const surfaces = tools.data.settings.surfaces;
      await q(`INSERT INTO settings(space_id,data) VALUES($1,jsonb_build_object('surfaces',$2::jsonb))
        ON CONFLICT(space_id) DO UPDATE SET data=jsonb_set(settings.data,'{surfaces}',
          COALESCE(settings.data->'surfaces','{}'::jsonb) || $2::jsonb)`, [spaceId, surfaces]);
      void recordActivity(spaceId, req.user!.id, 'surfaces_changed', { surfaces });
      return { ok: true };
    }
    const body = z.object({ settings: z.object({
      googleDrive: z.boolean().optional(), googleGmail: z.boolean().optional(), googleCalendar: z.boolean().optional(),
      research: z.object({
        firecrawlKey: z.string().nullable().optional(),
        firecrawlUrl: z.string().nullable().optional(),
        firecrawlConfigured: z.boolean().optional(),
      }).passthrough().optional(),
    }).passthrough() }).parse(req.body);
    if (body.settings.research) delete body.settings.research.firecrawlConfigured;
    // Research preferences and templates save independently. Merge inside the
    // upsert, clearing the old key before applying a different service URL.
    await q(
      `INSERT INTO settings (space_id, data) VALUES ($1, $2)
       ON CONFLICT (space_id) DO UPDATE SET data = settings.data || EXCLUDED.data ||
         CASE WHEN jsonb_typeof(EXCLUDED.data->'research') = 'object'
                AND jsonb_typeof(settings.data->'research') = 'object'
         THEN jsonb_build_object('research',
           (settings.data->'research') ||
           CASE WHEN (EXCLUDED.data->'research') ? 'firecrawlUrl'
                 AND COALESCE(EXCLUDED.data#>>'{research,firecrawlUrl}', '') <> COALESCE(settings.data#>>'{research,firecrawlUrl}', '')
                THEN '{"firecrawlKey":null}'::jsonb ELSE '{}'::jsonb END ||
           (EXCLUDED.data->'research'))
         ELSE '{}'::jsonb END`,
      [(req.params as any).spaceId, JSON.stringify(body.settings)]
    );
    return { ok: true };
  });
}
