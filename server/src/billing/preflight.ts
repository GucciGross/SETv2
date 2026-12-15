import type Stripe from 'stripe';
import { pathToFileURL } from 'node:url';
import { validatePublicDeployment } from '../deployment.js';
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

async function check() {
  validatePublicDeployment();
  const env = process.env;
  if (!stripe || env.SET_DEPLOYMENT_MODE !== 'cloud') throw Error('Configure paid Cloud first.');
  if (process.argv.includes('--live') !== liveMode) throw Error('Use test keys for staging. A live configuration requires --live.');
  if (env.SET_PRIVATE_PREVIEW === '1' || env.SET_CODEX_OAUTH_ENABLED === '1' || env.SET_CODEX_VOICE_ENABLED === '1') {
    throw Error('Disable private preview and personal Codex sign-in for paid Cloud.');
  }
  if (!/^[a-f0-9]{40}$/i.test(env.SET_BUILD_REVISION || '')) throw Error('Pin SET_BUILD_REVISION to the full release SHA.');
  if (!env.SMTP_HOST && !env.FORWARDEMAIL_API_KEY) throw Error('Configure signup and password recovery mail.');
  const origin = new URL(env.APP_URL!).origin;
  if (liveMode && /^(localhost|127\.|0\.0\.0\.0|\[::1\])/.test(new URL(origin).hostname)) throw Error('Live checkout requires a public origin.');
  console.log('PASS Cloud configuration and payment mode. Registration is ' + (env.REGISTRATION_OPEN === '1' ? 'open.' : 'closed.'));
  if (!process.argv.includes('--stripe')) {
    console.log('Stripe checks skipped. Use --stripe for read-only price, webhook and portal checks.');
    return;
  }
  const [price, hooks, portals] = await Promise.all([
    stripe.prices.retrieve(env.SET_CLOUD_PRICE_ID!),
    stripe.webhookEndpoints.list({ limit: 100 }),
    stripe.billingPortal.configurations.list({ is_default: true, active: true, limit: 1 }),
  ]).catch(() => { throw Error('Stripe read failed. Check key permissions, price and network.'); });
  const plan = publicPlan(price);
  checkEndpoints(origin, hooks.data, portals.data[0]);
  console.log(`PASS Stripe settings. ${plan.currency} ${plan.amount} every ${plan.count} ${plan.interval}(s) per workspace.`);
  console.log('Run a test checkout and verify signed delivery separately.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  check().catch(error => { console.error(error.message); process.exitCode = 1; });
}
