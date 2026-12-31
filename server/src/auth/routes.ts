import type { FastifyInstance } from 'fastify';
import type { PoolClient } from 'pg';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { one, q, pool } from '../db.js';
import { signToken } from '../lib/tokens.js';
import { requireUser } from '../lib/http.js';
import crypto from 'node:crypto';
import { config } from '../config.js';
import { sendMail, htmlEmail } from '../lib/mail.js';
import { authRateLimited } from './rate-limit.js';
import { presentedSession, revokeSession } from './session.js';
import { delegatedUser } from '../lib/delegation.js';
import { isCloud } from '../lib/cloud-access.js';
import { previewEnabled, CLOUD_NOT_READY } from './preview.js';
import { mascotInput } from './mascot.js';
import { currentCompany } from '../billing/enterpriseHost.js';
import { enterpriseOperator } from '../billing/enterpriseAccess.js';
import { hostedEnrollmentOpen } from '../billing/plans.js';

const newPassword = z.string().min(8).max(200).refine(p => Buffer.byteLength(p) <= 72,
  'Use at least 8 characters and at most 72 UTF-8 bytes.');

export async function sendReset(user: { id: string; email: string }, companyUrl?: string | null) {
  if (!config.smtp.host && !config.forwardEmail.apiKey) return false;
  const token = crypto.randomBytes(32).toString('hex');
  const hash = crypto.createHash('sha256').update(token).digest('hex');
  await q(`INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES ($1, $2, now() + interval '1 hour')`, [user.id, hash]);
  const link = `${companyUrl || config.appUrl.replace(/\/+$/, '')}/reset?token=${token}`;
  const title = companyUrl ? 'Set up your SET password' : 'Reset your password';
  const message = companyUrl
    ? 'Your workspace is ready. This link expires in 1 hour. If you already have a SET password, sign in with it and ignore this link.'
    : 'A reset was requested for your SET account. This link expires in 1 hour. Ignore this email to keep your current password.';
  const { sent } = await sendMail({
    to: user.email, subject: companyUrl ? title : 'SET password reset',
    text: companyUrl ? `${message}\n\n${link}` : `Reset your SET password:\n\n${link}\n\nThis link expires in 1 hour.`,
    html: htmlEmail(title, message, { label: 'Choose a new password', url: link }),
  });
  return sent;
}

const emailAddress = z.string().trim().email();
const account = z.object({
  email: emailAddress,
  name: z.string().trim().min(1).max(120).optional(),
});
// Cloud only accepts profile fields. A submitted password must never let a
// registrant sign in before the mailbox owner follows the setup link.
const cloudRegistration = account.transform(profile => ({
  ...profile, password: crypto.randomBytes(32).toString('hex'),
}));
const communityRegistration = account.extend({ password: newPassword });
const login = z.object({ email: emailAddress, password: z.string().min(8).max(200) });
const registrationErrors = {
  email: 'Enter your full email address, including the domain ending, like name@company.com.',
  name: 'Enter a name of up to 120 characters or leave it blank.',
  password: 'Use a password with at least 8 characters and at most 72 UTF-8 bytes.',
};

async function createPersonalSpace(userId: string, name: string, database: Pick<PoolClient, 'query'> = pool) {
  const space = (await database.query(
    isCloud()
      ? `INSERT INTO spaces (name, kind, icon, owner_id) VALUES ($1, 'team', '', $2) RETURNING id`
      : `INSERT INTO spaces (name, kind, icon, owner_id) VALUES ($1, 'personal', '', $2) RETURNING id`,
    [isCloud() ? `${name}'s workspace` : `${name}'s Vault`, userId])).rows[0];
  await database.query(`INSERT INTO memberships (user_id, space_id, role) VALUES ($1, $2, 'owner')`, [userId, space.id]);
  return space.id as string;
}

// A stale open-registration setting must never authorize hosted signup,
// including first sign-in through an identity provider.
export function registrationAllowed() {
  return config.registrationOpen && (!isCloud() || hostedEnrollmentOpen) && !previewEnabled() && !currentCompany();
}

