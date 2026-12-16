import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { PoolClient } from 'pg';
import Stripe from 'stripe';
import { z } from 'zod';
import { config } from '../config.js';
import { pool, q } from '../db.js';
import { isCloud } from '../lib/cloud-access.js';
import { getMembershipRole, requireUser, type Role } from '../lib/http.js';

const key = process.env.STRIPE_SECRET_KEY;
export const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
const priceId = process.env.SET_CLOUD_PRICE_ID;
export const stripe = isCloud() && key && webhookSecret && priceId
  ? new Stripe(key, { timeout: 8000, maxNetworkRetries: 1 }) : null;
export const liveMode = !!key?.includes('_live_');

export function publicPlan(price: Stripe.Price) {
  const period = price.recurring;
  if (!price.active || !period || period.usage_type !== 'licensed' || !price.unit_amount ||
      price.transform_quantity || price.livemode !== liveMode) throw new Error('Invalid workspace price');
  // Stripe charge units, including two-decimal compatibility for ISK and UGX.
  const zero = new Set('bif clp djf gnf jpy kmf krw mga pyg rwf vnd vuv xaf xof xpf'.split(' '));
  const currency = price.currency.toUpperCase();
  const digits = zero.has(price.currency) ? 0 : 2;
  return { amount: (price.unit_amount / 10 ** digits).toFixed(digits), currency,
    interval: period.interval, count: period.interval_count };
}

let cached: { until: number; plan: Promise<ReturnType<typeof publicPlan> | null> } | undefined;
function publishedPrice(client: Stripe) {
  if (!cached || cached.until < Date.now()) {
    cached = { until: Date.now() + 60_000,
      plan: client.prices.retrieve(priceId!).then(publicPlan).catch(() => null) };
  }
  return cached.plan;
}

type Row = {
  space_id: string; customer_id: string | null; subscription_id: string | null;
  status: string; paid_through: Date | null; cancel_at_period_end: boolean;
  checkout_id: string | null; checkout_until: Date | null; checkout_attempt: string;
};
const canStart = (status: string) => ['unsubscribed', 'incomplete_expired', 'canceled'].includes(status);

