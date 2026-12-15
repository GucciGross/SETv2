import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import test from 'node:test';
import { createGateway } from '../src/app.js';
import { configure, Denied, plan, receipt } from '../src/policy.js';
import type { Meter } from '../src/meter.js';

const env = {
  GATEWAY_ENABLED: '1', DATABASE_URL: 'postgres://example.invalid/test',
  GATEWAY_UPSTREAM_URL: 'https://model.invalid/v1/', GATEWAY_UPSTREAM_KEY: randomBytes(20).toString('hex'),
  GATEWAY_PRICES: '{"text":[0.6,2.2],"vectors":[0.01,0]}',
};
const config = configure(env)!;
const spaceId = randomUUID();
const key = 'sk-set-' + randomBytes(24).toString('hex');
const headers = { authorization: 'Bearer ' + key, 'x-set-space-id': spaceId };
const chat = { model: 'text', messages: [{ role: 'user', content: 'Привет' }] };
const route = '/v1/chat/completions';

test('disabled by default, including legacy credentials, without a database or upstream', async t => {
  assert.equal(configure({}), null);
  assert.equal(configure({ ...env, GATEWAY_ENABLED: '0' }), null);
  assert.equal(configure({ LLM_BASE_URL: env.GATEWAY_UPSTREAM_URL, LLM_API_KEY: env.GATEWAY_UPSTREAM_KEY }), null);
  const app = createGateway(null, undefined, async () => assert.fail());
  t.after(() => app.close());
  assert.equal((await app.inject('/health')).json().enabled, false);
  for (const url of [route, '/v1/embeddings', '/v1/models']) {
    const r = await app.inject({ url, method: url.endsWith('models') ? 'GET' : 'POST', headers });
    assert.equal(r.statusCode, 503);
  }
});

test('enabled configuration requires explicit prices and HTTPS upstream without secrets in errors', () => {
  for (const change of [
    { DATABASE_URL: '' }, { GATEWAY_UPSTREAM_KEY: '', LLM_API_KEY: 'fallback' },
    { GATEWAY_UPSTREAM_URL: 'http://model.invalid' }, { GATEWAY_UPSTREAM_URL: 'https://user:pass@model.invalid' },
    { GATEWAY_RATE_LIMIT_PER_MIN: 'bad' },
    ...['', '[]', '{}', 'broken', '{"text":[-1,1]}', '{"text":[0,0]}', '{"text":[1]}',
      '{"text":[1,0.0000001]}', '{"text":["1",1]}'].map(GATEWAY_PRICES => ({ GATEWAY_PRICES })),
  ]) assert.throws(() => configure({ ...env, ...change }), /^Error: Invalid managed gateway configuration/);
});

test('no pricing by substring, extra billable outputs, caller-supplied workspace, media or hosted tools', () => {
  for (const change of [
    { model: 'Text' }, { model: 'prefix-text' }, { model: 'vectors' }, { n: 2 }, { spaceId },
    { space_id: spaceId }, { max_tokens: -1 }, { max_tokens: 8193 }, { max_tokens: 3, max_completion_tokens: 5 },
    { stream: 'true' }, { tools: [{ type: 'web_search' }] }, { messages: [{ role: 'user', content: [] }] },
  ]) assert.throws(() => plan(config, 'chat', { ...chat, ...change }), Denied);
  assert.throws(() => plan(config, 'embeddings', { model: 'vectors', input: [1, 2] }), Denied);
});

