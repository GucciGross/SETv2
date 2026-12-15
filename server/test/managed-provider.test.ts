import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { config } from '../src/config.js';
import { pool } from '../src/db.js';
import { chatCompletion, chatCompletionStream, customAllowed, embedTexts, MANAGED, managedUrl,
  providerPresets, testProvider, type Provider } from '../src/llm/router.js';
import { callTool } from '../src/mcp/workspace-tools.js';

function fixture(t: TestContext) {
  const env = process.env;
  const url = config.gatewayUrl;
  process.env = { ...env, SET_DEPLOYMENT_MODE: 'cloud', GATEWAY_CHAT_MODEL: 'text', SET_PLATFORM_ADMIN_IDS: '' };
  config.gatewayUrl = 'http://gateway:4100/v1';
  t.after(() => {
    process.env = env;
    config.gatewayUrl = url;
  });
  const p: Provider = {
    id: randomUUID(), space_id: randomUUID(), name: MANAGED, base_url: config.gatewayUrl,
    api_key: 'sk-set-' + randomBytes(24).toString('hex'),
    chat_model: 'text', embed_model: 'vector', is_default: true,
  };
  return p;
}

test('Cloud limits custom providers to public presets, Community retains custom endpoints', t => {
  const p = fixture(t);
  assert.equal(customAllowed(p), false);
  const custom = { ...p, name: 'Custom', base_url: 'https://api.openai.com/v1' };
  assert.equal(customAllowed(custom), false);
  assert.equal(customAllowed({ ...custom, api_key: null }), true);
  const local = { ...custom, api_key: null, base_url: 'http://localhost:11434/v1' };
  assert.equal(customAllowed(local), false);
  assert.ok(providerPresets().every(item => item.baseUrl.startsWith('https://')));
  process.env.SET_DEPLOYMENT_MODE = 'self-hosted';
  assert.equal(customAllowed(local), true);
  assert.equal(managedUrl(), undefined);
});

test('disabled, renamed or redirected managed rows cannot spend or expose a key through any inference path', async t => {
  const p = fixture(t);
  const upstream = t.mock.method(globalThis, 'fetch', async () => { throw Error('Unexpected request'); });
  async function denied(target: Provider) {
    await assert.rejects(chatCompletion(target,null,{ messages: [] }), /available/);
    await assert.rejects(chatCompletionStream(target,null,{ messages: [] },() => {}), /available/);
    await assert.rejects(embedTexts(target,['example']), /available/);
    assert.equal((await testProvider(target,'text')).ok, false);
  }
  await denied({ ...p, base_url: 'https://api.openai.com/v1' });
  await denied({ ...p, name: 'Custom' });
  config.gatewayUrl = undefined;
  await denied(p);
  assert.equal(upstream.mock.callCount(), 0);
});

test('MCP grants require both operator allowlisting and workspace ownership before ledger access', async t => {
  const p = fixture(t);
  const query = t.mock.method(pool, 'query', async () => { throw Error('Unexpected write'); });
  const ctx = { userId: randomUUID(), spaceId: p.space_id, role: 'owner' };
  await assert.rejects(callTool('grant_credits', { amountUsd: 1 }, ctx), /administrator/);
  process.env.SET_PLATFORM_ADMIN_IDS = ctx.userId;
  await assert.rejects(callTool('grant_credits', { amountUsd: 1 }, { ...ctx, role: 'editor' }), /Owner/);
  assert.equal(query.mock.callCount(), 0);
});
