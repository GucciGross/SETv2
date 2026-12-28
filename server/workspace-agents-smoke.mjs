// Disposable loopback PostgreSQL only. Two independent OAuth clients and a
// scoped API installation exercise the actual transports with synthetic data.
import assert from 'node:assert/strict';
import { randomUUID as uuid } from 'node:crypto';
import Fastify from 'fastify';

assert.equal(process.env.SET_DISPOSABLE_TEST, '1');
const db = new URL(process.env.DATABASE_URL);
assert.ok(['localhost', '127.0.0.1'].includes(db.hostname) && ['/set', '/postgres'].includes(db.pathname));
Object.assign(process.env, {
  SET_DEPLOYMENT_MODE: 'self-hosted', MCP_ENABLED: '1', SET_PRIVATE_PREVIEW: '0',
  JWT_SECRET: uuid(), TELEMETRY_ENABLED: '0', COPILOTKIT_TELEMETRY_DISABLED: 'true',
});
globalThis.fetch = async () => { throw Error('No network in the test.'); };
const { q, pool } = await import('./src/db.ts');
const { installSessionGuard } = await import('./src/auth/session.ts');
const { signToken } = await import('./src/lib/tokens.ts');
const { issueTokenPair } = await import('./src/mcp/oauth.ts');
const { mcpRoutes } = await import('./src/mcp/routes.ts');
const { contentRoutes } = await import('./src/api/routes.ts');
const app = Fastify();
installSessionGuard(app);
await app.register(async api => {
  await api.register(contentRoutes, { prefix: '/v1' });
  await mcpRoutes(api);
}, { prefix: '/api' });

const space = uuid(), owner = uuid(), editor = uuid(), viewer = uuid();
const session = id => signToken({ id, name: 'Test', email: id + '@example.invalid' });
const prefix = '/api/v1/spaces/' + space;
async function send(url, token, payload, status = 200) {
  const res = await app.inject({ method: 'POST', url, payload, headers: { authorization: 'Bearer ' + token } });
  assert.equal(res.statusCode, status, url + ' returned ' + res.statusCode);
  return res.json();
}
const rest = (token, name, args = {}, status) =>
  send(prefix + '/tools/' + name, token, { arguments: args }, status).then(body => body.result);
const grant = (id, toolNames) => send(prefix + '/grants', session(id), { scopes: ['tools:call'], toolNames });
const connect = (sponsor, scope) => issueTokenPair(sponsor, space, 'fixture-client', scope);
async function rpc(client, name, args = {}, denied = false) {
  const { result } = await send('/api/mcp', client.access_token, {
    jsonrpc: '2.0', method: 'tools/call', id: 1, params: { name, arguments: args },
  });
  assert.ok(result, name);
  assert.equal(!!result.isError, denied, name + (result.isError ? ' ' + result.content[0].text : ''));
  return result.structuredContent;
}

try {
  for (const id of [owner, editor, viewer])
    await q("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,'Test','unused')", [id, id + '@example.invalid']);
  await q("INSERT INTO spaces(id,name,owner_id) VALUES($1,'Front desk',$2)", [space, owner]);
  await q(`INSERT INTO memberships(space_id,user_id,role) VALUES($1,$2,'owner'),($1,$3,'editor'),($1,$4,'viewer')`,
    [space, owner, editor, viewer]);
  const manager = await connect(owner, 'mcp:read mcp:write');
  const worker = await connect(editor, 'mcp:read mcp:reply');
  const writing = await connect(editor, 'mcp:read mcp:write');
  await connect(editor, 'mcp:read');
  await connect(viewer, 'mcp:read mcp:write');
  const replyTools = ['get_agent_inbox', 'get_handoff_history', 'accept_handoff', 'decline_handoff', 'complete_handoff'];
  const restWorker = await grant(editor, replyTools);
  await grant(editor, replyTools.slice(1));
  const directory = async () => (await rpc(manager, 'list_workspace_agents')).agents;
  const agents = await directory();
  assert.equal(agents.length, 4);
  assert.equal(agents.find(a => a.current).id, manager.installation_id);
  const recipient = agents.find(a => a.id === worker.installation_id);
  assert.equal(recipient.sponsor, editor);
  assert.deepEqual(recipient.channels, ['mcp']);
  assert.deepEqual(agents.find(a => a.id === restWorker.installationId).channels, ['api']);
  await rest(session(viewer), 'list_workspace_agents', {}, 403);
  const sendJob = (agentId, recipientId = editor) => ({
    requestId: uuid(), summary: 'Verify gate access', instructions: 'Report the result with a note.',
    recipientId, agentId, dueAt: new Date(Date.now() + 3_600_000).toISOString(),
  });
  const job = sendJob(recipient.id);
  const work = await rpc(manager, 'create_handoff', job);
  assert.equal((await rpc(manager, 'create_handoff', job)).id, work.id);
  await rpc(manager, 'create_handoff', sendJob(recipient.id, owner), true);
  assert.equal((await rpc(worker, 'get_agent_inbox')).items[0].id, work.id);
  assert.equal((await rpc(writing, 'get_agent_inbox')).items.length, 0);
  const accept = { id: work.id, version: 1, note: 'Checking' };
  await rpc(writing, 'accept_handoff', accept, true);
  await rpc(worker, 'accept_handoff', accept);
  await rpc(worker, 'complete_handoff', accept, true);
  await rpc(worker, 'complete_handoff', { id: work.id, version: 2, note: 'Gate verified' });
  assert.equal((await rpc(manager, 'get_handoff_history', { id: work.id })).work.state, 'completed');
  const viaApi = await rpc(manager, 'create_handoff', sendJob(restWorker.installationId));
  assert.equal((await rest(restWorker.token, 'get_agent_inbox')).items[0].id, viaApi.id);
  await rest(restWorker.token, 'decline_handoff', { id: viaApi.id, version: 1, note: 'Not available' });
  assert.equal((await rpc(manager, 'get_handoff_history', { id: viaApi.id })).work.state, 'declined');
  const unavailable = async id => {
    assert.ok(!(await directory()).some(row => row.id === id));
    await rpc(manager, 'create_handoff', sendJob(id), true);
  };
  await q("UPDATE workspace_agents SET api_expires_at=now()-interval '1 minute' WHERE id=$1", [restWorker.installationId]);
  await unavailable(restWorker.installationId);
  await q("UPDATE workspace_agents SET review_tools=ARRAY['accept_handoff'] WHERE id=$1", [worker.installation_id]);
  await unavailable(worker.installation_id);
  await q("UPDATE mcp_tokens SET created_at=now()-interval '32 days' WHERE agent_id=$1", [writing.installation_id]);
  await unavailable(writing.installation_id);
  const revoked = await connect(editor, 'mcp:read mcp:write');
  await q("UPDATE mcp_tokens SET status='revoked' WHERE agent_id=$1", [revoked.installation_id]);
  await unavailable(revoked.installation_id);
  const restricted = await connect(editor, 'mcp:read mcp:write');
  await q(`UPDATE workspace_members SET overrides='{"mcpUse":false}' WHERE user_id=$1 AND space_id=$2`, [editor, space]);
  await unavailable(restricted.installation_id);
  assert.equal((await directory()).length, 1);
  console.log('PASS two MCP installations, scoped API replies, access changes, retries and handoff isolation');
} finally {
  await app.close();
  await pool.end();
}
