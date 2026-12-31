import bcrypt from 'bcryptjs';
import { randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { authRateLimited } from '../auth/rate-limit.js';
import { sendReset } from '../auth/routes.js';
import { config } from '../config.js';
import { one, q } from '../db.js';
import { ContentError } from '../learning/editions.js';
import { requireUser } from '../lib/http.js';
import { fail, hash, id, tx } from '../operations/core.js';
import { enterpriseOperator, personalCloudSession } from './enterpriseAccess.js';
import { companyUrl, enterpriseConfig, validCompanySlug } from './enterpriseConfig.js';
import { currentCompany } from './enterpriseHost.js';
import { usageRoute } from './enterpriseUsage.js';
import { withCloudStatus } from './subscriptions.js';
import { hostedEnrollmentOpen } from './plans.js';

const name = z.string().trim().min(1).max(120).regex(/^[^\p{Cc}]+$/u);
const provision = z.object({
  requestId: id, name, slug: z.string().trim().toLowerCase().refine(s => validCompanySlug(s)),
  invoiceRef: z.string().trim().min(1).max(80).regex(/^[^\p{Cc}]+$/u).optional(),
  ownerEmail: z.string().trim().email().max(254).toLowerCase(), spaceId: id.optional(),
}).strict();

async function accounts(accountId?: string) {
  const rows = await q(`SELECT e.id,e.name,e.slug,e.invoice_ref AS "invoiceRef",e.created_at AS "createdAt",
      (SELECT count(*)::int FROM cloud_subscriptions WHERE enterprise_id=e.id) AS workspaces,
      s.id AS "spaceId",u.email AS "ownerEmail"
    FROM enterprise_accounts e
    LEFT JOIN cloud_subscriptions b ON b.enterprise_id=e.id AND b.enterprise_request_id=e.request_id
    LEFT JOIN spaces s ON s.id=b.space_id
    LEFT JOIN users u ON u.id=s.owner_id
    WHERE $1::uuid IS NULL OR e.id=$1 ORDER BY e.created_at DESC,e.id`, [accountId ?? null]);
  return rows.map(row => ({ ...row, url: companyUrl(row.slug) }));
}

async function createTeam(db: PoolClient, owner: string, title: string, icon = '') {
  const { rows: [team] } = await db.query(
    `INSERT INTO spaces (name,kind,icon,owner_id) VALUES ($1,'team',$2,$3) RETURNING *`, [title, icon, owner]);
  await db.query("INSERT INTO memberships(user_id,space_id,role) VALUES($1,$2,'owner')", [owner, team.id]);
  return { ...team, role: 'owner' as const };
}

async function assignAccount(db: PoolClient, operator: string, input: z.infer<typeof provision>) {
  const { requestId, name, slug, ownerEmail, spaceId } = input;
  const fingerprint = hash(input);
  const { rows: [created] } = await db.query(`INSERT INTO enterprise_accounts
      (name,slug,invoice_ref,provisioned_by,request_id,fingerprint) VALUES ($1,$2,$3,$4,$5,$6)
      ON CONFLICT DO NOTHING RETURNING id`, [name, slug, input.invoiceRef ?? slug, operator, requestId, fingerprint]);
  if (!created) {
    const { rows: [prior] } = await db.query(`SELECT id FROM enterprise_accounts
      WHERE request_id=$1 AND provisioned_by=$2 AND fingerprint=$3`, [requestId, operator, fingerprint]);
    if (!prior) fail('That address, invoice reference or request ID is already in use.');
    return { id: prior.id, replayed: true };
  }
  let team = spaceId;
  if (team) {
    const found = await db.query(`SELECT s.id FROM spaces s JOIN users u ON u.id=s.owner_id
      WHERE s.id=$1 AND u.email=$2 FOR UPDATE OF s`, [team, ownerEmail]);
    if (!found.rowCount) fail('Check the workspace ID and the primary owner’s email.', 404);
  } else {
    // An existing account keeps its login and every membership. A new one
    // can only be activated through the mailbox, never by the operator.
    const { rows: [existing] } = await db.query('SELECT id FROM users WHERE email=$1', [ownerEmail]);
    let owner = existing;
    if (!owner) {
      const password = await bcrypt.hash(randomBytes(32).toString('hex'), 10);
      await db.query(`INSERT INTO users(email,name,password_hash) VALUES ($1,$2,$3)
        ON CONFLICT (email) DO NOTHING`, [ownerEmail, ownerEmail.split('@')[0], password]);
      owner = (await db.query('SELECT id FROM users WHERE email=$1', [ownerEmail])).rows[0];
    }
    team = (await createTeam(db, owner.id, name)).id;
  }
  const assigned = await db.query(`INSERT INTO cloud_subscriptions AS b(space_id,enterprise_id,enterprise_request_id)
    VALUES ($1,$2,$3) ON CONFLICT (space_id) DO UPDATE
    SET enterprise_id=excluded.enterprise_id, enterprise_request_id=excluded.enterprise_request_id,updated_at=now()
    WHERE b.customer_id IS NULL AND b.subscription_id IS NULL AND b.checkout_id IS NULL
      AND b.billing_space_id IS NULL AND b.enterprise_id IS NULL AND b.status='unsubscribed'
      AND b.plan IS NULL AND b.checkout_plan IS NULL`, [team, created.id, requestId]);
  if (!assigned.rowCount) fail('That workspace already has a billing arrangement. Its billing hasn’t changed.');
  return { id: created.id, replayed: false };
}

export async function enterpriseRoutes(app: FastifyInstance) {
  app.addHook('onRequest', async (req, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    const user = await requireUser(req, reply);
    if (!user) return;
    if (!enterpriseOperator(req, user.id)) return reply.code(403).send({ error: 'Enterprise operator access required.' });
  });
  usageRoute(app);
  app.get('/accounts', async () => ({
    accounts: await accounts(), domain: enterpriseConfig().domain, mail: !!(config.smtp.host || config.forwardEmail.apiKey),
  }));
  app.post('/accounts', async (req, reply) => {
    if (!hostedEnrollmentOpen) return reply.code(403).send({ error: 'New hosted accounts are unavailable.' });
    const parsed = provision.safeParse(req.body);
    if (!parsed.success) {
      const field = parsed.error.issues[0].path[0];
      const errors: Record<string, string> = {
        slug: 'Choose a non-reserved address of 3 to 40 letters, numbers or hyphens. Start with a letter and end with a letter or number.',
        name: 'Enter a company name of up to 120 characters.',
        invoiceRef: 'Use up to 80 characters on a single line for the invoice reference.',
        spaceId: 'Enter the workspace UUID from its SET address.',
        ownerEmail: 'Enter the primary owner’s full email address.',
      };
      return reply.code(400).send({ field, error: errors[field] || 'Check the account details and try again.' });
    }
    try {
      const result = await tx(db => assignAccount(db, req.user!.id, parsed.data));
      return { account: (await accounts(result.id))[0], replayed: result.replayed };
    } catch (error) {
      if (error instanceof ContentError) return reply.code(error.status).send({ error: error.message });
      throw error;
    }
  });
  app.post('/accounts/:id/setup', async (req, reply) => {
    const parsed = z.object({ id }).safeParse(req.params);
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid account ID.' });
    const owner = await one(`SELECT u.id,u.email,e.slug FROM enterprise_accounts e
      JOIN cloud_subscriptions b ON b.enterprise_id=e.id AND b.enterprise_request_id=e.request_id
      JOIN spaces s ON s.id=b.space_id JOIN users u ON u.id=s.owner_id WHERE e.id=$1`, [parsed.data.id]);
    if (!owner) return reply.code(404).send({ error: 'The original workspace is no longer available.' });
    if (await authRateLimited('reset-recipient', owner.email, 5, 15 * 60_000)) {
      return reply.code(429).send({ error: 'Wait 15 minutes before sending another setup link.' });
    }
    if (!await sendReset(owner, companyUrl(owner.slug))) return reply.code(503).send({ error: 'Email unavailable. Check mail delivery and try again.' });
    return { sent: true };
  });
}

const additionalTeam = z.object({ name, icon: z.string().max(128).optional(), enterpriseSpaceId: id, requestId: id }).strict();
export async function companyWorkspace(req: FastifyRequest, reply: FastifyReply, userId: string) {
  if (!personalCloudSession(req, userId)) return reply.code(403).send({ error: 'Use your own SET account to create a workspace.' });
  const parsed = additionalTeam.safeParse(req.body);
  if (!parsed.success) return reply.code(400).send({ error: 'Choose a company workspace you own and enter a name.' });
  const { enterpriseSpaceId, requestId, name, icon } = parsed.data;
  try {
    const space = await tx(async db => {
      const { rows: [company] } = await db.query(`SELECT e.id FROM enterprise_accounts e
        JOIN cloud_subscriptions b ON b.enterprise_id=e.id JOIN workspace_members m ON m.space_id=b.space_id
        WHERE b.space_id=$1 AND m.user_id=$2 AND m.role='owner' AND m.suspended_at IS NULL
        FOR UPDATE OF e,m`, [enterpriseSpaceId, userId]);
      if (!company || (currentCompany() && company.id !== currentCompany()?.id)) fail('A company workspace owner is required.', 403);
      const { rows: [existing] } = await db.query(`SELECT s.* FROM cloud_subscriptions b JOIN spaces s ON s.id=b.space_id
        WHERE b.enterprise_id=$1 AND b.enterprise_request_id=$2`, [company.id, requestId]);
      if (existing) {
        if (existing.name !== name || existing.owner_id !== userId || existing.icon !== (icon ?? '')) fail('That request ID has already been used.');
        return { ...existing, role: 'owner' as const };
      }
      const created = await createTeam(db, userId, name, icon);
      await db.query('INSERT INTO cloud_subscriptions(space_id,enterprise_id,enterprise_request_id) VALUES ($1,$2,$3)',
        [created.id, company.id, requestId]);
      return created;
    });
    return { space: (await withCloudStatus([space], userId))[0] };
  } catch (error) {
    if (error instanceof ContentError) return reply.code(error.status).send({ error: error.message });
    throw error;
  }
}
