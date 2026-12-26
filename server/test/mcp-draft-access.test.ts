import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import { config } from '../src/config.js';
import { pool } from '../src/db.js';
import { isDraftTool } from '../src/drafts/tools.js';
import { issueTokenPair } from '../src/mcp/oauth.js';
import { mcpRoutes } from '../src/mcp/routes.js';
import { TOOLS } from '../src/mcp/tools.js';

test('draft tools require explicit consent, a current author role and the matching scope on each batch call', async t => {
  const user = randomUUID(), space = randomUUID();
  let role = 'editor';
  const logs: string[] = [];
  t.mock.method(pool, 'query', async (sql: string, args: unknown[]) => {
    if (sql.includes('INSERT INTO mcp_tokens')) return { rows: [{ agent_id: crypto.randomUUID() }] };
    if (sql.startsWith('WITH targets(kind,id)')) return { rows: [] };
    if (sql.includes('FROM memberships')) return { rows: [{ role }] };
    if (sql.includes('SELECT t.status, a.policy')) return { rows: [{ status: 'active', policy: 'granted' }] };
    if (sql.includes('INSERT INTO mcp_calls')) logs.push(JSON.stringify(args));
    return { rows: [] };
  });
  const app = Fastify();
  const enabled = config.mcpEnabled;
  config.mcpEnabled = true;
  t.after(async () => { config.mcpEnabled = enabled; await app.close(); });
  await mcpRoutes(app);
  const drafts = TOOLS.filter(tool => isDraftTool(tool.name));
  const reads = drafts.filter(tool => tool.scope === 'mcp:read').map(tool => tool.name);
  const all = drafts.map(tool => tool.name);
  assert.ok(reads.length > 0 && reads.length < all.length);
  const catalog = (await app.inject('/mcp/docs.json')).json();
  assert.ok(catalog.auth.scopes.includes('mcp:drafts'));
  assert.deepEqual(catalog.tools.find((t: { name: string }) => t.name === 'h5p_create_from_source').requiredScopes,
    ['mcp:read', 'mcp:write']);
  const replies = ['accept_handoff', 'complete_handoff', 'decline_handoff'];
  assert.deepEqual(catalog.tools.filter((tool: { scopeOptions?: unknown }) => tool.scopeOptions)
    .map((tool: { name: string }) => tool.name).sort(), replies);
  const called: string[] = [];
  for (const tool of drafts) {
    const metadata = catalog.tools.find((candidate: { name: string }) => candidate.name === tool.name);
    assert.deepEqual(metadata.requiredScopes, tool.scope === 'mcp:read'
      ? ['mcp:read', 'mcp:drafts'] : ['mcp:read', 'mcp:write', 'mcp:drafts']);
    t.mock.method(tool, 'run', async () => { called.push(tool.name); return {}; });
  }
  async function check(scope: string, expected: string[]) {
    called.length = 0;
    const token = await issueTokenPair(user, space, 'fixture', scope);
    const response = await app.inject({
      method: 'POST', url: '/mcp', headers: { authorization: 'Bearer ' + token.access_token },
      payload: [{ id: 0, jsonrpc: '2.0', method: 'tools/list' },
        ...all.map((name, id) => ({ id: id + 1, jsonrpc: '2.0', method: 'tools/call',
          params: { name, arguments: { text: 'private source fixture' } } }))],
    });
    assert.equal(response.statusCode, 200);
    const [list, ...results] = response.json();
    const names = list.result.tools.map((tool: { name: string }) => tool.name);
    assert.deepEqual(names.filter(isDraftTool), expected);
    const shared = TOOLS.filter(tool => {
      if (isDraftTool(tool.name)) return false;
      if (tool.name === 'h5p_create_from_source' && !scope.split(' ').includes('mcp:read')) return false;
      if (replies.includes(tool.name)) return role !== 'viewer' && /mcp:(reply|write)/.test(scope);
      return scope.split(' ').includes(tool.scope);
    });
    assert.deepEqual(names.filter((name: string) => !isDraftTool(name)), shared.map(tool => tool.name));
    assert.deepEqual(called, expected);
    for (const [i, name] of all.entries()) assert.equal(results[i].result.isError, !expected.includes(name));
  }
  await check('mcp:read', []);
  await check('mcp:read mcp:reply', []);
  await check('mcp:read mcp:write', []);
  await check('mcp:write mcp:drafts', []);
  await check('mcp:read mcp:drafts', reads);
  await check('mcp:read mcp:write mcp:drafts', all);
  role = 'viewer';
  await check('mcp:read mcp:reply', []);
  await check('mcp:read mcp:write mcp:drafts', []);
  assert.ok(logs.length > 0);
  assert.ok(logs.every(line => !line.includes('private source fixture')));
});

test('paused connections cannot call tools, read-only blocks writes, active appends carry agent identity', async t => {
  const user = randomUUID(), space = randomUUID(), page = randomUUID(), agent = randomUUID();
  let policy = 'paused';
  let writes = 0;
  t.mock.method(pool, 'query', async (sql: string, values: unknown[]) => {
    if (sql.includes('INSERT INTO mcp_tokens')) return { rows: [{ agent_id: crypto.randomUUID() }] };
    if (sql.startsWith('WITH targets(kind,id)')) return { rows: [] };
    if (sql.includes('SELECT t.status, a.policy')) return { rows: [{ status: 'active', policy, agent_id: agent, agent_name: 'Hermes' }] };
    if (sql.includes('FROM memberships')) return { rows: [{ role: 'editor' }] };
    if (sql.includes('WITH prior AS')) {
      assert.deepEqual(values.slice(4, 9), ['base', user, agent, 'Hermes', 'append_to_page']);
      assert.match(sql, /INSERT INTO activities/);
      writes++;
      return { rows: [{ id: page }] };
    }
    if (sql.includes('SELECT id, title, markdown FROM pages')) return { rows: [{ id: page, title: 'Notes', markdown: 'base' }] };
    return { rows: [] };
  });
  const app = Fastify(), enabled = config.mcpEnabled;
  config.mcpEnabled = true;
  t.after(async () => { config.mcpEnabled = enabled; await app.close(); });
  await mcpRoutes(app);
  const token = await issueTokenPair(user, space, 'fixture', 'mcp:read mcp:write');
  const call = () => app.inject({
    method: 'POST', url: '/mcp', headers: { authorization: 'Bearer ' + token.access_token },
    payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: {
      name: 'append_to_page', arguments: { ref: page, markdown: 'new' },
    } },
  });
  assert.equal((await call()).statusCode, 401);
  policy = 'observe';
  assert.match((await call()).body, /read-only/);
  assert.equal(writes, 0);
  policy = 'pages';
  const denied = await app.inject({
    method: 'POST', url: '/mcp', headers: { authorization: 'Bearer ' + token.access_token },
    payload: { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'trash_page', arguments: { id: page } } },
  });
  assert.match(denied.body, /policy does not allow/);
  assert.equal((await call()).json().result.isError, false);
  assert.equal(writes, 1);
});
