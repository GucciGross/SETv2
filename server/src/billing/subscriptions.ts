import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { PoolClient } from 'pg';
import Stripe from 'stripe';
import { z } from 'zod';
import { config } from '../config.js';
import { companyUrl } from './enterpriseConfig.js';
import { pool, q } from '../db.js';
import { isCloud } from '../lib/cloud-access.js';
import { getMembershipRole, requireUser, type Role } from '../lib/http.js';
import { cloudPlans, hostedEnrollmentOpen, type CloudPlan, type PlanId } from './plans.js';

const key = process.env.STRIPE_SECRET_KEY;
export const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
const plans = isCloud() ? cloudPlans() : [];
export const stripe = isCloud() && key && webhookSecret && plans.length
  ? new Stripe(key, { timeout: 8000, maxNetworkRetries: 1 }) : null;
export const liveMode = !!key?.includes('_live_');

export function publicPlan(price: Stripe.Price) {
  const period = price.recurring;
  if (!price.active || !period || period.usage_type !== 'licensed' || !price.unit_amount || price.unit_amount < 0 ||
      price.type !== 'recurring' || price.billing_scheme !== 'per_unit' ||
      price.transform_quantity || price.livemode !== liveMode) throw new Error('Invalid workspace price');
  // Stripe charge units, including two-decimal compatibility for ISK and UGX.
  const zero = new Set('bif clp djf gnf jpy kmf krw mga pyg rwf vnd vuv xaf xof xpf'.split(' '));
  const currency = price.currency.toUpperCase();
  const digits = zero.has(price.currency) ? 0 : 2;
  return { amount: (price.unit_amount / 10 ** digits).toFixed(digits), currency,
    interval: period.interval, count: period.interval_count };
}

const cache = new Map<string, { until: number; price: Promise<ReturnType<typeof publicPlan> | null> }>();
// Agent discovery never fetches a price or starts a Stripe session. Reuse only
// fresh public price information fetched for SET's own plan selection screen.
export async function cachedCloudPlans() {
  if (!hostedEnrollmentOpen || !isCloud() || !stripe) return [];
  return Promise.all(plans.map(async ({ id, priceId, workspaceLimit }) => {
    const entry = cache.get(priceId);
    const price = entry && entry.until > Date.now() ? await entry.price : null;
    return { id, workspaceLimit, price };
  }));
}

async function publishedPlans(client: Stripe) {
  const result = await Promise.all(plans.map(async ({ id, priceId, workspaceLimit }) => {
    let cached = cache.get(priceId);
    if (!cached || cached.until < Date.now()) {
      cached = { until: Date.now() + 60_000, price: client.prices.retrieve(priceId).then(publicPlan).catch(() => null) };
      cache.set(priceId, cached);
    }
    const price = await cached.price;
    // Coalesce concurrent requests, but let retries recover after a short outage.
    if (!price) cached.until = Math.min(cached.until, Date.now() + 2000);
    return { id, workspaceLimit, price };
  }));
  return {
    plan: result.find(p => p.id === 'team')?.price ?? null,
    plans: result.flatMap(({ id, workspaceLimit, price }) => price ? [{ id, workspaceLimit, ...price }] : []),
  };
}

type Row = {
  enterprise_id: string | null;
  space_id: string; customer_id: string | null; subscription_id: string | null;
  status: string; paid_through: Date | null; cancel_at_period_end: boolean;
  checkout_id: string | null; checkout_until: Date | null; checkout_attempt: string;
  plan: PlanId | null; checkout_plan: PlanId | null; billing_space_id: string | null; workspace_limit: string;
};
const canStart = (status: string) => ['unsubscribed', 'incomplete_expired', 'canceled'].includes(status);
// A never-subscribed customer becomes eligible again only after Stripe
// confirms checkout expiration and the matching checkout_id is cleared.
const canLink = (row?: Row) => !row || (!row.enterprise_id && !row.billing_space_id && !row.subscription_id &&
  !row.checkout_id && row.status === 'unsubscribed');

export async function withCloudStatus<T extends { id: string; role: Role }>(spaces: T[], userId?: string) {
  if (!isCloud() || !spaces.length) return spaces;
  return loadCloudStatus(spaces, userId);
}

