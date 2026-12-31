import type Stripe from 'stripe';
import { pathToFileURL } from 'node:url';
import { validatePublicDeployment } from '../deployment.js';
import { cloudPlans, type CloudPlan } from './plans.js';
import { liveMode, publicPlan, stripe } from './subscriptions.js';

export const requiredEvents = [
  'checkout.session.completed', 'checkout.session.expired', 'checkout.session.async_payment_succeeded',
  'customer.subscription.created', 'customer.subscription.updated', 'customer.subscription.deleted',
  'customer.subscription.paused', 'customer.subscription.resumed', 'invoice.paid', 'invoice.payment_failed',
];

export function checkEndpoints(origin: string, endpoints: Stripe.WebhookEndpoint[], portal?: Stripe.BillingPortal.Configuration) {
  const webhook = endpoints.find(e => e.url === origin + '/api/billing/webhook' && e.status === 'enabled' && e.livemode === liveMode);
  if (!webhook) throw Error('Enable the Cloud webhook for this origin and payment environment.');
  const missing = requiredEvents.filter(name => !webhook.enabled_events.includes('*') && !webhook.enabled_events.includes(name));
  if (missing.length) throw Error('Missing webhook events — ' + missing.join(', '));
  const features = portal?.features;
  if (!portal?.active || portal.livemode !== liveMode || !features?.payment_method_update.enabled ||
    !features.invoice_history.enabled || !features.subscription_cancel.enabled ||
    features.subscription_cancel.mode !== 'at_period_end' || features.subscription_update.enabled) {
    throw Error('Configure the default portal for invoices, payment updates and end-of-period cancellation only.');
  }
}

export function checkPrices(plans: CloudPlan[], prices: Stripe.Price[]) {
  const products = new Set<string>();
  return plans.map(({ id, priceId, workspaceLimit }, index) => {
    const price = prices[index];
    if (price?.id !== priceId || price.type !== 'recurring' || price.billing_scheme !== 'per_unit') {
      throw Error(`Configure a flat recurring Stripe price for the ${id} plan.`);
    }
    const product = typeof price.product === 'string' ? price.product : price.product.id;
    if (products.has(product)) throw Error('Give each Cloud plan its own Stripe product so customers can identify it on invoices.');
    products.add(product);
    return { id, workspaceLimit, ...publicPlan(price) };
  });
}

export function mailTransport(env: NodeJS.ProcessEnv) {
  if (env.FORWARDEMAIL_API_KEY) return env.SMTP_HOST ? 'Forward Email REST with SMTP fallback' : 'Forward Email REST';
  if (env.SMTP_HOST) return 'SMTP';
  throw Error('Configure signup and password recovery mail.');
}

async function check() {
  validatePublicDeployment();
  const env = process.env;
  if (!stripe || env.SET_DEPLOYMENT_MODE !== 'cloud') throw Error('Configure paid Cloud first.');
  if (process.argv.includes('--live') !== liveMode) throw Error('Use test keys for staging. A live configuration requires --live.');
  if (env.SET_PRIVATE_PREVIEW === '1' || env.SET_CODEX_OAUTH_ENABLED === '1' || env.SET_CODEX_VOICE_ENABLED === '1') {
    throw Error('Disable private preview and personal Codex sign-in for paid Cloud.');
  }
  if (!/^[a-f0-9]{40}$/i.test(env.SET_BUILD_REVISION || '')) throw Error('Pin SET_BUILD_REVISION to the full release SHA.');
  console.log(`Mail transport configured for ${mailTransport(env)}. Delivery was not tested.`);
  const origin = new URL(env.APP_URL!).origin;
  if (liveMode && /^(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(new URL(origin).hostname)) throw Error('Live checkout requires a public origin.');
  console.log('PASS Cloud configuration and payment mode. Registration is ' + (env.REGISTRATION_OPEN === '1' ? 'open.' : 'closed.'));
  if (!process.argv.includes('--stripe')) {
    console.log('Stripe checks skipped. Use --stripe for read-only price, webhook and portal checks.');
    return;
  }
  const plans = cloudPlans(env);
  const client = stripe;
  const [prices, hooks, portals] = await Promise.all([
    Promise.all(plans.map(plan => client.prices.retrieve(plan.priceId))),
    stripe.webhookEndpoints.list({ limit: 100 }),
    stripe.billingPortal.configurations.list({ is_default: true, active: true, limit: 1 }),
  ]).catch(() => { throw Error('Stripe read failed. Check key permissions, prices and network.'); });
  const checked = checkPrices(plans, prices);
  checkEndpoints(origin, hooks.data, portals.data[0]);
  for (const plan of checked) {
    console.log(`PASS Stripe ${plan.id} plan. ${plan.currency} ${plan.amount} every ${plan.count} ${plan.interval}(s) for up to ${plan.workspaceLimit} workspace(s).`);
  }
  console.log('Run a test checkout and verify signed delivery separately.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  check().catch(error => { console.error(error.message); process.exitCode = 1; });
}
