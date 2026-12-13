import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { gameModels, gameOllama, type GameModel } from '../src/llm/gameOllama.js';

const [gemma, inkling, qwen] = gameModels.map(m => m.id);
const client = gameOllama('compose');
const signal = new AbortController().signal;
const schema = { type: 'object', properties: { title: { type: 'string' } }, required: ['title'] };
const tags = () => Response.json({ models: [{ name: gemma, model: gemma }] });
const reply = (content: string, extra = {}) => Response.json({
  model: gemma + ':local', done: true, done_reason: 'stop',
  message: { role: 'assistant', thinking: 'Private reasoning', content }, ...extra,
});

function mock(t: TestContext, ...responses: (Response | Error)[]) {
  const calls: { url: string; init: RequestInit; body: any }[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    calls.push({ url, init, body: init.body && JSON.parse(String(init.body)) });
    const next = responses.shift();
    if (!(next instanceof Response)) throw next ?? new Error('Unexpected request');
    return next;
  });
  return calls;
}

test('only fixed local hosts and supported model IDs may be used', async t => {
  const calls = mock(t, tags(), tags(), tags());
  for (const host of ['compose', 'host', 'loopback'] as const) await gameOllama(host).installed(signal);
  for (const invalid of ['https://example.test', 'constructor', '__proto__']) {
    assert.throws(() => gameOllama(invalid as 'host'));
  }
  const alias = 'gemma4:latest' as GameModel;
  await assert.rejects(client.pull(alias, signal, () => {}), /supported/);
  await assert.rejects(client.ask(alias, signal, '', '', schema), /supported/);
  assert.deepEqual(calls.map(c => c.url), [
    'http://ollama:11434/api/tags', 'http://host.docker.internal:11434/api/tags', 'http://127.0.0.1:11434/api/tags',
  ]);
  assert.ok(calls.every(c => c.init.method === 'GET' && c.init.redirect === 'error' && !c.init.body));
});

test('inventory excludes aliases, duplicates and remote targets even when the name is allowed', async t => {
  mock(t, Response.json({ models: [
    { name: gemma + '-cloud' }, { name: 'gemma4:latest' }, { name: 'alias', model: gemma },
    { name: gemma, model: 'gemma4:cloud' }, { name: gemma, remote_host: 'https://example.test' },
    { name: gemma, remote_model: gemma }, { name: gemma, details: { format: 'cloud' } },
    { name: qwen }, { model: inkling }, { name: qwen, model: qwen }, null,
  ] }));
  assert.deepEqual(await client.installed(signal), [inkling, qwen]);
});

test('every chat rechecks local availability, pins local execution and returns only the final answer', async t => {
  const content = '{"title":"Book returns"}';
  const calls = mock(t, tags(), reply(content, { model: gemma }), Response.json({ models: [{ name: gemma, remote_model: gemma }] }));
  assert.equal(await client.ask(gemma, signal, 'Use JSON', 'Desk procedure', schema), content);
  await assert.rejects(client.ask(gemma, signal, 'Use JSON', 'Private second procedure', schema), /locally/);
  assert.deepEqual(calls.map(c => c.url.split('/').pop()), ['tags', 'chat', 'tags']);
  assert.ok(calls.every(c => c.init.redirect === 'error' && c.init.signal === signal));
  assert.equal(calls[1].init.method, 'POST');
  assert.deepEqual(calls[1].body, {
    model: gemma + ':local', format: schema, stream: false, think: false,
    messages: [{ role: 'system', content: 'Use JSON' }, { role: 'user', content: 'Desk procedure' }],
    options: { seed: 1, temperature: 0, num_ctx: 8192, num_predict: 1500 },
  });
});