export async function connectedSubscription(id: string, role: Role) {
  if (!isCloud()) return null;
  const [space] = await loadCloudStatus([{ id, role }]);
  return space.cloud;
}

async function loadCloudStatus<T extends { id: string; role: Role }>(spaces: T[], userId?: string) {
  const records = await q<Row & { active: boolean; owns_payer: boolean; used: number; slug: string | null }>(
    `SELECT b.*, e.slug, a.space_id IS NOT NULL AS active,
       EXISTS (SELECT 1 FROM memberships m WHERE m.user_id=$2 AND m.space_id=b.billing_space_id AND m.role='owner') AS owns_payer,
       1 + (SELECT count(*)::int FROM cloud_subscriptions child WHERE child.billing_space_id=b.space_id) AS used
       FROM cloud_subscriptions b
       LEFT JOIN enterprise_accounts e ON e.id=b.enterprise_id
       LEFT JOIN cloud_active_spaces a USING (space_id) WHERE b.space_id = ANY($1::uuid[])`,
    [spaces.map(s => s.id), userId ?? null]);
  const byId = new Map(records.map(r => [r.space_id, r]));
  return spaces.map(space => {
    const row = byId.get(space.id);
    const owner = space.role === 'owner';
    const covered = !!row?.billing_space_id;
    const canManage = owner && !covered && !row?.enterprise_id;
    const status = row?.enterprise_id ? 'active' : row?.status ?? 'unsubscribed';
    const pending = row?.checkout_until && row.checkout_until > new Date();
    return { ...space, cloud: {
      active: !!row?.active,
      status: covered ? (row.active ? 'active' : 'paused')
        : pending ? 'pending' : status === 'active' && !row?.active ? 'expired' : status,
      covered, canManage, canLink: owner && canLink(row),
      ...(owner && row?.owns_payer ? { billingSpaceId: row.billing_space_id } : {}),
      plan: row?.enterprise_id ? 'enterprise' as const : covered ? 'multi' : row?.plan ?? null,
      ...(row?.slug && { companyUrl: companyUrl(row.slug) }),
      checkoutPlan: canManage && pending ? row.checkout_plan : null,
      workspaceLimit: Number(row?.workspace_limit ?? 1),
      used: canManage ? row?.used ?? 1 : 1,
      paidThrough: row?.paid_through ?? null,
      cancelAtPeriodEnd: !!row?.cancel_at_period_end,
      hasCustomer: !covered && !!row?.customer_id,
      checkoutEnabled: hostedEnrollmentOpen && !!stripe && canManage && canStart(status),
    } };
  });
}

async function transaction<T>(fn: (db: PoolClient) => Promise<T>) {
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    await db.query("SET LOCAL lock_timeout = '5s'");
    const result = await fn(db);
    await db.query('COMMIT');
    return result;
  } catch (e) {
    await db.query('ROLLBACK');
    throw e;
  } finally { db.release(); }
}

// Use Stripe's current state, never event delivery order, a browser redirect or a
// client-supplied price. The actual subscription item determines the plan.
export function entitlement(subs: Stripe.Subscription[], spaceId: string, customer: string, catalog: CloudPlan[]) {
  const matches = subs.filter(s => s.customer === customer && s.metadata.setSpaceId === spaceId);
  const open = matches.filter(s => !canStart(s.status));
  const sub = open[0] ?? matches[0];
  if (!sub) return null;
  const item = sub.items.data[0];
  const plan = catalog.find(p => p.priceId === item?.price.id);
  const validPlan = open.length <= 1 && !sub.items.has_more && sub.items.data.length === 1 && !!plan && item.quantity === 1;
  const invoice = sub.latest_invoice;
  // A paid invoice unlocks the period, including a $0 invoice from a 100% promotion code
  // (owner-issued free months). Unpaid invoices (open/void) never grant access.
  const paid = invoice && typeof invoice !== 'string' && invoice.status === 'paid';
  const status = !canStart(sub.status) && !validPlan ? 'review'
    : sub.status === 'active' && !paid ? 'pending_payment' : sub.status;
  const end = status === 'active' ? Math.min(item.current_period_end, sub.cancel_at ?? Infinity) : null;
  return { id: sub.id, status, through: end ? new Date(end * 1000) : null,
    plan: validPlan ? plan!.id : null, workspaceLimit: validPlan ? plan!.workspaceLimit : 1,
    cancel: sub.cancel_at_period_end || !!sub.cancel_at };
}

