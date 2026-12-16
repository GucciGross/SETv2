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
    if (sql.includes('FROM memberships')) return { rows: [{ role }] };
    if (sql.includes('SELECT status FROM mcp_tokens')) return { rows: [{ status: 'active' }] };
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
    assert.ok(names.includes('read_page'));
    assert.deepEqual(called, expected);
    for (const [i, name] of all.entries()) assert.equal(results[i].result.isError, !expected.includes(name));
  }
  await check('mcp:read', []);
  await check('mcp:read mcp:write', []);
  await check('mcp:write mcp:drafts', []);
  await check('mcp:read mcp:drafts', reads);
  await check('mcp:read mcp:write mcp:drafts', all);
  role = 'viewer';
  await check('mcp:read mcp:write mcp:drafts', []);
  assert.ok(logs.length > 0);
  assert.ok(logs.every(line => !line.includes('private source fixture')));
});
