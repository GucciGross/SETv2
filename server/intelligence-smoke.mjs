// Run only against a fresh, isolated disposable database after migrations and npm run build.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import { one, q, pool } from './dist/db.js';
import { signToken } from './dist/lib/tokens.js';
import { intelligenceRoutes } from './dist/intelligence/routes.js';
import { refresh } from './dist/intelligence/models.js';
import { mcpActor } from './dist/mcp/actor.js';
import { TOOLS } from './dist/mcp/tools.js';
import { getTool } from './dist/agents/tools.js';
if (
  process.env.SET_DISPOSABLE_TEST !== '1' ||
  process.env.DATABASE_URL !== 'postgres://postgres@127.0.0.1:5432/inteltest'
)
  throw Error('Requires isolated inteltest fixture');
const { retrieve } = await import('./dist/rag/provider.js');
const { maintenance } = await import('./dist/intelligence/maintenance.js');
const app = Fastify();
const { mcpRoutes } = await import('./dist/mcp/routes.js');
const { issueTokenPair } = await import('./dist/mcp/oauth.js');
await app.register(
  async (api) => {
    intelligenceRoutes(api);
    await api.register((await import('./dist/api/routes.js')).contentRoutes, { prefix: '/v1' });
    await mcpRoutes(api);
  },
  { prefix: '/api' },
);
const userId = randomUUID(),
  spaceId = randomUUID(),
  other = randomUUID(),
  viewer = randomUUID();