async function reconcile(db: PoolClient, client: Stripe, row: Row, customer: string) {
  const list = await client.subscriptions.list({ customer, status: 'all', limit: 100, expand: ['data.latest_invoice'] });
  const state = entitlement(list.data, row.space_id, customer, plans);
  if (!state) return false;
  const clear = !canStart(state.status) || state.id !== row.subscription_id;
  await db.query(`UPDATE cloud_subscriptions SET subscription_id=$2, status=$3, paid_through=$4,
    cancel_at_period_end=$5, updated_at=now(), plan=$7, workspace_limit=$8,
    checkout_id=CASE WHEN $6 THEN NULL ELSE checkout_id END,
    checkout_plan=CASE WHEN $6 THEN NULL ELSE checkout_plan END,
    checkout_until=CASE WHEN $6 THEN NULL ELSE checkout_until END,
    checkout_attempt=CASE WHEN $6 THEN gen_random_uuid() ELSE checkout_attempt END WHERE space_id=$1`,
    [row.space_id, state.id, state.status, state.through, state.cancel, clear, state.plan, state.workspaceLimit]);
  return !canStart(state.status);
}

export async function subscriptionEvent(client: Stripe, event: Stripe.Event) {
  if (!/^(customer\.subscription\.|invoice\.|checkout\.session\.)/.test(event.type)) return;
  const object = event.data.object as Stripe.Subscription | Stripe.Invoice | Stripe.Checkout.Session;
  if (object.object === 'checkout.session' && object.mode !== 'subscription') return;
  const customer = typeof object.customer === 'string' ? object.customer : object.customer?.id;
  if (!customer) return;
  await transaction(async db => {
    const row = (await db.query<Row>('SELECT * FROM cloud_subscriptions WHERE customer_id=$1 FOR UPDATE', [customer])).rows[0];
    if (!row || row.enterprise_id) return;
    const receipt = await db.query(`INSERT INTO cloud_billing_events(event_id,space_id,event_type) VALUES($1,$2,$3)
      ON CONFLICT DO NOTHING RETURNING event_id`, [event.id, row.space_id, event.type]);
    if (!receipt.rowCount) return;
    if (event.type === 'checkout.session.expired') {
      await clearCheckout(db, row.space_id, object.id);
      return;
    }
    await reconcile(db, client, row, customer);
  });
}

async function clearCheckout(db: PoolClient, id: string, checkoutId: string) {
  await db.query(`UPDATE cloud_subscriptions SET checkout_id=NULL, checkout_until=NULL, checkout_plan=NULL,
    checkout_attempt=gen_random_uuid(), updated_at=now() WHERE space_id=$1 AND checkout_id=$2`, [id, checkoutId]);
}

async function cancelCheckout(db: PoolClient, client: Stripe, row: Row, plan: PlanId) {
  if (!canStart(row.status)) return null;
  if (!row.checkout_id) return { ok: true };
  if (row.checkout_plan !== plan) return null;
  let session = await client.checkout.sessions.retrieve(row.checkout_id);
  if (session.status === 'open') session = await client.checkout.sessions.expire(row.checkout_id);
  // Never treat a completed session as canceled while payment is pending.
  if (session.status !== 'expired') return null;
  await clearCheckout(db, row.space_id, row.checkout_id);
  return { ok: true };
}

