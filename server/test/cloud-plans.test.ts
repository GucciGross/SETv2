import assert from 'node:assert/strict';
import test from 'node:test';
import type Stripe from 'stripe';
import { cloudPlans } from '../src/billing/plans.js';
import { checkPrices } from '../src/billing/preflight.js';
import { validatePublicDeployment } from '../src/deployment.js';

const cloud = {
  SET_DEPLOYMENT_MODE: 'cloud', APP_URL: 'https://set.example', WEB_ORIGIN: 'https://set.example',
  DATABASE_URL: 'postgres://example:example-only-password@db/set', JWT_SECRET: 'x'.repeat(48),
};
const team = {
  ...cloud, STRIPE_SECRET_KEY: 'rk_test_fixture', STRIPE_WEBHOOK_SECRET: 'whsec_fixture', SET_CLOUD_PRICE_ID: 'price_team',
};
const both = { ...team, SET_CLOUD_MULTI_PRICE_ID: 'price_multi' };

test('Team stays first and the optional plan includes its primary workspace in the total', () => {
  const first = { id: 'team', priceId: 'price_team', workspaceLimit: 1 };
  assert.deepEqual(cloudPlans(cloud), []);
  assert.deepEqual(cloudPlans({ ...team, SET_CLOUD_MULTI_PRICE_ID: '' }), [first]);
  assert.deepEqual(cloudPlans(both), [first, { id: 'multi', priceId: 'price_multi', workspaceLimit: 5 }]);
  for (const limit of ['2', '7', String(Number.MAX_SAFE_INTEGER)]) {
    const env = { ...both, SET_CLOUD_MULTI_WORKSPACE_LIMIT: limit };
    validatePublicDeployment(env);
    assert.equal(cloudPlans(env)[1].workspaceLimit, Number(limit));
  }
});

test('Cloud rejects ambiguous prices and unsafe capacity while Community ignores all plan settings', () => {
  for (const patch of [
    { SET_CLOUD_PRICE_ID: '' }, { SET_CLOUD_PRICE_ID: 'prod_team' },
    { SET_CLOUD_MULTI_PRICE_ID: 'price_team' }, { SET_CLOUD_MULTI_PRICE_ID: 'prod_multi' },
    { STRIPE_SECRET_KEY: '' }, { STRIPE_WEBHOOK_SECRET: '' },
  ]) assert.throws(() => validatePublicDeployment({ ...both, ...patch }), /Stripe/);
  for (const limit of ['1', '0', '-2', '2.5', '2e3', '0xff', ' ', '2 seats', '9007199254740992']) {
    assert.throws(() => validatePublicDeployment({ ...both, SET_CLOUD_MULTI_WORKSPACE_LIMIT: limit }), /SET_CLOUD_MULTI_WORKSPACE_LIMIT/);
  }
  const community = {
    ...both, SET_DEPLOYMENT_MODE: 'self-hosted', SET_EXPOSURE: 'public',
    SET_CLOUD_MULTI_PRICE_ID: 'price_team', SET_CLOUD_MULTI_WORKSPACE_LIMIT: '0',
  };
  validatePublicDeployment(community);
  assert.deepEqual(cloudPlans(community), []);
});

test('preflight checks every price for flat recurring billing, separate products and the same payment mode', () => {
  const plans = cloudPlans(both);
  const first = {
    id: 'price_team', product: 'prod_team', active: true, unit_amount: 1200, currency: 'usd', livemode: false,
    type: 'recurring', billing_scheme: 'per_unit', recurring: { interval: 'month', interval_count: 1, usage_type: 'licensed' },
  } as Stripe.Price;
  const second = { ...first, id: 'price_multi', product: 'prod_multi', unit_amount: 3000 };
  assert.deepEqual(checkPrices(plans, [first, second]).map(p => p.amount), ['12.00', '30.00']);
  assert.throws(() => checkPrices(plans, [first]));
  for (const patch of [
    { product: first.product }, { product: { id: first.product } }, { id: first.id }, { type: 'one_time' },
    { livemode: true }, { billing_scheme: 'tiered' }, { active: false }, { unit_amount: 0 },
    { recurring: { ...second.recurring!, usage_type: 'metered' } },
  ]) assert.throws(() => checkPrices(plans, [first, { ...second, ...patch } as Stripe.Price]));
});