const token = (id) => signToken({ id, email: 'fixture@example.invalid', name: 'Fixture' });
const url = '/api/spaces/' + spaceId + '/intelligence';
const call = async (payload, suffix = '', id = userId, status = 200) => {
  const res = await app.inject({
    url: url + suffix,
    method: 'POST',
    headers: { authorization: 'Bearer ' + token(id) },
    payload,
  });
  if (res.statusCode !== status) throw Error(res.statusCode + ' ' + res.body.slice(0, 350));
  return res.json();
};
try {
  for (const id of [userId, viewer])
    await q("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,'Fixture','unused')", [
      id,
      id + '@example.invalid',
    ]);
  for (const id of [spaceId, other])
    await q("INSERT INTO spaces(id,name,owner_id) VALUES($1,'Testing',$2)", [id, userId]);
  await q("INSERT INTO memberships(space_id,user_id,role) VALUES($1,$2,'owner'),($1,$3,'viewer')", [
    spaceId,
    userId,
    viewer,
  ]);
  const create = async (title, body, space = spaceId) =>
    (
      await one('INSERT INTO pages(space_id,title,markdown) VALUES($1,$2,$3) RETURNING id', [
        space,
        title,
        body,
      ])
    ).id;
  const a = await create('Training deadline', 'Safety training is required within 30 days.');
  await create('Previous policy', 'Safety training is required within 14 days.');
  const outside = await create('Private safety training', 'Safety training is required within 60 days.', other);
  const query = { query: 'safety training' };
  const result = await call(query);
  assert.equal(result.hits.length, 2);
  assert.equal(result.evidence.confidence, 'conflicting');
  const { kind, id, revision } = result.hits.find((h) => h.id === a);
  const citation = { id, revision, releaseId: null };
  assert.deepEqual((await call(citation, '/source', viewer)).source, {
    ...citation, markdown: 'Safety training is required within 30 days.',
  });
  const foreign = await one('SELECT id,revision FROM guidance_pages WHERE space_id=$1 AND id=$2', [other, outside]);
  for (const wrong of [{ ...foreign, releaseId: null }, { ...citation, releaseId: randomUUID() }]) {
    const unavailable = await call(wrong, '/source', viewer, 409);
    assert.equal(unavailable.source, undefined);
  }
  const decision = { kind, id, revision, decision: 'verified' };
  await call(decision, '/review', viewer, 403);
  await call(decision, '/review');
  assert.ok((await call(query)).hits.find((h) => h.id === a).verified);
  await q("UPDATE pages SET markdown='Safety training is required within 45 days.' WHERE id=$1", [a]);
  await call(decision, '/review', userId, 409);
  await call(citation, '/source', viewer, 409);
  assert.equal((await call(query)).hits.find((h) => h.id === a).verified, false);
  const collection = (
    await one("INSERT INTO knowledge_collections(space_id,name) VALUES($1,'restricted') RETURNING id", [
      spaceId,
    ])
  ).id;
  await q(
    "INSERT INTO collection_notes(id,collection_id,title,markdown,author) VALUES(gen_random_uuid(),$1,'Restricted','saffronsecret',$2)",
    [collection, userId],
  );
  const secret = { query: 'saffronsecret' };
  assert.equal((await call(secret)).hits.length, 1);
  assert.equal((await call(secret, '', viewer)).hits.length, 0);
  const ctx = { userId, spaceId, role: 'owner', provider: null };
  const tool = TOOLS.find((t) => t.name === 'search_intelligence');
  const agent = async (name) =>
    (
      await one('INSERT INTO workspace_agents(user_id,space_id,client_id) VALUES($1,$2,$3) RETURNING id', [
        userId,
        spaceId,
        name,
      ])
    ).id;
  const hermes = await agent('Hermes'),
    codex = await agent('Codex');
  const invoke = (id, args) =>
    mcpActor.run({ userId, spaceId, id, name: 'fixture', tool: tool.name }, () => tool.run(args, ctx));
  const role = (
    await one(
      "INSERT INTO collection_roles(collection_id,name,can_create,can_edit) VALUES($1,'Read',false,false) RETURNING id",
      [collection],
    )
  ).id;
  await q("INSERT INTO collection_grants VALUES($1,$2,$3,'agent')", [collection, role, hermes]);
  assert.equal((await invoke(hermes, secret)).hits.length, 1);
  assert.equal((await invoke(codex, secret)).hits.length, 0);
  assert.equal((await invoke(codex, query)).hits.length, 2);
  assert.equal((await getTool(tool.name).run(query, ctx)).result.hits.length, 2);
  for (const client of ['Hermes', 'Codex']) {
    const { access_token, installation_id } = await issueTokenPair(userId, spaceId, client, 'mcp:read');
    const rpc = async (method, params = {}) => {
      const res = await app.inject({
        url: '/api/mcp',
        method: 'POST',
        headers: { authorization: 'Bearer ' + access_token },
        payload: { jsonrpc: '2.0', id: 1, method, params },
      });
      assert.equal(res.statusCode, 200);
      const json = res.json();
      if (json.error || json.result.isError)
        throw Error(
          'MCP ' + method + ' failed ' + JSON.stringify(json.error || json.result.content).slice(0, 150),
        );
      return json.result;
    };
    assert.ok((await rpc('tools/list')).tools.some((t) => t.name === 'search_intelligence'));
    const find = async (name, args) =>
      JSON.parse((await rpc('tools/call', { name, arguments: args })).content[0].text);
    // A new sign-in cannot inherit collection access from a namesake.
    assert.notEqual(installation_id, client === 'Hermes' ? hermes : codex);
    assert.equal((await find('search_intelligence', secret)).hits.length, 0);
    if (client === 'Hermes') {
      await q("INSERT INTO collection_grants VALUES($1,$2,$3,'agent')", [collection, role, installation_id]);
      assert.equal((await find('search_intelligence', secret)).hits.length, 1);
    }
    assert.equal((await find('search_intelligence', query)).hits.length, 2);
    assert.equal((await find('intelligence_status', {})).status, 'disabled');
    assert.equal((await find('ask_intelligence', query)).mode, 'conflicting');
    assert.ok((await find('review_knowledge', {})).findings);
  }
  console.log('Authenticated JSON-RPC discovery and tool calls passed for both simulated clients');
  const postV1 = async (route, access, payload) => {
    return app.inject({
      url: '/api/v1/spaces/' + spaceId + route,
      method: payload ? 'POST' : 'GET',
      headers: { authorization: 'Bearer ' + access },
      payload,
    });
  };
  const issueGrant = async (scopes) => (await postV1('/grants', token(userId), { scopes })).json().token;
  const read = await issueGrant(['intelligence:read']);
  const ask = await issueGrant(['intelligence:ask']);
  assert.equal((await postV1('/intelligence', read)).statusCode, 200);
  assert.equal((await postV1('/intelligence/ask', read, query)).statusCode, 403);
  const reply = (await postV1('/intelligence/ask', ask, query)).json();
  assert.equal(reply.mode, 'conflicting');
  assert.equal(reply.sources.length, 2);
  assert.ok(reply.confidencePercentage <= 25);
  assert.equal((await postV1('/intelligence/ask', ask, secret)).json().sources.length, 0);
  console.log('Versioned status, conflict answers and separate read/ask grants passed');
  const double = await create('Second policy', 'Safety training is required within 14 days.');
  assert.ok((await maintenance(spaceId)).some((r) => r.reason === 'duplicate content'));
  const notebook = (
    await one("INSERT INTO notebooks(space_id,title) VALUES($1,'Operations') RETURNING id", [spaceId])
  ).id;
  const source = (
    await one(
      "INSERT INTO sources(notebook_id,kind,name,status) VALUES($1,'txt','Quartz manual','ready') RETURNING id",
      [notebook],
    )
  ).id;
  await q("INSERT INTO chunks(source_id,notebook_id,idx,content) VALUES($1,$2,0,'Quartz manuals')", [
    source,
    notebook,
  ]);
  assert.equal((await retrieve(notebook, 'quartz'))[0].sourceId, source);
  const { config } = await import('./dist/config.js');
  const defaults = {
    ragflowUrl: config.ragflowUrl,
    ragflowApiKey: config.ragflowApiKey,
    fetch: global.fetch,
  };
  try {
    config.ragflowUrl = 'https://fixture.invalid';
    config.ragflowApiKey = 'synthetic';
    let calls = 0;
    global.fetch = async (url, opts) => {
      calls++;
      assert.deepEqual(JSON.parse(opts.body).dataset_ids, ['fixture']);
      return Response.json({ data: { chunks: [{ document_id: 'external', content: 'Synthetic result' }] } });
    };
    assert.equal((await retrieve(notebook, 'quartz'))[0].sourceId, source);
    assert.equal(calls, 0);
    await q("UPDATE notebooks SET ragflow_dataset_id='fixture' WHERE id=$1", [notebook]);
    assert.equal((await retrieve(notebook, 'quartz'))[0].sourceId, 'external');
    assert.equal(calls, 1);
    global.fetch = async () => {
      throw Error('offline');
    };
    assert.equal((await retrieve(notebook, 'quartz'))[0].sourceId, source);
    console.log('Optional RAGFlow binding and offline fallback passed');
  } finally {
    config.ragflowUrl = defaults.ragflowUrl;
    config.ragflowApiKey = defaults.ragflowApiKey;
    global.fetch = defaults.fetch;
  }
  const db = (
    await one("INSERT INTO databases(space_id,name) VALUES($1,'Resources') RETURNING id", [spaceId])
  ).id;
  await q('INSERT INTO db_rows(database_id,cells) VALUES($1,$2)', [db, JSON.stringify({ item: 'Quartz' })]);
  await q("INSERT INTO learning_paths(space_id,title) VALUES($1,'Quartz handbook')", [spaceId]);
  const file = (
    await one("INSERT INTO files(space_id,name,path) VALUES($1,'Fixture audio',$2) RETURNING id", [
      spaceId,
      randomUUID(),
    ])
  ).id;
  await q("INSERT INTO media_index(file_id,space_id,sha256,segments) VALUES($1,$2,'fixture',$3)", [
    file,
    spaceId,
    JSON.stringify([{ kind: 'transcript', seconds: 5, text: 'Quartz material' }]),
  ]);
  const unified = await invoke(codex, { query: 'Quartz' });
  assert.deepEqual(unified.hits.map((h) => h.kind).sort(), ['media', 'row', 'source', 'training']);
  assert.ok(unified.hits.find((h) => h.kind === 'media').locator.includes('5s'));
  console.log('Cross-source, timestamp, maintenance and built-in notebook checks passed');
  console.log('Live ranking, conflicts, reviews, membership and MCP grant checks passed');
  await q(
    "INSERT INTO providers(space_id,name,base_url,embed_model,is_default,chat_model) VALUES($1,'Fake','http://fixture.invalid/v1','fixture',true,'fixture-chat')",
    [spaceId],
  );
  await call({ enabled: true, reranker: 'fixture' }, '/settings', viewer, 403);
  await call({ enabled: true, reranker: 'fixture' }, '/settings');
  const original = global.fetch;
  global.fetch = async (path, init) => {
    const data = JSON.parse(init.body);
    assert.ok(!init.body.includes('saffronsecret'));
    if (path.endsWith('/embeddings'))
      return Response.json({
        data: data.input
          .map((text, index) => ({
            index,
            embedding: text.includes('45') || text === 'induction' ? [1, 0] : [0, 1],
          }))
          .reverse(),
      });
    assert.ok(path.endsWith('/rerank'));
    return Response.json({ results: data.documents.map((_, index) => ({ index, relevance_score: 0.8 })) });
  };
  await refresh(spaceId);
  await refresh(spaceId);
  const found = await call({ query: 'induction' });
  assert.equal(found.hits[0].id, a);
  assert.ok(found.reranked);
  await q("UPDATE pages SET markdown='Unrelated' WHERE id=$1", [a]);
  assert.equal((await call({ query: 'induction' })).hits.length, 0);
  global.fetch = async () => {
    throw Error('provider offline');
  };
  assert.equal((await call(query)).degraded, true);
  global.fetch = original;
  const addModel = async (name) =>
    (
      await one('INSERT INTO providers(space_id,name,base_url) VALUES($1,$2,$3) RETURNING id', [
        spaceId,
        name,
        'https://' + name + '.invalid/v1',
      ])
    ).id;
  const configModels = {
    localOnly: false,
    pricePerMillion: 0.3,
    embedding: { provider: await addModel('vectors'), model: 'independent-embed' },
    reranking: { provider: await addModel('ranks'), model: 'independent-rank' },
    chat: { provider: await addModel('answers'), model: 'independent-chat' },
  };
  const selected = [];
  global.fetch = async (url, init) => {
    const data = JSON.parse(init.body);
    selected.push([url, data.model]);
    assert.ok(!init.body.includes('saffronsecret'));
    if (url === 'https://vectors.invalid/v1/embeddings')
      return Response.json({ data: data.input.map((_, index) => ({ index, embedding: [0, 1] })) });
    if (url === 'https://ranks.invalid/v1/rerank')
      return Response.json({ results: data.documents.map((_, index) => ({ index, relevance_score: 0.5 })) });
    if (url === 'https://answers.invalid/v1/chat/completions')
      return Response.json({ choices: [{ message: { content: 'Quartz [1]' } }] });
    throw Error('Unexpected provider');
  };
  await call(configModels, '/configure', viewer, 403);
  await call({ ...configModels, localOnly: true }, '/configure', userId, 400);
  await call(configModels, '/test');
  assert.equal((await call(configModels, '/configure')).dimensions, 2);
  const resultApi = await call({ query: 'quartz' }, '/ask');
  assert.equal(resultApi.mode, 'generated');
  assert.equal(resultApi.indexingPercentage, 0);
  assert.equal(resultApi.sources[0].marker, 1);
  assert.ok(resultApi.confidencePercentage >= 0 && resultApi.confidencePercentage <= 100);
  await refresh(spaceId);
  assert.equal((await call({ query: 'quartz' }, '/ask')).indexingPercentage, 100);
  assert.ok(
    selected.every(([url, model]) =>
      url.startsWith('https://vectors.')
        ? model === 'independent-embed'
        : url.startsWith('https://ranks.')
          ? model === 'independent-rank'
          : model === 'independent-chat',
    ),
  );
  global.fetch = original;
  console.log('Separate provider routes, local-only enforcement and answer contract passed');
  await call({ enabled: false }, '/settings');
  assert.equal(
    (await one('SELECT count(*)::int n FROM intelligence_vectors WHERE space_id=$1', [spaceId])).n,
    0,
  );
  console.log('Embedding batches, reranking, stale vector exclusion and offline fallback passed');
  const archived = await create('Previous desk checklist', 'Legacy procedure');
  const version = await one('SELECT id, revision FROM guidance_pages WHERE space_id=$1 AND id=$2', [spaceId, archived]);
  await call({ ...version, kind: 'page', decision: 'superseded' }, '/review');
  await call({ ...version, releaseId: null }, '/source', viewer, 409);
  console.log('Cited text requires the current workspace, revision and release. Superseded pages denied.');
} finally {
  await app.close();
  await pool.end();
}