async function checkout(db: PoolClient, client: Stripe, row: Row, origin: string, plan: CloudPlan) {
  const id = row.space_id;
  let customer = row.customer_id;
  if (customer && await reconcile(db, client, row, customer)) return null;
  if (!canStart(row.status)) return null;
  if (row.checkout_id) {
    const previous = await client.checkout.sessions.retrieve(row.checkout_id);
    if (previous.status === 'open') return row.checkout_plan === plan.id ? previous.url : null;
    if (previous.status !== 'expired') return null;
    row.checkout_attempt = (await db.query('SELECT gen_random_uuid() AS id')).rows[0].id;
  }
  const price = await client.prices.retrieve(plan.priceId);
  publicPlan(price);
  if (price.id !== plan.priceId) throw new Error('Unexpected Stripe price');
  const metadata = { setSpaceId: id };
  if (!customer) {
    customer = (await client.customers.create({ metadata }, { idempotencyKey: `set-customer-${id}` })).id;
  }
  const session = await client.checkout.sessions.create({
    mode: 'subscription', integration_identifier: 'set_cloud_jkzxpqtn',
    // Owner-issued promotion codes (e.g. 100% off) are entered by the customer at Checkout.
    allow_promotion_codes: true,
    customer, client_reference_id: id, metadata, subscription_data: { metadata },
    line_items: [{ price: price.id, quantity: 1 }],
    success_url: `${origin}?subscription=success`, cancel_url: `${origin}?subscription=cancel`,
  }, { idempotencyKey: `set-checkout-${row.checkout_attempt}` });
  if (!session.url) throw new Error('Checkout URL missing');
  await db.query(`UPDATE cloud_subscriptions SET customer_id=$2, checkout_id=$3, checkout_until=to_timestamp($4),
    checkout_attempt=$5, checkout_plan=$6, updated_at=now() WHERE space_id=$1`,
    [id, customer, session.id, session.expires_at, row.checkout_attempt, plan.id]);
  return session.url;
}

async function membership(req: FastifyRequest, reply: FastifyReply, owner = false) {
  const user = await requireUser(req, reply);
  if (!user) return;
  const id = z.string().uuid().parse((req.params as { spaceId: string }).spaceId);
  const role = await getMembershipRole(user.id, id);
  if (!role || (owner && role !== 'owner')) {
    reply.code(403).send({ error: 'Workspace access denied' });
    return;
  }
  reply.header('Cache-Control', 'no-store');
  return { id: id.toLowerCase(), role };
}

async function changeCoverage(db: PoolClient, userId: string, payer: string, target: string, link: boolean) {
  if (payer === target) return 409;
  // A blank billing row is the lock shared with Checkout. Lock both spaces in
  // a fixed order and recheck both roles before counting or changing links.
  if (link) await db.query(`INSERT INTO cloud_subscriptions(space_id)
    SELECT space_id FROM memberships WHERE space_id=$1 AND user_id=$2 AND role='owner'
    ON CONFLICT DO NOTHING`, [target, userId]);
  const owners = await db.query(`SELECT space_id FROM memberships
    WHERE space_id=ANY($1::uuid[]) AND user_id=$2 AND role='owner' ORDER BY space_id FOR UPDATE`,
    [[payer, target], userId]);
  if (owners.rowCount !== 2) return 403;
  const { rows } = await db.query<Row>(`SELECT * FROM cloud_subscriptions
    WHERE space_id=ANY($1::uuid[]) ORDER BY space_id FOR UPDATE`, [[payer, target]]);
  const parent = rows.find(r => r.space_id === payer);
  const child = rows.find(r => r.space_id === target);
  if (!link) {
    if (child?.billing_space_id && child.billing_space_id !== payer) return 409;
    await db.query(`UPDATE cloud_subscriptions SET billing_space_id=NULL, updated_at=now()
      WHERE space_id=$1 AND billing_space_id=$2`, [target, payer]);
    return 200;
  }
  if (child?.billing_space_id === payer) return 200;
  if (!parent || parent.plan !== 'multi' || parent.billing_space_id || !child || !canLink(child)) return 409;
  // Count in a new statement after waiting for the payer lock, so simultaneous
  // requests for the last spot cannot both succeed.
  const result = await db.query(`UPDATE cloud_subscriptions SET billing_space_id=$1, updated_at=clock_timestamp()
    WHERE space_id=$2 AND EXISTS (
      SELECT 1 FROM cloud_subscriptions p WHERE p.space_id=$1 AND p.status='active'
        AND p.paid_through > clock_timestamp()
        AND (SELECT count(*) FROM cloud_subscriptions WHERE billing_space_id=$1) < p.workspace_limit - 1
    )`, [payer, target]);
  return result.rowCount === 1 ? 200 : 409;
}

