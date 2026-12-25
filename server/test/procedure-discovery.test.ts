import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import Fastify from 'fastify';
import { getTool } from '../src/agents/tools.js';
import { config } from '../src/config.js';
import { pool } from '../src/db.js';
import { issueTokenPair } from '../src/mcp/oauth.js';
import { mcpRoutes } from '../src/mcp/routes.js';

test('MCP discovery distinguishes approved reads and personal procedure decisions without extending grants', async t => {
  const app = Fastify();
  const enabled = config.mcpEnabled;
  config.mcpEnabled = true;
  t.after(async () => { config.mcpEnabled = enabled; await app.close(); });
  const user = randomUUID(), space = randomUUID();
  const allowed = ['read_page', 'review_workspace_action'];
  t.mock.method(pool, 'query', async (sql: string) => {
    if (sql.includes('INSERT INTO mcp_tokens')) return { rows: [{ agent_id: crypto.randomUUID() }] };
    if (sql.includes('FROM memberships')) return { rows: [{ role: 'viewer' }] };
    if (sql.includes('FROM settings')) return { rows: [{ data: { surfaces: { paths: true } } }] };
    if (sql.includes('SELECT t.status, a.policy'))
      return { rows: [{ status: 'active', policy: 'observe', allowed_tools: allowed }] };
    return { rows: [] };
  });
  await mcpRoutes(app);
  const docs = (await app.inject('/mcp/docs.json')).json();
  const token = await issueTokenPair(user, space, 'fixture', 'mcp:read');
  const response = await app.inject({
    method: 'POST', url: '/mcp', headers: { authorization: 'Bearer ' + token.access_token },
    payload: [
      { id: 1, jsonrpc: '2.0', method: 'initialize' },
      { id: 2, jsonrpc: '2.0', method: 'tools/list' },
      { id: 3, jsonrpc: '2.0', method: 'prompts/get', params: { name: 'set/daily-brief' } },
      { id: 4, jsonrpc: '2.0', method: 'tools/call', params: {
        name: 'review_workspace_action', arguments: { action: 'procedure_review' },
      } },
    ],
  });
  assert.equal(response.statusCode, 200);
  const [init, list, brief, denied] = response.json();
  assert.equal(init.result.instructions, docs.instructions);
  for (const keyword of ['read_page', 'releaseId', 'superseded', 'Alignment overview', 'review_workspace_action'])
    assert.ok(docs.instructions.includes(keyword), keyword);
  assert.match(brief.result.messages[0].content.text, /My Tasks personally/);
  assert.doesNotMatch(brief.result.messages[0].content.text, /list_my_tasks|list_notifications/);
  assert.deepEqual(list.result.tools.map((x: { name: string }) => x.name).sort(), allowed);
  const action = list.result.tools.find((x: { name: string }) => x.name === 'review_workspace_action');
  for (const name of ['procedure_update', 'alignment', 'procedure_review', 'procedure_repair', 'procedure_tasks']) {
    assert.ok(action.inputSchema.properties.action.enum.includes(name));
    assert.ok(init.result.instructions.includes(name));
  }
  assert.equal(denied.result.isError, true);
  assert.doesNotMatch(JSON.stringify(denied), /reviewUrl/);
  const description = (name: string) => docs.tools.find((x: { name: string }) => x.name === name).description;
  assert.match(description('read_course_edition'), /procedureState/);
  assert.match(description('get_learning_path'), /procedure.editionId/);
  for (const read of [description('read_page'), getTool('read_page')!.description]) {
    assert.match(read, /releaseId/);
    assert.match(read, /superseded/);
  }
});