test('readiness requires a small completed structured inference and rejects malformed or remote answers', async t => {
  const ok = '{"ok":true}';
  const bad = [reply('private answer'), reply('{"ok":false}'), reply(ok, { done: false }),
    reply(ok, { done_reason: 'length' }), reply(ok, { model: inkling }), reply(ok, { remote_host: 'private' })];
  const calls = mock(t, tags(), reply(ok), ...bad.flatMap(answer => [tags(), answer]));
  await client.test(gemma, signal);
  assert.equal(calls[1].url, 'http://ollama:11434/api/chat');
  const { format, options, think } = calls[1].body;
  assert.deepEqual(format.required, ['ok']);
  assert.equal(options.temperature, 0);
  assert.equal(think, false);
  assert.ok(options.num_predict <= 64);
  for (const _ of bad) await assert.rejects(client.test(gemma, signal), /^(Error: (Ollama|The local model))/);
  assert.equal(calls.length, 2 + 2 * bad.length, 'No fallback retry to a different host or model');
});

test('streaming reports layer progress across chunk boundaries and reserves 100 for final success', async t => {
  const bytes = new TextEncoder().encode([
    '{"status":"préparation"}', '{"status":"pulling","completed":1,"total":3}',
    '{"status":"pulling","completed":1,"total":3}', '{"status":"pulling","completed":3,"total":3}',
    '{"status":"verifying"}', '', '{"status":"success"}',
  ].join('\r\n'));
  const stream = new ReadableStream({
    start(controller) {
      for (let i = 0; i < bytes.length; i += 7) controller.enqueue(bytes.slice(i, i + 7));
      controller.close();
    },
  });
  const calls = mock(t, new Response(stream));
  const progress: (number | null)[] = [];
  await client.pull(qwen, signal, value => progress.push(value));
  assert.deepEqual(progress, [null, 33, 99, null, 100]);
  assert.equal(calls[0].url, 'http://ollama:11434/api/pull');
  assert.equal(calls[0].init.redirect, 'error');
  assert.deepEqual(calls[0].body, { model: qwen, stream: true });
});

test('partial downloads, oversized lines and error events never count as success', async t => {
  const bad = ['{"status":"pulling","total":1,"completed":1}', 'private invalid JSON',
    '{"status":"pulling"}\n{"error":"private"}', '{"status":"success"}\n{"error":"private"}',
    JSON.stringify({ status: 'x'.repeat(8193) }) + '\n{"status":"success"}'];
  const calls = mock(t, ...bad.map(text => new Response(text)), new Response('{"status":"success"}'));
  const progress: (number | null)[] = [];
  const pull = () => client.pull(inkling, signal, value => progress.push(value));
  for (const _ of bad) await assert.rejects(pull(), /download did not finish/);
  assert.ok(!progress.includes(100));
  await pull();
  assert.equal(progress.at(-1), 100);
  assert.equal(calls.length, bad.length + 1);
});

test('transport errors are safe for display and response bounds apply without Content-Length', async t => {
  const bad = [new Error('private details'), new Response('private details', { status: 502 }),
    new Response('{"models":[]}', { status: 307, headers: { location: 'https://example.test' } }),
    new Response('{"models":[]}', { headers: { 'content-length': '999999999' } }),
    Response.json({ models: [], extra: 'é'.repeat(600000) })];
  mock(t, ...bad, tags(), reply('x'.repeat(131072)));
  for (const _ of bad) await assert.rejects(client.installed(signal), /Could not list local models/);
  await assert.rejects(client.ask(gemma, signal, '', 'private source', schema), /could not finish/);
});

test('aborts cancel a pending download and prevent another request or disclosure of the reason', async t => {
  const controller = new AbortController();
  let cancelled = false;
  const calls = mock(t, new Response(new ReadableStream({
    start(stream) { stream.enqueue(new TextEncoder().encode('{"status":"pulling"}\n')); },
    cancel() { cancelled = true; },
  })));
  const stopped = { name: 'AbortError', message: 'The Ollama request stopped.' };
  await assert.rejects(client.pull(gemma, controller.signal, () => controller.abort(new Error('private'))), stopped);
  assert.equal(cancelled, true);
  await assert.rejects(client.installed(controller.signal), stopped);
  assert.equal(calls.length, 1);
});