test('microdollar rounding, prompt pricing for embeddings and bounded receipts', () => {
  const call = plan(config, 'chat', { ...chat, max_tokens: 4 });
  assert.equal(call.limit.completion, 4);
  assert.equal(receipt(call, { prompt_tokens: 1, completion_tokens: 0 }).micros, 1);
  assert.equal(receipt(call, { prompt_tokens: 2, completion_tokens: 4 }).micros, 10);
  const embed = plan(config, 'embeddings', { model: 'vectors', input: 'x'.repeat(200) });
  assert.deepEqual(receipt(embed, { total_tokens: 101 }), { prompt: 101, completion: 0, micros: 2 });
  for (const usage of [null, {}, { prompt_tokens: 1 }, { prompt_tokens: 0, completion_tokens: 0 },
    { prompt_tokens: 1.5, completion_tokens: 1 }, { prompt_tokens: 1, completion_tokens: 5 },
    { prompt_tokens: 1, completion_tokens: 1, total_tokens: 3 }]) assert.throws(() => receipt(call, usage), Denied);
});

function mockMeter(events: string[]): Meter {
  return {
    async identify(space, bearer) {
      if (space !== spaceId || bearer !== key) throw new Denied(401, 'invalid_gateway_credentials');
      return { spaceId, keyId: randomUUID() };
    },
    async reserve() { events.push('reserve'); return { eventId: randomUUID(), spaceId }; },
    async settle(hold, usage) {
      assert.equal(hold.spaceId, spaceId);
      events.push(usage ? 'usage ' + usage.micros : 'release');
    },
  };
}

test('auth and local price allowlist precede requests and per-space rate limit', async t => {
  const log: string[] = [];
  const app = createGateway({ ...config, rate: 1 }, mockMeter(log), async () => assert.fail());
  t.after(() => app.close());
  for (const input of [{}, { authorization: headers.authorization }, { ...headers, 'x-set-space-id': randomUUID() }]) {
    assert.equal((await app.inject({ url: '/v1/models', headers: input })).statusCode, 401);
  }
  const models = await app.inject({ url: '/v1/models', headers });
  assert.deepEqual(models.json().data.map((v: any) => v.id), ['text', 'vectors']);
  assert.equal((await app.inject({ method: 'POST', url: route, headers, payload: chat })).statusCode, 429);
  assert.deepEqual(log, []);
});

test('streaming commits hold before upstream, meters split SSE usage without a final newline', async t => {
  const log: string[] = [];
  const app = createGateway(config, mockMeter(log), async (url, opts) => {
    log.push('provider');
    assert.equal(url, 'https://model.invalid/v1/chat/completions');
    assert.equal(opts?.redirect, 'error');
    assert.equal(new Headers(opts?.headers).get('x-set-space-id'), null);
    assert.equal(new Headers(opts?.headers).get('authorization') === 'Bearer ' + env.GATEWAY_UPSTREAM_KEY, true);
    const payload = JSON.parse(String(opts?.body));
    assert.equal(payload.max_tokens, 2048);
    assert.equal(payload.stream_options.include_usage, true);
    return new Response(new ReadableStream({ start(c) {
      for (const line of ['data: {"choices":[]}\n\n', 'data: {"usa', 'ge":{"prompt_tokens":2,"completion_tokens":4}}'])
        c.enqueue(Buffer.from(line));
      c.close();
    } }), { headers: { 'content-type': 'text/event-stream' } });
  });
  t.after(() => app.close());
  const result = await app.inject({ method: 'POST', url: route, headers, payload: { ...chat, stream: true } });
  assert.equal(result.statusCode, 200);
  assert.match(result.body, /"choices"/);
  assert.deepEqual(log, ['reserve', 'provider', 'usage 10']);
});

test('provider rejection releases credit, ambiguous outcomes keep the reservation and redact diagnostics', async t => {
  for (const status of [400, 500, 200]) {
    const log: string[] = [];
    const app = createGateway(config, mockMeter(log), async () =>
      Response.json({ detail: env.GATEWAY_UPSTREAM_KEY }, { status }));
    t.after(() => app.close());
    const result = await app.inject({ method: 'POST', url: route, headers, payload: chat });
    assert.equal(result.statusCode, 502);
    assert.equal(result.body.includes(env.GATEWAY_UPSTREAM_KEY), false);
    assert.deepEqual(log, status === 400 ? ['reserve', 'release'] : ['reserve']);
  }
});
