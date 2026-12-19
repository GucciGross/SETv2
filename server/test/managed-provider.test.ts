import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { config } from '../src/config.js';
import { pool } from '../src/db.js';
import { chatCompletion, chatCompletionStream, customAllowed, embedTexts, MANAGED, managedUrl,
  providerPresets, testProvider, type Provider } from '../src/llm/router.js';
import { publicLookup, publicProviderAgent } from '../src/llm/endpoint.js';
import { testConnection } from '../src/llm/router.js';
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

test('Cloud accepts arbitrary public HTTPS providers and Community retains local endpoints', t => {
  const p = fixture(t);
  assert.equal(customAllowed(p), false);
  const custom = { ...p, name: 'Custom', base_url: 'https://api.openai.com/v1' };
  assert.equal(customAllowed(custom), false);
  assert.equal(customAllowed({ ...custom, api_key: null }), true);
  const personal = { ...custom, api_key: 'fixture-key' };
  for (const base_url of ['https://api.z.ai/api/coding/paas/v4', 'https://compatible.example.invalid:8443/v2']) {
    assert.equal(customAllowed({ ...personal, base_url }), true);
  }
  for (const base_url of ['http://example.org/v1', 'https://localhost/v1', 'https://internal/v1',
    'https://127.0.0.1', 'https://[::1]', 'https://[::ffff:10.1.1.1]', 'https://169.254.169.254/v1',
    'https://example.org/v1?key=private', 'https://user:pass@example.org/v1']) {
    assert.equal(customAllowed({ ...personal, base_url }), false);
  }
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

test('Cloud checks socket destinations and applies the same dispatcher to every provider request', async t => {
  const p = { ...fixture(t), name: 'Custom', api_key: 'fixture',
    base_url: 'https://models.example.invalid/api/coding/paas/v4/' };
  await new Promise<void>((resolve, reject) => publicLookup('localhost', { all: true }, error =>
    error ? resolve() : reject(Error('Local address accepted'))));
  const paths: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, options: any) => {
    assert.equal(options.dispatcher, publicProviderAgent);
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers.authorization, 'Bearer fixture');
    assert.equal(options.headers['x-set-space-id'], undefined);
    assert.ok(url.startsWith(p.base_url));
    paths.push(url.slice(p.base_url.length));
    const body = JSON.parse(options.body);
    if (body.input) return Response.json({ data: [{ embedding: [1, 2] }] });
    if (body.stream) return new Response('data: [DONE]\n');
    return Response.json({ choices: [{ message: { content: 'ok' } }] });
  });
  assert.equal((await testConnection(p)).ok, true);
  await chatCompletion(p, null, { messages: [] });
  await chatCompletionStream(p, null, { messages: [] }, () => {});
  await embedTexts(p, ['test']);
  assert.deepEqual(paths, ['chat/completions', 'embeddings', 'chat/completions', 'chat/completions', 'embeddings']);
});

test('test results validate the specific capabilities and never display upstream data', async t => {
  const p = { ...fixture(t), name: 'Custom', api_key: 'fixture', base_url: 'https://models.example.invalid/v1' };
  const replies = [
    new Response('fixture', { status: 401 }), Response.json({}), Response.json({ choices: [{ message: { content: 'fixture' } }] }),
    Response.json({ data: [{ embedding: [] }] }), Response.json({ data: [{ embedding: [1] }] }),
    Response.json({ data: [{ id: 'custom' }] }),
  ];
  t.mock.method(globalThis, 'fetch', async () => replies.shift()!);
  const auth = await testConnection(p);
  assert.equal(auth.ok, false);
  assert.match(auth.detail, /401/);
  assert.doesNotMatch(auth.detail, /fixture/);
  assert.equal((await testConnection(p)).ok, false);
  const embedding = await testConnection(p);
  assert.equal(embedding.ok, false);
  assert.match(embedding.detail, /Embedding test failed/);
  assert.doesNotMatch(embedding.detail, /fixture/);
  assert.equal((await testConnection({ ...p, chat_model: null })).ok, true);
  assert.equal((await testConnection({ ...p, chat_model: null, embed_model: null })).ok, true);
});