export function subscriptionRoutes(app: FastifyInstance) {
  if (!isCloud()) return;
  app.get('/cloud/plan', async (_req, reply) => {
    const catalog = hostedEnrollmentOpen && stripe ? await publishedPlans(stripe) : { plan: null, plans: [] };
    const complete = catalog.plans.length > 0 && catalog.plans.length === plans.length;
    reply.header('Cache-Control', complete ? 'public, max-age=60' : 'no-store');
    return catalog;
  });
  const base = '/spaces/:spaceId/subscription';
  app.get(base, async (req, reply) => {
    const space = await membership(req, reply);
    if (!space) return;
    return (await withCloudStatus([space], req.user!.id))[0];
  });
  async function coverage(req: FastifyRequest, reply: FastifyReply, link: boolean) {
    const space = await membership(req, reply, true);
    if (!space) return;
    const target = link ? z.object({ spaceId: z.string().uuid() }).parse(req.body).spaceId
      : z.object({ targetId: z.string().uuid() }).parse(req.params).targetId;
    const result = await transaction(db => changeCoverage(db, req.user!.id, space.id, target.toLowerCase(), link));
    if (result === 403) return reply.code(403).send({ error: 'You must own both workspaces.' });
    if (result === 409) return reply.code(409).send({ error: 'Check the plan limit and both workspaces’ billing status.' });
    return { ok: true };
  }
  app.post(`${base}/workspaces`, (req, reply) => coverage(req, reply, true));
  app.delete(`${base}/workspaces/:targetId`, (req, reply) => coverage(req, reply, false));
  for (const action of ['checkout', 'cancel-checkout', 'portal']) {
    app.post(`${base}/${action}`, async (req, reply) => {
      const space = await membership(req, reply, true);
      if (!space) return;
      // Reject old clients before creating a billing row or retrieving a saved URL.
      // Portal and cancellation remain available to the existing billing owner.
      if (action === 'checkout' && !hostedEnrollmentOpen) {
        return reply.code(410).send({ error: 'New hosted subscriptions are closed. You can run SET on your own server.' });
      }
      const client = stripe;
      if (!client) return reply.code(503).send({ error: 'Cloud billing is unavailable' });
      const selection = z.object({ plan: z.enum(['team', 'multi']).default('team') }).parse(req.body ?? {});
      const plan = plans.find(p => p.id === selection.plan);
      if (!plan && action === 'checkout') return reply.code(400).send({ error: 'This plan is unavailable' });
      const origin = `${config.appUrl.replace(/\/+$/, '')}/app/space/${space.id}`;
      try {
        // Persist the idempotency key before any external side effects.
        await q('INSERT INTO cloud_subscriptions(space_id) VALUES ($1) ON CONFLICT DO NOTHING', [space.id]);
        const result = await transaction(async db => {
          const owner = await db.query(`SELECT 1 FROM memberships WHERE space_id=$1 AND user_id=$2 AND role='owner' FOR UPDATE`,
            [space.id, req.user!.id]);
          if (!owner.rowCount) return null;
          const row = (await db.query<Row>('SELECT * FROM cloud_subscriptions WHERE space_id=$1 FOR UPDATE', [space.id])).rows[0];
          if (!row || row.billing_space_id || row.enterprise_id) return null;
          if (action === 'checkout') return checkout(db, client, row, origin, plan!);
          if (action === 'cancel-checkout') return cancelCheckout(db, client, row, selection.plan);
          if (!row.customer_id) return null;
          return (await client.billingPortal.sessions.create({
            customer: row.customer_id, return_url: `${origin}?subscription=portal`,
          })).url;
        });
        if (!result) return reply.code(409).send({ error: 'Refresh workspace access and check the current subscription.' });
        return typeof result === 'string' ? { url: result } : result;
      } catch {
        req.log.warn('Cloud billing session unavailable');
        return reply.code(503).send({ error: 'Billing temporarily unavailable. Please try again.' });
      }
    });
  }
}