export async function authRoutes(app: FastifyInstance) {
  app.post('/auth/register', async (req, reply) => {
    if (previewEnabled()) return reply.code(403).send({ error: CLOUD_NOT_READY });
    if (!registrationAllowed()) return reply.code(403).send({ error: 'Registration is closed on this server.' });
    if (await authRateLimited(req.routeOptions.url ?? 'unknown', req.ip)) return reply.code(429).send({ error: 'Too many attempts — try again in a minute' });
    const parsed = (isCloud() ? cloudRegistration : communityRegistration).safeParse(req.body);
    if (!parsed.success) {
      const key = parsed.error.issues[0]?.path[0];
      const field = key === 'name' || key === 'password' ? key : 'email';
      return reply.code(400).send({ field, error: registrationErrors[field] });
    }
    const { email, name, password } = parsed.data;
    const hash = await bcrypt.hash(password, 10);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const user = (await client.query(
        `INSERT INTO users (email, name, password_hash) VALUES ($1, $2, $3) ON CONFLICT (email) DO NOTHING
         RETURNING id, email, name, mascot, onboarding, session_version`,
        [email.toLowerCase(), name ?? email.split('@')[0], hash])).rows[0];
      if (!user) {
        await client.query('ROLLBACK');
        if (isCloud()) return { checkEmail: true };
        return reply.code(409).send({ error: 'Email already registered' });
      }
      await createPersonalSpace(user.id, user.name, client);
      const setup = isCloud() ? crypto.randomBytes(32).toString('hex') : null;
      if (setup) {
        await client.query(`INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES ($1, $2, now() + interval '1 hour')`,
          [user.id, crypto.createHash('sha256').update(setup).digest('hex')]);
      }
      await client.query('COMMIT');
      if (setup) {
        const link = `${config.appUrl.replace(/\/+$/, '')}/reset?token=${setup}`;
        const { sent } = await sendMail({
          to: user.email, subject: 'Set up your SET Cloud account',
          text: `Choose your password within one hour:\n\n${link}\n\nIgnore this email if you did not request an account.`,
          html: htmlEmail('Welcome to SET Cloud', 'Choose your password within one hour. Ignore this email if you did not request an account.', { label: 'Choose a password', url: link }),
        });
        if (!sent) req.log.warn('Cloud signup email delivery failed. Check the mail transport.');
        return { checkEmail: true };
      }
      return { token: signToken({ ...user, sessionVersion: user.session_version }), user };
    } catch (error) { await client.query('ROLLBACK'); throw error; }
    finally { client.release(); }
  });

  app.post('/auth/login', async (req, reply) => {
    if (await authRateLimited(req.routeOptions.url ?? 'unknown', req.ip)) return reply.code(429).send({ error: 'Too many attempts — try again in a minute' });
    const parsed = login.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid credentials' });
    const { email, password } = parsed.data;
    const user = await one<{ id: string; email: string; name: string; password_hash: string; mascot: any; onboarding: any; session_version: number; is_site_admin: boolean }>(
      `SELECT id, email, name, password_hash, mascot, onboarding - 'starterPages' AS onboarding, session_version, is_site_admin FROM users WHERE email = $1`, [email.toLowerCase()]);
    if (!user || !(await bcrypt.compare(password, user.password_hash))) {
      return reply.code(401).send({ error: previewEnabled() ? CLOUD_NOT_READY : 'Invalid email or password' });
    }
    return {
      token: signToken({ id: user.id, email: user.email, name: user.name, sessionVersion: user.session_version }),
      user: { id: user.id, email: user.email, name: user.name, mascot: user.mascot ?? null, onboarding: user.onboarding ?? {}, isSiteAdmin: !!user.is_site_admin },
    };
  });

  app.post('/auth/logout', async (req, reply) => {
    const identity = presentedSession(req);
    if (!identity) return reply.code(401).send({ error: 'A personal session is required' });
    await revokeSession(identity);
    const secure = config.appUrl.startsWith('https://') || req.protocol === 'https';
    reply.header('Set-Cookie', `set_asset_session=; Path=/api/; HttpOnly; SameSite=Strict; Max-Age=0${secure ? '; Secure' : ''}`);
    reply.header('Cache-Control', 'no-store');
    return { ok: true };
  });

  app.post('/auth/forgot', async (req, reply) => {
    if (await authRateLimited(req.routeOptions.url ?? 'unknown', req.ip, 5)) return reply.code(429).send({ error: 'Too many attempts' });
    const body = z.object({ email: emailAddress }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'Invalid email' });
    const email = body.data.email.toLowerCase();
    if (!await authRateLimited('reset-recipient', email, 5, 15 * 60_000)) {
      const user = await one<{ id: string; email: string }>(`SELECT id, email, name FROM users WHERE email = $1`, [email]);
      if (user && !await sendReset(user)) req.log.warn('Password-reset mail unavailable. Check the mail transport.');
    }
    return { ok: true }; // Do not disclose account existence or delivery status.
  });

  app.post('/auth/reset', async (req, reply) => {
    if (await authRateLimited(req.routeOptions.url ?? 'unknown', req.ip, 5)) return reply.code(429).send({ error: 'Too many attempts' });
    const body = z.object({ token: z.string().min(32).max(256), password: newPassword }).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'Check your link or code and use at least 8 characters (maximum 72 UTF-8 bytes).' });
    const hash = crypto.createHash('sha256').update(body.data.token).digest('hex');
    const newHash = await bcrypt.hash(body.data.password, 10);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const reset = (await client.query(
        `SELECT user_id FROM password_resets WHERE token_hash = $1 AND NOT used AND expires_at > now()`, [hash])).rows[0];
      if (!reset) { await client.query('ROLLBACK'); return reply.code(400).send({ error: 'This link or recovery code is invalid or has expired' }); }
      // Lock the account first: multiple different reset links cannot deadlock each other.
      await client.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [reset.user_id]);
      const consumed = await client.query(
        `UPDATE password_resets SET used = true WHERE token_hash = $1 AND NOT used AND expires_at > now() RETURNING id`, [hash]);
      if (!consumed.rows.length) { await client.query('ROLLBACK'); return reply.code(400).send({ error: 'This link or recovery code is invalid or has expired' }); }
      // The migration's trigger increments session_version atomically with the password.
      await client.query(`UPDATE users SET password_hash = $2 WHERE id = $1`, [reset.user_id, newHash]);
      await client.query(`UPDATE password_resets SET used = true WHERE user_id = $1`, [reset.user_id]);
      await client.query('COMMIT');
      return { ok: true };
    } catch (error) { await client.query('ROLLBACK'); throw error; }
    finally { client.release(); }
  });

  // Changing credentials requires a personal bearer and proof of the current
  // password, even if the caller already owns the workspace or the site.
  app.post('/auth/security', async (req, reply) => {
    const session = presentedSession(req);
    if (!session || !req.headers.authorization?.startsWith('Bearer ') || delegatedUser(req))
      return reply.code(403).send({ error: 'Sign in personally to change your account.' });
    reply.header('Cache-Control', 'no-store');
    if (await authRateLimited('account-security', session.userId, 8))
      return reply.code(429).send({ error: 'Too many attempts. Try again in a minute.' });
    const currentPassword = z.string().min(8).max(200);
    const body = z.discriminatedUnion('action', [
      z.object({ action: z.literal('password'), currentPassword, password: newPassword }).strict(),
      z.object({ action: z.literal('code'), currentPassword }).strict(),
      z.object({ action: z.literal('revoke'), currentPassword }).strict(),
      z.object({ action: z.literal('logout'), currentPassword }).strict(),
    ]).safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'Check your passwords. Use at least 8 characters and at most 72 UTF-8 bytes for the new password.' });
    const user = await one<{ password_hash: string }>(
      'SELECT password_hash FROM users WHERE id=$1 AND session_version=$2', [session.userId, session.version]);
    if (!user || !await bcrypt.compare(body.data.currentPassword, user.password_hash))
      return reply.code(403).send({ error: 'Check your current password and try again.' });
    const change = body.data;
    if (change.action === 'password' && await bcrypt.compare(change.password, user.password_hash))
      return reply.code(400).send({ error: 'Choose a different password.' });
    const hash = change.action === 'password' ? await bcrypt.hash(change.password, 10) : null;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const locked = await client.query('SELECT id FROM users WHERE id=$1 AND session_version=$2 FOR UPDATE',
        [session.userId, session.version]);
      if (!locked.rowCount) {
        await client.query('ROLLBACK');
        return reply.code(409).send({ error: 'Account changed. Sign in again.' });
      }
      const code = change.action === 'code' ? crypto.randomBytes(24).toString('hex') : undefined;
      if (hash) await client.query('UPDATE users SET password_hash=$2 WHERE id=$1', [session.userId, hash]);
      if (change.action === 'logout')
        await client.query('UPDATE users SET session_version=session_version+1 WHERE id=$1', [session.userId]);
      else await client.query('UPDATE password_resets SET used=true WHERE user_id=$1 AND NOT used AND (recovery_code OR $2)',
        [session.userId, !!hash]);
      if (code) await client.query(
        `INSERT INTO password_resets(user_id,token_hash,expires_at,recovery_code) VALUES($1,$2,now()+interval '1 year',true)`,
        [session.userId, crypto.createHash('sha256').update(code).digest('hex')]);
      await client.query('COMMIT');
      return { ok: true, code };
    } catch (error) { await client.query('ROLLBACK'); throw error; }
    finally { client.release(); }
  });

  app.get('/auth/me', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const full = await one<{ mascot: any; onboarding: any; is_site_admin: boolean }>(`SELECT mascot, onboarding - 'starterPages' AS onboarding, is_site_admin FROM users WHERE id = $1`, [user.id]);
    return { user: { ...user, mascot: full?.mascot ?? null, onboarding: full?.onboarding ?? {}, isSiteAdmin: !!full?.is_site_admin,
      ...(enterpriseOperator(req, user.id) && { enterpriseOperator: true }), ...(currentCompany() && { companyAddress: true }) } };
  });

  /** Delete the account and solely owned spaces; retain shared content. */
  app.delete('/users/me', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const owned = (await client.query(
        `SELECT m.space_id FROM memberships m WHERE m.user_id = $1 AND m.role = 'owner'
         AND NOT EXISTS (SELECT 1 FROM memberships o WHERE o.space_id = m.space_id AND o.user_id <> $1 AND o.role = 'owner')`, [user.id])).rows;
      if (isCloud()) {
        // spaces.owner_id cascades on account deletion. Reassign shared
        // workspaces first and serialize with checkout on solely owned ones.
        await client.query(`UPDATE spaces s SET owner_id = (
          SELECT m.user_id FROM memberships m WHERE m.space_id=s.id AND m.role='owner' AND m.user_id<>$1
          ORDER BY m.created_at LIMIT 1) WHERE s.owner_id=$1 AND EXISTS (
          SELECT 1 FROM memberships m WHERE m.space_id=s.id AND m.role='owner' AND m.user_id<>$1)`, [user.id]);
        const ids = owned.map(o => o.space_id);
        await client.query('SELECT id FROM spaces WHERE id=ANY($1::uuid[]) FOR UPDATE', [ids]);
        const billing = await client.query(`SELECT status, checkout_id FROM cloud_subscriptions
          WHERE space_id=ANY($1::uuid[]) FOR UPDATE`, [ids]);
        if (billing.rows.some(b => b.checkout_id || !['canceled','incomplete_expired','unsubscribed'].includes(b.status))) {
          await client.query('ROLLBACK');
          return reply.code(409).send({ error: 'Transfer ownership or wait for paid subscriptions and open checkouts to end before deleting this account.' });
        }
      }
      for (const o of owned) await client.query('DELETE FROM spaces WHERE id = $1', [o.space_id]);
      await client.query('UPDATE pages SET created_by = NULL WHERE created_by = $1', [user.id]);
      await client.query('UPDATE page_versions SET edited_by = NULL WHERE edited_by = $1', [user.id]);
      await client.query('UPDATE quiz_attempts SET graded_by = NULL WHERE graded_by = $1', [user.id]);
      await client.query('DELETE FROM users WHERE id = $1', [user.id]);
      await client.query('COMMIT');
      return { ok: true, spacesDeleted: owned.length };
    } catch (error) { await client.query('ROLLBACK'); throw error; }
    finally { client.release(); }
  });

  app.put('/users/mascot', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const parsed = mascotInput.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Check your bot settings and saved looks.' });
    const { revision, ...body } = parsed.data;
    // One account, one atomic edit. An older client has no shelf to send.
    // Replaying the exact same save after a lost reply is safe on any device.
    const saved = await one<{ mascot: unknown }>(
      `UPDATE users SET mascot = CASE WHEN mascot = (mascot || $2::jsonb) THEN mascot
         ELSE COALESCE(mascot, '{}'::jsonb) || $2::jsonb ||
              jsonb_build_object('revision', COALESCE((mascot->>'revision')::bigint, 0) + 1)
       END
       WHERE id = $1 AND ($3::bigint IS NULL OR COALESCE((mascot->>'revision')::bigint, 0) = $3
                          OR mascot = (mascot || $2::jsonb))
       RETURNING mascot`, [user.id, JSON.stringify(body), revision ?? null]);
    if (!saved) return reply.code(409).send({ error: 'Your bot changed on another device. Load the latest design.' });
    return saved;
  });
  app.get('/users/preferences', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const { getPreferences } = await import('../study/briefScheduler.js');
    return { preferences: await getPreferences(user.id) };
  });
  app.put('/users/preferences', async (req, reply) => {
    const user = await requireUser(req, reply);
    if (!user) return;
    const body = z.object({ briefEnabled: z.boolean().optional(), briefHour: z.number().int().min(0).max(23).nullable().optional(), briefTz: z.string().max(64).optional(), theme: z.enum(['dark', 'light', 'system']).optional() }).parse(req.body);
    const { setPreferences } = await import('../study/briefScheduler.js');
    return { preferences: await setPreferences(user.id, body) };
  });
}
export { createPersonalSpace };