export async function withCloudStatus<T extends { id: string; role: Role }>(spaces: T[]) {
  if (!isCloud() || !spaces.length) return spaces;
  const records = await q<Row & { active: boolean }>(
    `SELECT b.*, a.space_id IS NOT NULL AS active FROM cloud_subscriptions b
       LEFT JOIN cloud_active_spaces a USING (space_id) WHERE b.space_id = ANY($1::uuid[])`,
    [spaces.map(s => s.id)]);
  const byId = new Map(records.map(r => [r.space_id, r]));
  return spaces.map(space => {
    const row = byId.get(space.id);
    const status = row?.status ?? 'unsubscribed';
    const pending = row?.checkout_until && row.checkout_until > new Date();
    return { ...space, cloud: {
      active: !!row?.active,
      status: pending ? 'pending' : status === 'active' && !row?.active ? 'expired' : status,
      paidThrough: row?.paid_through ?? null,
      cancelAtPeriodEnd: !!row?.cancel_at_period_end,
      canManage: space.role === 'owner',
      hasCustomer: !!row?.customer_id,
      checkoutEnabled: !!stripe && canStart(status),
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
// client-supplied price. One dedicated customer per workspace, one flat price.
export function entitlement(subs: Stripe.Subscription[], spaceId: string, customer: string, price: string) {
  const matches = subs.filter(s => s.customer === customer && s.metadata.setSpaceId === spaceId);
  const open = matches.filter(s => !canStart(s.status));
  const sub = open[0] ?? matches[0];
  if (!sub) return null;
  const item = sub.items.data[0];
  const validPlan = open.length <= 1 && sub.items.data.length === 1 && item.price.id === price && item.quantity === 1;
  const invoice = sub.latest_invoice;
  // A paid invoice unlocks the period, including a $0 invoice from a 100% promotion code
  // (owner-issued free months). Unpaid invoices (open/void) never grant access.
  const paid = invoice && typeof invoice !== 'string' && invoice.status === 'paid';
  const status = !canStart(sub.status) && !validPlan ? 'review'
    : sub.status === 'active' && !paid ? 'pending_payment' : sub.status;
  const end = status === 'active' ? Math.min(item.current_period_end, sub.cancel_at ?? Infinity) : null;
  return { id: sub.id, status, through: end ? new Date(end * 1000) : null,
    cancel: sub.cancel_at_period_end || !!sub.cancel_at };
}

async function reconcile(db: PoolClient, client: Stripe, row: Row, customer: string) {
  const list = await client.subscriptions.list({ customer, status: 'all', limit: 100, expand: ['data.latest_invoice'] });
  const state = entitlement(list.data, row.space_id, customer, priceId!);
  if (!state) return false;
  const clear = !canStart(state.status) || state.id !== row.subscription_id;
  await db.query(`UPDATE cloud_subscriptions SET subscription_id=$2, status=$3, paid_through=$4,
    cancel_at_period_end=$5, updated_at=now(),
    checkout_id=CASE WHEN $6 THEN NULL ELSE checkout_id END,
    checkout_until=CASE WHEN $6 THEN NULL ELSE checkout_until END,
    checkout_attempt=CASE WHEN $6 THEN gen_random_uuid() ELSE checkout_attempt END WHERE space_id=$1`,
    [row.space_id, state.id, state.status, state.through, state.cancel, clear]);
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
    if (!row) return;
    const receipt = await db.query(`INSERT INTO cloud_billing_events(event_id,space_id,event_type) VALUES($1,$2,$3)
      ON CONFLICT DO NOTHING RETURNING event_id`, [event.id, row.space_id, event.type]);
    if (!receipt.rowCount) return;
    if (event.type === 'checkout.session.expired') {
      await db.query(`UPDATE cloud_subscriptions SET checkout_id=NULL, checkout_until=NULL,
        checkout_attempt=gen_random_uuid(), updated_at=now() WHERE space_id=$1 AND checkout_id=$2`, [row.space_id, object.id]);
      return;
    }
    await reconcile(db, client, row, customer);
  });
}

async function checkout(db: PoolClient, client: Stripe, row: Row, origin: string) {
  const id = row.space_id;
  let customer = row.customer_id;
  if (customer && await reconcile(db, client, row, customer)) return null;
  if (!canStart(row.status)) return null;
  if (row.checkout_id) {
    const previous = await client.checkout.sessions.retrieve(row.checkout_id);
    if (previous.status === 'open') return previous.url;
    if (previous.status !== 'expired') return null;
    row.checkout_attempt = (await db.query('SELECT gen_random_uuid() AS id')).rows[0].id;
  }
  const price = await client.prices.retrieve(priceId!);
  publicPlan(price);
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
    checkout_attempt=$5, updated_at=now() WHERE space_id=$1`, [id, customer, session.id, session.expires_at, row.checkout_attempt]);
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
  return { id, role };
}

export function subscriptionRoutes(app: FastifyInstance) {
  if (!isCloud()) return;
  app.get('/cloud/plan', async (_req, reply) => {
    reply.header('Cache-Control', 'public, max-age=60');
    return { plan: stripe ? await publishedPrice(stripe) : null };
  });
  const base = '/spaces/:spaceId/subscription';
  app.get(base, async (req, reply) => {
    const space = await membership(req, reply);
    if (!space) return;
    return (await withCloudStatus([space]))[0];
  });
  for (const action of ['checkout', 'portal']) {
    app.post(`${base}/${action}`, async (req, reply) => {
      const space = await membership(req, reply, true);
      if (!space) return;
      const client = stripe;
      if (!client) return reply.code(503).send({ error: 'Cloud billing is unavailable' });
      const origin = `${config.appUrl.replace(/\/+$/, '')}/app/space/${space.id}`;
      try {
        // Persist the idempotency key before any external side effects.
        await q('INSERT INTO cloud_subscriptions(space_id) VALUES ($1) ON CONFLICT DO NOTHING', [space.id]);
        const url = await transaction(async db => {
          const row = (await db.query<Row>(`SELECT b.* FROM cloud_subscriptions b JOIN memberships m USING (space_id)
            WHERE b.space_id=$1 AND m.user_id=$2 AND m.role='owner' FOR UPDATE`, [space.id, req.user!.id])).rows[0];
          if (!row) return null;
          if (action === 'checkout') return checkout(db, client, row, origin);
          if (!row.customer_id) return null;
          return (await client.billingPortal.sessions.create({
            customer: row.customer_id, return_url: `${origin}?subscription=portal`,
          })).url;
        });
        if (!url) return reply.code(409).send({ error: 'Refresh workspace access and check the current subscription.' });
        return { url };
      } catch {
        req.log.warn('Cloud billing session unavailable');
        return reply.code(503).send({ error: 'Billing temporarily unavailable. Please try again.' });
      }
    });
  }
}
