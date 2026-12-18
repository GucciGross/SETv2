const ts = require('typescript');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const test = require('node:test');

const api = {};
const source = fs.readFileSync(require.resolve('../intelligence.ts'), 'utf8');
Function('exports', ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText)(api);

test('Ask trims questions and preserves the server’s answer and citations', async () => {
  const answer = { answer: 'Charge it.', confidencePercentage: 82, sources: [{ marker: 1 }] };
  const result = await api.lookup(async (path, body) => {
    assert.equal(path, '/intelligence/ask');
    assert.deepEqual(body, { query: 'Check the radio?', limit: 12 });
    return answer;
  }, 'Ask', ' Check the radio? ');
  assert.deepEqual(result, answer);
});

test('Search keeps the evidence and reviews only the exact source revision', async () => {
  const result = await api.lookup(async (path) => {
    assert.equal(path, '/intelligence');
    return {
      hits: [{ id: 'a', kind: 'page', revision: 'r1', updated_at: '2026-01-01', excerpt: 'Radio' }],
      evidence: { confidencePercentage: 73 }, ms: 24,
    };
  }, 'Search', 'radio');
  assert.equal(result.confidencePercentage, 73);
  assert.equal(result.latencyMs, 24);
  assert.equal(result.sources[0].updatedAt, '2026-01-01');
  assert.deepEqual(api.reviewBody(result.sources[0], 'useful'), {
    id: 'a', kind: 'page', revision: 'r1', decision: 'useful',
  });
  assert.match(api.issue({ status: 409 }), /Search again/);
  assert.match(api.issue({ status: 403 }), /Full Intelligence/);
});

test('invalid queries stay on device', async () => {
  for (const q of [' ', 'a', 'x'.repeat(501)]) {
    await assert.rejects(api.lookup(assert.fail, 'Ask', q), /2 to 500/);
  }
});

test('local-only setup respects the host recommendation and blocks external providers', () => {
  const catalog = { local: { recommendation: 'both', models: { embedding: 'e', reranking: 'r' } }, providers: [] };
  const config = api.defaults(catalog);
  assert.equal(config.reranking.model, 'r');
  assert.equal(config.pricePerMillion, 0);
  assert.throws(() => api.choose(catalog, config, 'chat', 'external'), /local-only/);
  catalog.local.recommendation = 'embedding';
  assert.equal(api.defaults(catalog).reranking, null);
});

test('changing the embedding provider resets the estimate and keeps chat and reranking independent', () => {
  const catalog = { providers: [{ id: 'p', embed_model: 'e', chat_model: 'c' }] };
  const config = { ...api.defaults(catalog), pricePerMillion: 2, reranking: { provider: 'r', model: 'rank' } };
  const chat = api.choose(catalog, config, 'chat', 'p');
  assert.equal(chat.pricePerMillion, 2);
  const updated = api.choose(catalog, chat, 'embedding', 'other');
  assert.equal(updated.pricePerMillion, null);
  assert.equal(updated.chat.model, 'c');
  assert.deepEqual(updated.reranking, config.reranking);
  assert.equal(api.choose(catalog, updated, 'chat', '').chat, null);
});
