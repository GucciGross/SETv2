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
const { knowledgeResults } = await import('./src/operations/results.ts');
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
  const body = res.json();
  const result = url.includes('/tools/') && knowledgeResults[url.split('/').pop()];
  if (status === 200 && result) assert.deepEqual(result.parse(body.result), body.result);
  return body;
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
  if (!denied && knowledgeResults[name]) {
    assert.deepEqual(knowledgeResults[name].parse(result.structuredContent), JSON.parse(result.content[0].text));
  }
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
  const replyTools = ['get_agent_inbox', 'get_handoff_history', 'accept_handoff', 'decline_handoff', 'complete_handoff',
    'get_agent_permissions'];
  const restWorker = await grant(editor, replyTools);
  assert.equal((await rest(session(editor), 'get_agent_permissions')).personal, true);
  assert.equal((await rest(restWorker.token, 'get_agent_permissions')).id, restWorker.installationId);
  const identity = await rpc(worker, 'get_agent_permissions');
  assert.equal(identity.workspaceId, space);
  assert.equal(identity.id, worker.installation_id);
  assert.equal(identity.canReceiveHandoffs, true);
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
  assert.equal((await rpc(worker, 'get_agent_inbox', { view: 'next_assignment' })).next, null);
  for (const view of ['auto_pickup', 'watch_updates']) {
    const poll = await rpc(worker, 'get_agent_inbox', { view, installationId: worker.installation_id });
    assert.equal(poll.enabled, false);
    assert.deepEqual(poll.items, []);
  }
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
  const other = await rpc(manager, 'create_handoff', sendJob(writing.installation_id));
  const accepted = await rpc(writing, 'accept_handoff', { id: other.id, version: other.version, note: 'Checking' });
  const running = await rpc(writing, 'update_handoff', { id: other.id, version: accepted.version, note: 'In progress' });
  assert.equal(running.state, 'running');
  const cancel = { id: other.id, version: running.version, note: 'No longer needed' };
  await rpc(writing, 'cancel_handoff', cancel, true);
  await rpc(manager, 'cancel_handoff', { ...cancel, version: accepted.version }, true);
  const cancelled = await rpc(manager, 'cancel_handoff', cancel);
  assert.equal(cancelled.state, 'cancelled');
  assert.deepEqual(await rpc(manager, 'create_handoff', job), { ...work, state: 'completed', version: 3 });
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

  const setup = {
    requestId: uuid(),
    pages: [
      { title: 'Desk', markdown: 'Read [[Entry log]].', tags: ['Visitor', '#Visitor'] },
      { title: 'Entry log', markdown: 'Register each guest at the desk.' },
    ],
    notebooks: [{ title: 'Shift notes', description: 'Handover recordings' }],
    course: { title: 'Front desk', lessons: [{ title: 'Check in', markdown: 'Offer a visitor badge.' }] },
  };
  const create = { ...setup, apply: true };
  const checkCount = async (table, expected) => {
    const [row] = await q(`SELECT count(*)::int AS n FROM ${table} WHERE space_id=$1`, [space]);
    assert.equal(row.n, expected, table);
  };
  const access = ['setup_workspace', 'create_page', 'create_notebook', 'set_knowledge_tags', 'prepare_course_draft'];
  await rest(session(viewer), 'setup_workspace', create, 403);
  assert.equal((await rpc(manager, 'setup_workspace', setup)).ready, false);
  await rpc(manager, 'setup_workspace', create, true);
  await q(`INSERT INTO settings(space_id,data) VALUES ($1,'{"surfaces":{"paths":true}}')
    ON CONFLICT (space_id) DO UPDATE SET data=excluded.data`, [space]);
  for (const missing of access.slice(1)) {
    const tools = access.filter(name => name !== missing);
    await q('UPDATE workspace_agents SET allowed_tools=$2 WHERE id=$1', [manager.installation_id, tools]);
    await rpc(manager, 'setup_workspace', create, true);
    const key = await grant(owner, tools);
    await rest(key.token, 'setup_workspace', create, 403);
  }
  await q('UPDATE workspace_agents SET allowed_tools=NULL WHERE id=$1', [manager.installation_id]);
  const preview = await rpc(manager, 'setup_workspace', setup);
  assert.ok(preview.ready && !preview.applied);
  assert.deepEqual(preview.pages[0].tags, ['visitor']);
  assert.equal(preview.course.visibility, 'private');
  for (const table of ['pages', 'notebooks', 'training_drafts', 'workspace_setups']) await checkCount(table, 0);
  const index = await rpc(manager, 'create_page', { title: 'Index', markdown: 'See [[Desk]] and [[Aisle]].' });
  await rpc(manager, 'create_page', { title: 'Aisle' });
  const [existing] = await q('SELECT id FROM links WHERE source_id=$1', [index.pageId]);
  const created = await rpc(manager, 'setup_workspace', create);
  assert.ok(created.applied && !created.repeated && created.course.reviewUrl.endsWith(created.course.requestId));
  const desk = await rpc(manager, 'read_page', { ref: created.pages[0].id });
  assert.deepEqual(desk.tags, ['visitor']);
  assert.equal(desk.markdown, setup.pages[0].markdown);
  assert.deepEqual(await rpc(manager, 'setup_workspace', create), { ...created, repeated: true });
  await rpc(manager, 'setup_workspace', { ...create, notebooks: [] }, true);
  await rest(session(owner), 'setup_workspace', create, 409);
  const [link] = await q('SELECT target_id FROM links WHERE source_id=$1', [created.pages[0].id]);
  assert.equal(link.target_id, created.pages[1].id);
  const incoming = await q('SELECT id,target_id FROM links WHERE source_id=$1', [index.pageId]);
  assert.equal(incoming.length, 2);
  assert.ok(incoming.some(link => link.id === existing.id));
  assert.ok(incoming.some(link => link.target_id === created.pages[0].id));
  const [draft] = await q('SELECT created_by,content FROM training_drafts WHERE request_id=$1', [created.course.requestId]);
  assert.equal(draft.created_by, owner);
  assert.deepEqual(draft.content.lessons, setup.course.lessons);
  for (const [table, count] of Object.entries({ pages: 4, notebooks: 1, training_drafts: 1, learning_paths: 0 }))
    await checkCount(table, count);
  const { token } = await grant(owner, ['setup_workspace', 'create_notebook']);
  const add = { requestId: uuid(), notebooks: [{ title: 'Office hours' }], apply: true };
  const first = await rest(token, 'setup_workspace', add);
  assert.ok(first.applied && first.notebooks[0].id);
  assert.deepEqual(await rest(token, 'setup_workspace', add), { ...first, repeated: true });
  await checkCount('notebooks', 2);
  const book = await rpc(manager, 'create_notebook', { title: 'Reception notes' });
  assert.equal(book.title, 'Reception notes');
  const source = await rpc(manager, 'add_notebook_source', {
    notebookId: book.notebookId, name: 'Badge register', text: 'Log each badge at reception.',
  });
  assert.equal(source.status, 'indexing');
  const course = { ...setup.course, requestId: uuid() };
  const prepared = await rpc(manager, 'prepare_course_draft', course);
  assert.equal(prepared.status, 'needs_review');
  assert.deepEqual(await rpc(manager, 'prepare_course_draft', course), prepared);
  await checkCount('learning_paths', 0);
  const [saved] = await q('SELECT text_content FROM sources WHERE id=$1 AND notebook_id=$2', [source.sourceId, book.notebookId]);
  assert.equal(saved.text_content, 'Log each badge at reception.');
  console.log('PASS preview, least privilege, setup receipts, links, private training and retries');
} finally {
  await app.close();
  await pool.end();
}
