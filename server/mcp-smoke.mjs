/**
 * MCP smoke suite — protocol handshake, OAuth 2.1 + PKCE end-to-end,
 * tools/list metadata (store requirements), tool calls incl. permissions,
 * management endpoints. Run once per fresh database alongside smoke.mjs.
 */
import { TOOLS } from './dist/mcp/tools.js';
import { isDraftTool } from './dist/drafts/tools.js';
const expectedToolNames = TOOLS.map((tool) => tool.name).sort();
const matchesCatalog = (tools) => JSON.stringify((tools ?? []).map((tool) => tool.name).sort()) === JSON.stringify(expectedToolNames);
const port = Number(process.env.SET_TEST_PORT ?? 4000);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Expected loopback test port.');
const BASE = 'http://127.0.0.1:' + port + '/api';
let token = '';
const h = () => ({ 'content-type': 'application/json', authorization: `Bearer ${token}` });
const http = async (method, path, body, headers = {}) => {
  const res = await fetch(BASE + path, { method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, json: await res.json().catch(() => null), headers: res.headers };
};
const rpc = (id, method, params) => ({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) });
const mcp = (body) => http('POST', '/mcp', body, { authorization: `Bearer ${MCP_TOKEN}` });
let MCP_TOKEN = '';
let READ_TOKEN = '';
let checkCount = 0, failCount = 0;
const check = (name, cond, note = '') => {
  checkCount++;
  console.log(`${cond ? '✓' : '✗ FAIL'} ${name}${note ? ' — ' + note : ''}`);
  if (!cond) failCount++;
};

// ---------- setup: api login + data ----------
const login = await http('POST', '/auth/login', { email: 'demo@set.local', password: 'demo-demo' });
if (!login.json?.token) { console.error('LOGIN FAILED', JSON.stringify(login.json)); process.exit(1); }
token = login.json.token;
const spacesRes = (await http('GET', '/spaces')).json;
const team = (spacesRes.spaces ?? []).find((s) => s.name === 'Robotics Lab');
const pages = (await http('GET', `/spaces/${team.id}/pages`)).json.pages;
const home = pages.find((p) => p.title === 'Robotics Lab Home');
const nb = (await http('GET', `/spaces/${team.id}/notebooks`)).json.notebooks.find((n) => n.title.includes('Arm Actuators'));
const dbs = (await http('GET', `/spaces/${team.id}/databases`)).json.databases;

// ---------- 1. unauthenticated access gets RFC 9728 challenge ----------
{
  const res = await fetch(BASE + '/mcp', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(rpc(1, 'initialize', {})) });
  const challenge = res.headers.get('www-authenticate') ?? '';
  check('401 with RFC 9728 resource_metadata challenge', res.status === 401 && challenge.includes('resource_metadata'));
}

// ---------- 2. discovery endpoints ----------
{
  const pr = await fetch(BASE + '/.well-known/oauth-protected-resource').then((r) => r.json());
  check('protected resource metadata', pr.authorization_servers?.length >= 1 && String(pr.resource).endsWith('/api/mcp'));
  const as = await fetch(BASE + '/.well-known/oauth-authorization-server').then((r) => r.json());
  check('AS metadata advertises PKCE + DCR', as.code_challenge_methods_supported?.includes('S256') && !!as.registration_endpoint && as.grant_types_supported?.includes('refresh_token'));
}

// ---------- 3. dynamic client registration ----------
let clientId, redirectUri = 'https://client.example/callback';
{
  const bad = await http('POST', '/oauth/register', {});
  check('DCR rejects empty metadata', bad.status === 400);
  const reg = await http('POST', '/oauth/register', { client_name: 'Smoke MCP Client', redirect_uris: [redirectUri] });
  check('DCR registers public client', reg.status === 200 && reg.json.client_id && reg.json.code_challenge_method === 'S256');
  clientId = reg.json.client_id;
}

// ---------- 4. authorization code flow with PKCE ----------
const verifier = 'smoke-verifier-string-that-is-long-enough-for-s256-pkce-test-ok';
const challenge = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))).toString('base64url');
{
  // missing PKCE -> rejected
  const noPkce = await fetch(`${BASE}/oauth/authorize?client_id=${clientId}&redirect_uri=${encodeURIComponent(redirectUri)}&response_type=code&code_challenge_method=plain`);
  check('authorize rejects non-S256 method', noPkce.status === 400);
  const badRedirect = await http('GET', `/oauth/authorize?client_id=${clientId}&redirect_uri=${encodeURIComponent('https://evil.example/x')}&response_type=code&code_challenge=${challenge}&code_challenge_method=S256`);
  check('authorize rejects unregistered redirect_uri', badRedirect.status === 400);

  // The standalone consent page checks the session before showing the client.
  const unauth = await fetch(`${BASE}/oauth/authorize?client_id=${clientId}&redirect_uri=${encodeURIComponent(redirectUri)}&response_type=code&code_challenge=${challenge}&code_challenge_method=S256`, { redirect: 'manual' });
  const location = unauth.headers.get('location') ?? '';
  check('authorize redirects to pending consent', unauth.status === 302 && /^\/oauth\/consent\?request=[a-f0-9]{64}$/.test(location));
  const pending = await fetch(BASE + location);
  check('anonymous browsers cannot read consent details', pending.status === 401);
  const details = await http('GET', location);
  check('consent details from registered client', details.status === 200 && details.json?.clientName === 'Smoke MCP Client'
    && details.json.redirectUri === redirectUri);

  // consent as the logged-in user (read scope)
  const consent = await http('POST', '/oauth/consent', { clientId, spaceId: team.id, scope: 'mcp:read', redirectUri, codeChallenge: challenge, state: 'xyz' });
  check('consent issues redirect with code+state', consent.status === 200 && consent.json.redirect_to?.includes('code=') && consent.json.redirect_to.includes('state=xyz'));
  const code = new URL(consent.json.redirect_to).searchParams.get('code');

  // wrong verifier -> invalid_grant
  const wrong = await http('POST', '/oauth/token', { grant_type: 'authorization_code', code, redirect_uri: redirectUri, code_verifier: 'wrong-verifier-entirely-xxxxxxxxxxxxxxxx' });
  check('token rejects wrong PKCE verifier', wrong.status === 400 && wrong.json.error === 'invalid_grant');
  // code already consumed
  const replay = await http('POST', '/oauth/token', { grant_type: 'authorization_code', code, redirect_uri: redirectUri, code_verifier: verifier });
  check('authorization code is single-use', replay.status === 400);

  // fresh consent -> exchange
  const consent2 = await http('POST', '/oauth/consent', { clientId, spaceId: team.id, scope: 'mcp:read', redirectUri, codeChallenge: challenge, state: '' });
  const code2 = new URL(consent2.json.redirect_to).searchParams.get('code');
  const tok = await http('POST', '/oauth/token', { grant_type: 'authorization_code', code: code2, redirect_uri: redirectUri, code_verifier: verifier });
  check('token exchange succeeds with PKCE', tok.status === 200 && tok.json.access_token && tok.json.refresh_token && tok.json.token_type === 'Bearer');
  const readToken = tok.json.access_token;

  // refresh rotation
  const ref = await http('POST', '/oauth/token', { grant_type: 'refresh_token', refresh_token: tok.json.refresh_token });
  check('refresh token rotates', ref.status === 200 && ref.json.access_token);
  const reuse = await http('POST', '/oauth/token', { grant_type: 'refresh_token', refresh_token: tok.json.refresh_token });
  check('old refresh token invalidated after rotation', reuse.status === 400);

  // write-scope token for write tests
  const consent3 = await http('POST', '/oauth/consent', { clientId, spaceId: team.id, scope: 'mcp:read mcp:write', redirectUri, codeChallenge: challenge, state: '' });
  const code3 = new URL(consent3.json.redirect_to).searchParams.get('code');
  const tok3 = await http('POST', '/oauth/token', { grant_type: 'authorization_code', code: code3, redirect_uri: redirectUri, code_verifier: verifier });
  MCP_TOKEN = tok3.json.access_token;
  check('read+write scope token issued', !!MCP_TOKEN);

  READ_TOKEN = readToken;
}

// ---------- 5. protocol layer ----------
{
  const init = await mcp(rpc(1, 'initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'smoke', version: '0' } }));
  check('initialize handshake', init.json?.result?.protocolVersion === '2025-11-25' && init.json.result.serverInfo?.name === 'set' &&
    init.json.result.instructions?.includes('pickupSetupUrl'));
  const ping = await mcp(rpc(2, 'ping'));
  check('ping', ping.json?.result && !ping.json.error);
  const bad = await mcp(rpc(3, 'no/such/method'));
  check('unknown method -> -32601', bad.json?.error?.code === -32601);
  const notif = await fetch(BASE + '/mcp', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${MCP_TOKEN}` }, body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) });
  check('notification accepted (202)', notif.status === 202);
}

// ---------- 6. tools/list meets store requirements ----------
{
  const list = await mcp(rpc(4, 'tools/list'));
  const tools = list.json?.result?.tools ?? [];
  check('ordinary write grants list all non-private tools exactly once',
    JSON.stringify(tools.map(t => t.name).sort()) === JSON.stringify(expectedToolNames.filter(name => !isDraftTool(name))), String(tools.length));
  check('all names snake_case <= 64 chars', tools.every((t) => /^[a-z0-9_]{1,64}$/.test(t.name)));
  check('all have titles + descriptions', tools.every((t) => t.title && t.description && t.description.length > 20));
  check('all have annotations', tools.every((t) => t.annotations && typeof t.annotations.readOnlyHint === 'boolean'));
  check('read tools annotated readOnlyHint', tools.find((t) => t.name === 'search_workspace')?.annotations?.readOnlyHint === true);
  check('schemas declare required arrays', tools.filter((t) => Object.keys(t.inputSchema.properties ?? {}).length > 0).every((t) => Array.isArray(t.inputSchema.required ?? []) ));
}

// ---------- 7. read tool calls ----------
{
  const search = await mcp(rpc(5, 'tools/call', { name: 'search_workspace', arguments: { query: 'actuator' } }));
  const parsed = JSON.parse(search.json.result.content[0].text);
  check('search_workspace returns pages', parsed.pages?.some((p) => p.title.includes('Actuator')));
  const read = await mcp(rpc(6, 'tools/call', { name: 'read_page', arguments: { ref: 'Actuator Selection Guide' } }));
  const page = JSON.parse(read.json.result.content[0].text);
  check('read_page by title', page.markdown?.includes('# Actuator Selection Guide'));
  const knowledge = await mcp(rpc(7, 'tools/call', { name: 'search_knowledge', arguments: { query: 'actuator torque', notebookId: nb.id } }));
  const hits = JSON.parse(knowledge.json.result.content[0].text);
  check('search_knowledge returns cited hits', Array.isArray(hits.hits) && hits.hits.length > 0);
  const tasks = await mcp(rpc(8, 'tools/call', { name: 'list_my_tasks', arguments: {} }));
  const tt = JSON.parse(tasks.json.result.content[0].text);
  check('list_my_tasks runs', Array.isArray(tt.tasks) && Array.isArray(tt.paths));
  const dbq = await mcp(rpc(9, 'tools/call', { name: 'query_database', arguments: { databaseId: dbs[0].id } }));
  const dbData = JSON.parse(dbq.json.result.content[0].text);
  check('query_database returns schema + rows', dbData.database?.columns?.length >= 3 && dbData.rows?.length >= 1);
  const res = await mcp(rpc(10, 'resources/list'));
  check('resources/list', (res.json?.result?.resources ?? []).length >= 2);
  const readRes = await mcp(rpc(11, 'resources/read', { uri: `set://pages/${home.id}` }));
  check('resources/read page markdown', readRes.json?.result?.contents?.[0]?.text?.includes('Robotics Lab'));
  const prompts = await mcp(rpc(12, 'prompts/list'));
  check('prompts/list includes learning, daily, research and outline prompts',
    ['set/my-tasks', 'set/find-pages', 'set/agent-inbox', 'set/next-learning-step', 'set/daily-brief', 'set/research-brief', 'set/page-outline'].every(name =>
      prompts.json?.result?.prompts?.some(p => p.name === name)));
  check('ordinary write access never offers a private draft task',
    !prompts.json.result.prompts.some(p => p.name === 'set/draft-meeting-notes') &&
    (await mcp(rpc(120, 'prompts/get', { name: 'set/draft-meeting-notes' }))).json.error?.code === -32002);
  const nextPrompt = await mcp(rpc(121, 'prompts/get', { name: 'set/next-learning-step' }));
  check('learning prompt requests only one read', nextPrompt.json?.result?.messages?.[0]?.content.text.includes('only get_next_learning_step'));
  const oneStep = await mcp(rpc(122, 'tools/call', { name: 'get_next_learning_step', arguments: {} }));
  const step = oneStep.json.result.structuredContent;
  check('one learning step omits the rest of the task list', !!step?.myTasksUrl?.endsWith('/tasks') &&
    'step' in step && !('tasks' in step) && !('paths' in step));
  const pg = await mcp(rpc(13, 'prompts/get', { name: 'set/research-brief', arguments: { question: 'torque specs?' } }));
  check('prompts/get renders', pg.json?.result?.messages?.length >= 1);
  const invalid = await mcp(rpc(14, 'tools/call', { name: 'read_page', arguments: {} }));
  check('tool error returned as isError result', invalid.json?.result?.isError === true);
}

// ---------- 8. write tool calls ----------
{
  const create = await mcp(rpc(20, 'tools/call', { name: 'create_page', arguments: { title: 'MCP Smoke Page', markdown: '# From MCP' + String.fromCharCode(10) + String.fromCharCode(10) + 'Links [[Actuator Selection Guide]]' } }));
  const created = JSON.parse(create.json.result.content[0].text);
  check('create_page', !!created.pageId);
  const append = await mcp(rpc(21, 'tools/call', { name: 'append_to_page', arguments: { ref: 'MCP Smoke Page', markdown: 'Appended by agent' } }));
  check('append_to_page', append.json?.result?.isError === false);
  const rowRes = await mcp(rpc(22, 'tools/call', { name: 'create_database_row', arguments: { databaseId: dbs[0].id, title: 'MCP row', cells: { Name: 'MCP row' } } }));
  const row = JSON.parse(rowRes.json.result.content[0].text);
  check('create_database_row by column name', !!row.rowId);
  const upd = await mcp(rpc(23, 'tools/call', { name: 'update_database_row', arguments: { rowId: row.rowId, cells: {} } }));
  check('update_database_row idempotent', upd.json?.result?.isError === false);
  const comment = await mcp(rpc(24, 'tools/call', { name: 'create_comment', arguments: { ref: home.id, body: 'mcp smoke comment' } }));
  check('create_comment', comment.json?.result?.isError === false);
  const nbNew = await mcp(rpc(25, 'tools/call', { name: 'create_notebook', arguments: { title: 'MCP Notebook' } }));
  const nbData = JSON.parse(nbNew.json.result.content[0].text);
  check('create_notebook', !!nbData.notebookId);
  const src = await mcp(rpc(26, 'tools/call', { name: 'add_notebook_source', arguments: { notebookId: nbData.notebookId, name: 'mcp-notes', text: '# MCP notes' + String.fromCharCode(10) + 'The agent added this source for indexing.' } }));
  check('add_notebook_source queued', src.json?.result?.isError === false);

  const call = async (name, args = {}) =>
    (await mcp(rpc(27, 'tools/call', { name, arguments: args }))).json.result;
  const paused = { notebookId: nbData.notebookId, title: 'Changed plan', requestId: crypto.randomUUID(),
    transcript: 'Create a page called Closing rota.\nHold off on that.', actions: [{ taskIndex: 0, kind: 'page' }] };
  const reviewed = { ...paused, tasks: ['Create a page called Closing rota.'] };
  const importMemo = args => http('POST', '/v1/spaces/' + team.id + '/tools/import_voice_memo', { arguments: args });
  check('a correction stops MCP actions even with explicit task labels and leaves no source',
    (await call('import_voice_memo', paused)).isError && (await call('import_voice_memo', reviewed)).isError &&
    (await importMemo(paused)).status === 400 &&
    !(await call('list_sources', { notebookId: paused.notebookId })).structuredContent.sources.some(s => s.name === paused.title));
  const confirmed = (await importMemo(reviewed)).json?.result;
  const again = (await importMemo(reviewed)).json?.result;
  check('an editor can confirm a paused request and reuse its receipt',
    confirmed?.receipts?.[0]?.status === 'created' && !confirmed.repeated &&
    again?.repeated && again.receipts[0].id === confirmed.receipts[0].id);
  const transcript = 'Speaker 1: Please check the west gate. Do not send the old code.\nAction item: Pack the radio.';
  const request = { transcript, notebookId: nbData.notebookId, title: 'Gate handover', tags: ['Gate', '#gate'],
    origin: 'plaud', externalId: 'fixture-' + crypto.randomUUID(), requestId: crypto.randomUUID() };
  const preview = (await call('preview_voice_memo', { transcript })).structuredContent;
  check('memo preview keeps the two open requests', preview?.tasks?.length === 2 &&
    !(await call('list_sources', { notebookId: request.notebookId })).structuredContent.sources.some(s => s.name === request.title));
  const deliveries = await Promise.all([request, { ...request, requestId: crypto.randomUUID() }].map(async args =>
    (await call('import_voice_memo', args)).structuredContent));
  const memo = deliveries.find(r => r && !r.repeated);
  check('concurrent PLAUD deliveries share one transcript and checklist',
    memo?.taskCount === 2 && deliveries.some(r => r.repeated && r.sourceId === memo.sourceId && r.pageId === memo.pageId));
  const source = (await call('get_source', { id: memo.sourceId })).structuredContent.source;
  check('scoped source exposes the original text, tags and action link without the provider ID',
    source.text_content === transcript && source.tags.join() === 'gate' && source.memo.pageId === memo.pageId &&
    !JSON.stringify(source).includes(request.externalId));
  const tasks = async () => (await call('list_page_tasks')).structuredContent.tasks.filter(t => t.pageId === memo.pageId);
  const open = await tasks();
  check('the imported tasks are open in My Tasks', open.length === 2 && open[1].text === 'Pack the radio.');
  const { pageId, index, revision } = open[0];
  check('task completion survives retries from a different transport',
    !(await call('toggle_page_task', { body: { pageId, index, revision, checked: true } })).isError &&
    (await http('POST', '/v1/spaces/' + team.id + '/tools/import_voice_memo', { arguments: request })).json.result.repeated &&
    (await tasks()).length === 1);
  check('conflicting and out-of-workspace imports are rejected',
    (await call('import_voice_memo', { ...request, title: 'Replace it' })).isError &&
    (await call('import_voice_memo', { ...request, notebookId: crypto.randomUUID() })).isError);
  check('a deleted transcript stays deleted on replay',
    !(await call('delete_source', { id: memo.sourceId })).isError && (await call('import_voice_memo', request)).isError);
}

// Workspace write scope alone cannot edit a document in a restricted collection.
{
  const call = async (name, args = {}) =>
    (await mcp(rpc(28, 'tools/call', { name, arguments: args }))).json.result;
  const agent = (await call('get_agent_permissions')).structuredContent;
  const { id, revision } = (await call('create_document', {
    body: { title: 'Project notes', markdown: 'First draft' },
  })).structuredContent;
  const collections = `/spaces/${team.id}/collections`;
  const collection = (await http('POST', collections, { name: 'Project editors' })).json;
  const post = (path, data) => http('POST', collections + '/' + collection.id + path, data);
  const invalid = await post('/resources', { kind: 'learning_paths', id: null, protect: true });
  check('invalid collection resource returns 400', invalid.status === 400);
  const resource = await post('/resources', { kind: 'pages', id, protect: true });
  check('owner can protect a document', resource.status === 200);
  const linkRequest = { requestId: crypto.randomUUID() };
  const sharing = '/pages/' + id + '/share';
  const direct = await http('POST', sharing, linkRequest);
  const linkId = direct.json?.share?.id;
  const shareArgs = { ref: id, ...linkRequest };
  const publicLink = await call('create_share_link', shareArgs);
  const linkList = await call('list_share_links', { ref: id });
  const revoke = await call('revoke_share_link', { linkId });
  check('collection protects share creation, existing URLs and revocation before the agent receives a grant',
    !!linkId && [publicLink, linkList, revoke].every(result => result.isError) &&
    (await http('GET', sharing + 's')).json.shares.filter(s => !s.revoked_at).length === 1);
  const edit = { documentId: id, body: { revision, markdown: 'Second draft' } };
  const denied = await call('update_document', edit);
  check('missing agent collection grant explains the denial',
    denied.isError && denied.content[0].text === 'Error: Collection edit permission required.');
  const role = (await post('/roles', { name: 'Editors', create: false, edit: true })).json;
  await post('/grants', { kind: 'agent', principal: agent.id, roleId: role.id });
  const saved = await call('update_document', edit);
  check('grant permits the same edit', saved.structuredContent?.markdown === 'Second draft');
  const replay = async () => call('create_share_link', shareArgs);
  const [sent, repeated] = await Promise.all([replay(),replay()]);
  const list = await call('list_share_links', { ref: id });
  check('the same public link survives concurrent app and MCP retries after a grant',
    sent.structuredContent?.linkId === linkId && repeated.structuredContent?.linkId === linkId &&
    list.structuredContent?.links?.length === 1 && list.structuredContent.links[0].id === linkId);
  const afterRevoke = await call('revoke_share_link', { linkId });
  check('a revoked share cannot be republished by delayed delivery',
    afterRevoke.structuredContent?.revoked && (await replay()).isError &&
    (await http('POST', sharing, linkRequest)).status === 409 && (await http('GET', sharing + 's')).json.shares.length === 1);
  const duplicate = 'Ambiguous title ' + crypto.randomUUID();
  for (const markdown of ['Older','Newer']) await call('create_page', { title: duplicate, markdown });
  check('an ambiguous page title cannot select a public share', (await call('create_share_link', { ref: duplicate })).isError);

  const request = {
    requestId: crypto.randomUUID(), summary: 'Review project notes ' + id,
    action: { tool: 'update_document', arguments: edit },
  };
  const stale = await call('request_approval', request);
  check('stale approval requests tell the agent to refresh',
    stale.isError && stale.content[0].text.includes('Document changed'));
  const rest = await http('POST', `/v1/spaces/${team.id}/tools/request_approval`, {
    arguments: { ...request, requestId: crypto.randomUUID() },
  });
  check('same stale proposal conflicts via REST', rest.status === 409 && rest.json.error.includes('Document changed'));
  check('stale proposal leaves no pending approval',
    !(await call('get_agent_inbox')).structuredContent.items.some(item => item.summary === request.summary));
}

// ---------- 9. scope enforcement: read-only token cannot write ----------
{
  const c4 = await http('POST', '/oauth/consent', { clientId, spaceId: team.id, scope: 'mcp:read', redirectUri, codeChallenge: challenge, state: '' });
  const code4 = new URL(c4.json.redirect_to).searchParams.get('code');
  const t4 = await http('POST', '/oauth/token', { grant_type: 'authorization_code', code: code4, redirect_uri: redirectUri, code_verifier: verifier });
  READ_TOKEN = t4.json.access_token;
  const res = await fetch(BASE + '/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${READ_TOKEN}` },
    body: JSON.stringify(rpc(30, 'tools/call', { name: 'create_page', arguments: { title: 'Should fail' } })),
  }).then((r) => r.json());
  check('read-only scope blocked from write tool', res?.result?.isError === true && String(res?.result?.content?.[0]?.text ?? '').includes('mcp:write'));
  const own = '/spaces/' + team.id + '/mcp/mine';
  const installations = (await http('GET', own)).json.connections;
  const who = (await mcp(rpc(131, 'tools/call', { name: 'get_agent_permissions', arguments: {} }))).json.result.structuredContent;
  const writer = installations.find(c => c.id === who.id);
  const reader = installations.find(c => c.id === t4.json.installation_id);
  check('a write connection accepts tracked work, read-only does not',
    writer?.canAssign && who.canReceiveHandoffs && reader && !reader.canAssign);
  check('only connections with source access and reply permission offer a question shortcut',
    writer.questionKinds.join() === 'page,notebook' && reader.questionKinds.length === 0);
  const setupFor = async id => (await http('GET', own)).json.connections.find(c => c.id === id)?.setup;
  const sourceOptions = async () => (await http('GET', '/spaces/' + team.id + '/mcp/ask/page/' + home.id)).json.localSearch;
  const initial = await sourceOptions();
  check('an existing reply grant can be reviewed without enabling it or offering a reader',
    writer.setup?.brief && writer.setup.searchIn === 'workspace' && !writer.pickup && !reader.setup &&
    !initial.agents.length && initial.setup?.some(c => c.id === writer.id && !c.pickup) &&
    !initial.setup.some(c => c.id === reader.id));
  const handoff = {
    recipientId: login.json.user.id, agentId: writer.id, requireMcpReply: true, requestId: crypto.randomUUID(),
    summary: 'Identify the home page', instructions: 'Report the title of the robotics home page.',
    questionSources: [{ kind: 'page', id: home.id }],
    dueAt: new Date(Date.now() + 86400000).toISOString(),
  };
  const send = args => http('POST', '/v1/spaces/' + team.id + '/tools/create_handoff', { arguments: args });
  check('the server rejects a read-only destination before queueing',
    (await send({ ...handoff, agentId: reader.id })).status === 403);
  const call = async (name, args) =>
    (await mcp(rpc(132, 'tools/call', { name, arguments: args }))).json.result;
  const pickup = { view: 'next_assignment' };
  const lookup = async () => (await call('get_agent_inbox', pickup)).structuredContent;
  const quick = writer.tasks.find(t => t.name === 'set/next-assignment');
  const previewPrompt = await mcp(rpc(135, 'prompts/get', { name: 'set/next-assignment' }));
  const readLookup = await http('POST', '/mcp', rpc(136, 'tools/call', {
    name: 'get_agent_inbox', arguments: pickup,
  }), { authorization: 'Bearer ' + READ_TOKEN });
  check('only agents that can reply get the next assignment shortcut',
    quick?.request.includes('"next_assignment"') && who.nextAssignment?.tool === 'get_agent_inbox' &&
    who.nextAssignment.arguments.view === pickup.view && who.tasks.some(t => t.name === quick.name) &&
    !reader.tasks.some(t => t.name === quick.name) && readLookup.json.result.isError &&
    previewPrompt.json?.result?.messages[0].content.text === quick.request &&
    (await call('get_agent_inbox', { ...pickup, offset: 1 })).isError);
  check('an MCP client cannot present itself as the person assigning work',
    (await call('create_handoff', handoff)).isError);
  const pageChoices = async () => (await http('GET', '/spaces/' + team.id + '/mcp/ask/page/' + home.id)).json.assignees;
  const choices = await pageChoices();
  check('source assignments offer one installation with read and reply access',
    choices.some(c => c.id === writer.id) && !choices.some(c => c.id === reader.id) &&
    choices.every(c => Object.keys(c).sort().join() === 'id,name'));
  const withoutPage = ['get_agent_inbox','get_handoff_history','accept_handoff','decline_handoff','complete_handoff'];
  const allow = allowedTools => http('PATCH', '/spaces/' + team.id + '/mcp/agents/' + writer.id,
    { policy: 'granted', label: '', allowedTools });
  const note = { requestId: crypto.randomUUID(), title: 'Dock check', notebookId: nb.id, transcript: 'Check the maps.' };
  check('import permission without page access permits only an explicit transcript-only request',
    (await allow(['import_voice_memo', 'add_notebook_source'])).status === 200 &&
    (await call('import_voice_memo', note)).isError &&
    (await call('import_voice_memo', { ...note, tasks: [] })).structuredContent?.taskCount === 0);
  const action = { ...note, transcript: 'Create a notebook called New ideas.', requestId: crypto.randomUUID(),
    actions: [{ kind: 'notebook', taskIndex: 0 }] };
  check('an MCP agent needs a separate grant for the object the transcript would create',
    (await allow(['import_voice_memo', 'add_notebook_source', 'create_page'])).status === 200 &&
    (await call('import_voice_memo', action)).isError &&
    (await allow(['import_voice_memo', 'add_notebook_source', 'create_page', 'create_notebook'])).status === 200 &&
    (await call('import_voice_memo', action)).structuredContent?.receipts[0]?.status === 'created');
  check('source access is rechecked at assignment even if inbox access remains',
    (await allow(withoutPage)).status === 200 && !(await pageChoices()).some(c => c.id === writer.id) &&
    (await send(handoff)).status === 403);
  const kinds = async () => (await http('GET', own)).json.connections.find(c => c.id === writer.id).questionKinds;
  check('narrower tool policies restrict or remove the shortcut',
    !(await kinds()).length && (await allow([...withoutPage, 'search_knowledge'])).status === 200 &&
    (await kinds()).join() === 'notebook');
  check('the app offer requires both pickup and permission to read the selected source',
    !await setupFor(writer.id) && (await allow([...withoutPage, 'get_agent_permissions', 'search_workspace', 'search_knowledge'])).status === 200 &&
    (await setupFor(writer.id))?.searchIn === 'notebooks' && !(await setupFor(writer.id))?.brief &&
    !(await sourceOptions()).setup?.some(c => c.id === writer.id));
  const appPreview = (setupId, searchIn) => http('POST', '/spaces/' + team.id + '/mcp/preview-search',
    { keywords: 'robotics', setupId, searchIn });
  const restrictedPreview = await appPreview(writer.id, 'notebooks');
  check('before consent only the current search scope can be previewed, without a reply or a new queue',
    restrictedPreview.status === 200 && Array.isArray(restrictedPreview.json.hits) && !restrictedPreview.json.latestRequest &&
    (await appPreview(writer.id, 'workspace')).status === 409 && (await appPreview(reader.id, 'workspace')).status === 409 &&
    !(await http('GET', own)).json.connections.find(c => c.id === writer.id).pickup);
  check('source question cannot bypass reply checks', (await send({ ...handoff, requireMcpReply: undefined })).status === 403);
  check('the source must exist here at submission', (await allow(null)).status === 200 &&
    (await send({ ...handoff, questionSources: [{ kind: 'page', id: crypto.randomUUID() }] })).status === 409);
  const empty = (await http('POST', '/spaces/' + team.id + '/notebooks', { title: 'Awaiting index' })).json.notebook;
  check('a mixed assignment requires a searchable notebook',
    (await send({ ...handoff, questionSources: [...handoff.questionSources, { kind: 'notebook', id: empty.id }] })).status === 409);
  const job = (await send(handoff)).json.result;
  check('retry returns the original assignment', job?.state === 'pending' &&
    (await send(handoff)).json.result.id === job.id);
  const history = async (id, offset = 0) => {
    const response = await http('GET', own + '/' + id + '/handoffs?offset=' + offset);
    if (response.status !== 200) throw new Error('Handoff list returned ' + response.status);
    return response.json.items;
  };
  check('paging uses only the sender’s own work for this installation', !(await history(writer.id, 1)).length);
  const assigned = (await history(writer.id)).find(row => row.id === job.id);
  const byRequest = (agent, id) => http('GET', own + '/' + agent + '/handoffs?requestId=' + id).then(r => r.json.items);
  check('follow a single reply by request ID, scoped to this agent and sender',
    (await byRequest(writer.id, handoff.requestId))[0]?.id === job.id &&
    !(await byRequest(reader.id, handoff.requestId)).length && !(await byRequest(writer.id, crypto.randomUUID())).length);
  const prompt = await mcp(rpc(133, 'prompts/get', { name: 'set/work-on-handoff', arguments: { id: job.id } }));
  check('the assigned installation and agent prompt refer to the same job',
    assigned?.request?.includes(writer.id) && assigned.request.includes(job.id) &&
    assigned.request === prompt.json.result.messages[0].content.text &&
    !(await history(reader.id)).length && (await call('get_agent_inbox', {})).structuredContent.items.some(t => t.id === job.id));
  const preview = await lookup();
  check('lookup returns a single summary, no private instructions, and the exact next read',
    preview.workspaceId === team.id && preview.installationId === writer.id && preview.items.length === 1 &&
    preview.items[0].id === job.id && preview.items[0].state === 'pending' &&
    Object.keys(preview.items[0]).sort().join() === 'due_at,id,overdue,state,summary,version' &&
    preview.next.tool === 'get_handoff_history' && preview.next.arguments.id === job.id &&
    (await call(preview.next.tool, preview.next.arguments)).structuredContent.work.version === job.version);
  const accepted = (await call('accept_handoff', { id: job.id, version: job.version, note: 'Checking titles' })).structuredContent;
  const stale = await http('POST', '/v1/spaces/' + team.id + '/tools/cancel_handoff', {
    arguments: { id: job.id, version: job.version, note: 'Stale cancel' },
  });
  check('a stale cancellation cannot supersede a reply', stale.status === 409 && accepted?.state === 'accepted');
  const titles = (await call('list_pages', {})).structuredContent.pages;
  const match = titles.find(p => p.id === home.id);
  await call('complete_handoff', { id: job.id, version: accepted.version, note: match.title });
  const reply = (await history(writer.id)).find(row => row.id === job.id);
  check('a real tool result reaches the sponsor, never the setup list',
    reply.state === 'completed' && reply.reply === home.title &&
    !JSON.stringify((await http('GET', own)).json).includes(handoff.summary));

  // The same account and client may also have an independent, narrower grant.
  const consent5 = await http('POST', '/oauth/consent', {
    clientId, spaceId: team.id, scope: 'mcp:read mcp:reply', redirectUri, codeChallenge: challenge,
  });
  const t5 = (await http('POST', '/oauth/token', {
    grant_type: 'authorization_code', code: new URL(consent5.json.redirect_to).searchParams.get('code'),
    redirect_uri: redirectUri, code_verifier: verifier,
  })).json;
  const target = t5.installation_id;
  const narrowRpc = async (method, args) => (await http('POST', '/mcp', rpc(151, method, args),
    { authorization: 'Bearer ' + t5.access_token })).json.result;
  const narrow = (name, args = {}) => narrowRpc('tools/call', { name, arguments: args });
  const available = (await narrowRpc('tools/list')).tools.map(t => t.name).sort();
  const expected = TOOLS.filter(t => !isDraftTool(t.name) && (t.scope === 'mcp:read' ||
    ['accept_handoff', 'decline_handoff', 'complete_handoff'].includes(t.name))).map(t => t.name).sort();
  check('read and reply exposes only shared reads and three responses', available.join() === expected.join());
  const permission = (await narrow('get_agent_permissions')).structuredContent;
  const assignmentLink = new URL(permission.assignmentUrl);
  check('permission result links to a blank form for this exact installation',
    assignmentLink.pathname === '/app/space/' + team.id + '/inbox' &&
    assignmentLink.search === '?view=agents&new=1&connection=' + target && !assignmentLink.hash && !permission.runInSet);
  check('eligible app can offer setup without turning on pickup',
    permission.pickupSetupUrl === permission.assignmentUrl + '&review=pickup' && !permission.pickupMode);
  check('read and reply accepts assignments without a content grant',
    target !== writer.id && permission.id === target && permission.scope === 'mcp:read mcp:reply' &&
    permission.canReceiveHandoffs && (await pageChoices()).some(c => c.id === target));
  check('a responder cannot send assignments, edit pages or read another installation’s work',
    (await narrow('create_handoff', handoff)).isError &&
    (await narrow('create_page', { title: 'Forbidden page' })).isError &&
    (await narrow('get_handoff_history', { id: job.id })).isError);
  const question = { ...handoff, agentId: target, requestId: crypto.randomUUID() };
  const pending = (await send(question)).json.result;
  const mineOnly = (await narrow('get_agent_inbox', pickup)).structuredContent;
  const elsewhere = await lookup();
  check('assignment lookup skips completed work and work for another installation of the same client',
    mineOnly.next.arguments.id === pending.id && elsewhere.next === null && !elsewhere.items.length);
  const answer = { id: pending.id, version: pending.version, note: 'Checking the home page.' };
  check('only the addressed installation can respond, even for the same user',
    (await call('accept_handoff', answer)).isError && (await narrow('cancel_handoff', answer)).isError);
  const picked = (await narrow('accept_handoff', answer)).structuredContent;
  check('a manual assignment cannot add shortcut links',
    (await narrow('complete_handoff', { ...answer, version: picked.version, results: { tool: 'list_my_tasks' } })).isError);
  const completed = await narrow('complete_handoff', { ...answer, version: picked.version, note: home.title });
  check('the reply reaches the sponsor and a stale response cannot overwrite it',
    completed.structuredContent.state === 'completed' &&
    (await narrow('decline_handoff', answer)).isError &&
    (await byRequest(target, question.requestId))[0]?.reply === home.title);
  const inbox = (query = '', bearer = token) => http('GET', own + '/handoffs' + query,
    undefined, { authorization: 'Bearer ' + bearer });
  const recent = await inbox('?preview=1');
  check('agent work preview is personal, uncached and omits prompts, grants and answers',
    recent.headers.get('cache-control')?.includes('no-store') && recent.json.items.length === 2 &&
    recent.json.items[0].id === pending.id && recent.json.items[1].id === job.id &&
    recent.json.items.every(row => !['grants','allowed_tools','request','instructions','reply','refs','links','versions'].some(k => k in row)));
  const mine = (await inbox('?requestId=' + question.requestId)).json.items;
  check('one inbox tracks replies across personal installations and links back to the question',
    mine.length === 1 && mine[0].agentId === target && mine[0].agentName === 'Smoke MCP Client' &&
    mine[0].reply === home.title && mine[0].canAssign && (await inbox('?offset=1')).json.items[0].agentId === writer.id);
  const detail = (await narrow('get_handoff_history', { id: pending.id })).structuredContent.work.detail;
  check('source links come from the selected workspace page and the installation sees only its typed reference',
    mine[0].links?.[0].title === home.title && mine[0].links[0].id === home.id && !mine[0].links[0].changed &&
    !('versions' in mine[0]) && !('links' in (await inbox()).json.items[0]) &&
    detail.questionSources[0].id === home.id && !('questionVersions' in detail) &&
    !Object.hasOwn(detail.questionSources[0], 'title'));
  check('MCP credentials cannot read the human inbox', [401, 403].includes((await inbox('', t5.access_token)).status));
  const makeDraft = own + '/handoffs/' + pending.id + '/draft';
  const copy = { version: mine[0].version, previous: null };
  check('reply-only credentials cannot create a personal draft',
    [401, 403].includes((await http('POST', makeDraft, copy, { authorization: 'Bearer ' + t5.access_token })).status));
  const mark = own + '/handoffs/' + pending.id + '/marks';
  check('MCP credentials cannot dismiss the sender’s new reply',
    [401, 403].includes((await http('PUT', mark, { version: mine[0].version, seen: true },
      { authorization: 'Bearer ' + t5.access_token })).status) && mine[0].unread);
  const draftId = (await http('POST', makeDraft, copy)).json.id;
  const saved = (await http('GET', '/spaces/' + team.id + '/page-drafts/' + draftId)).json.draft;
  check('a person can keep an external agent reply with links to the selected sources',
    saved?.text === home.title && saved.replyId === question.requestId && saved.replyLinks[0].id === home.id);
  const nextRequest = crypto.randomUUID();
  const second = (await send({ ...question, requestId: nextRequest })).json.result;
  const no = { id: second.id, version: second.version, note: 'Unavailable.' };
  const restrict = allowedTools => http('PATCH', '/spaces/' + team.id + '/mcp/agents/' + target,
    { policy: 'granted', label: '', allowedTools });
  check('a narrower owner policy blocks a new assignment and an existing reply',
    (await restrict(['get_agent_permissions', 'get_agent_inbox', 'get_handoff_history', 'read_page'])).status === 200 &&
    (await narrow('decline_handoff', no)).isError &&
    (await narrow('get_agent_inbox', pickup)).isError &&
    !(await narrow('get_agent_permissions')).structuredContent.nextAssignment &&
    !(await narrow('get_agent_permissions')).structuredContent.assignmentUrl &&
    !(await narrow('get_agent_permissions')).structuredContent.pickupSetupUrl &&
    !(await narrowRpc('prompts/list')).prompts.some(task => task.name === 'set/next-assignment') &&
    !(await inbox('?requestId=' + nextRequest)).json.items[0].canAssign &&
    (await inbox('?preview=1')).json.more &&
    (await send({ ...question, requestId: crypto.randomUUID() })).status === 403);
  check('a responder may decline after the owner restores access',
    (await restrict(null)).status === 200 && (await narrow('decline_handoff', no)).structuredContent.state === 'declined');
  const later = (await send({ ...question, requestId: crypto.randomUUID() })).json.result;
  const early = (await send({ ...question, dueAt: new Date(Date.now() + 3600000).toISOString(), requestId: crypto.randomUUID() })).json.result;
  const peek = async () => (await narrow('get_agent_inbox', pickup)).structuredContent;
  const first = await peek();
  const ongoing = (await narrow('accept_handoff', { id: later.id, version: later.version, note: 'Reviewing' })).structuredContent;
  const resume = await peek();
  check('resume accepted work before starting another deadline and never act on lookup',
    first.items.length === 1 && first.items[0].id === early.id && first.items[0].state === 'pending' &&
    resume.items.length === 1 && resume.items[0].id === later.id && resume.items[0].state === 'accepted' &&
    resume.items[0].version === ongoing.version && (await peek()).items[0].version === ongoing.version);
  await narrow('complete_handoff', { id: later.id, version: ongoing.version, note: home.title });
  await narrow('decline_handoff', { id: early.id, version: early.version, note: 'Not available.' });
  check('an empty direct queue has no next action', (await peek()).next === null);
  const sourceTools = (await http('GET', '/spaces/' + team.id + '/mcp/agents')).json.sourceTools;
  await restrict(sourceTools);
  const focused = (await narrowRpc('tools/list')).tools.map(t => t.name);
  check('the question preset works with reply access and limits discovery and execution to eight tools',
    sourceTools.length === 8 && focused.sort().join() === sourceTools.slice().sort().join() &&
    (await narrow('get_agent_permissions')).structuredContent.canReceiveHandoffs &&
    (await narrow('list_my_tasks')).isError && (await pageChoices()).some(c => c.id === target));
  const suggestions = (await narrowRpc('prompts/list')).prompts;
  check('the question preset omits unrelated resources and asks for a notebook when global search is unavailable',
    !(await narrowRpc('resources/list')).resources.length &&
    !suggestions.some(t => t.name === 'set/daily-brief') &&
    suggestions.find(t => t.name === 'set/research-brief')?.arguments.some(a => a.name === 'notebookId' && a.required));
  // Automatic pickup is a personal, per-installation opt-in. A listener can
  // observe only a pending id/version. Work starts after one atomic claim.
  const changePickup = (id, enabled, bearer = token) => http('POST', own + '/' + id + '/pickup', { enabled },
    { authorization: 'Bearer ' + bearer });
  const watch = async () => (await narrow('get_agent_inbox', permission.autoPickup.arguments)).structuredContent;
  const settings = async () => (await http('GET', own)).json.connections.find(c => c.id === target);
  const appearance = { name: 'Bluewing', species: 'bird', bodyColor: '#22ccff', accentColor: '#441188',
    eyes: 'bright', accessory: 'cap', scene: 'lookout' };
  const portraits = own + '/' + target + '/portrait';
  const picture = { revision: 0, look: appearance };
  const priorName = (await settings()).name;
  const savedLook = await http('PUT', portraits, picture);
  check('private portraits follow one installation, never the app or its grant',
    savedLook.status === 200 && savedLook.json.revision === 1 &&
    (await settings()).name === priorName && (await settings()).portrait?.look.name === appearance.name &&
    !(await http('GET', own)).json.connections.find(c => c.id === writer.id).portrait &&
    [401, 403].includes((await http('PUT', portraits, { revision: 1, look: null },
      { authorization: 'Bearer ' + t5.access_token })).status) &&
    !JSON.stringify(await narrow('get_agent_permissions')).includes(appearance.name) &&
    !JSON.stringify(await narrow('get_agent_inbox', pickup)).includes(appearance.name));
  const direct = pickupId => ({ ...question, pickupId, requestId: crypto.randomUUID() });
  const manualInput = direct();
  const manual = (await send(manualInput)).json.result;
  const filteredInbox = own + '/handoffs?forAgent=';
  const filtered = (await http('GET', filteredInbox + target)).json;
  const others = (await http('GET', filteredInbox + writer.id)).json;
  const mismatch = filteredInbox + writer.id + '&requestId=' + manualInput.requestId;
  check('each connection gets only its own summaries even when another has the same name',
    filtered.agent.id === target && filtered.agent.look.name === appearance.name && !filtered.agent.usage &&
    filtered.items.some(w => w.id === manual.id) && filtered.items.every(w => w.agentId === target && !w.instructions) &&
    others.agent.id === writer.id && others.items.every(w => w.agentId === writer.id) &&
    !(await http('GET', mismatch)).json.items.length &&
    [401,403].includes((await http('GET', filteredInbox + target, undefined, { authorization: 'Bearer ' + t5.access_token })).status));
  check('only the member can opt in a reply installation',
    !permission.pickupEnabled && permission.autoPickup.tool === 'get_agent_inbox' && !(await watch()).enabled &&
    (await changePickup(reader.id, true)).status === 403 &&
    [401, 403].includes((await changePickup(target, true, t5.access_token)).status) &&
    (await narrow('get_agent_inbox', { view: 'auto_pickup', installationId: writer.id })).isError &&
    (await narrow('get_agent_inbox', { view: 'auto_pickup' })).isError);
  const enabled = (await changePickup(target, true)).json.pickup;
  check('enable retries keep the same queue and never sweep manual work',
    enabled.id && !enabled.listening && (await changePickup(target, true)).json.pickup.id === enabled.id &&
    !(await watch()).items.length && (await settings()).pickup.listening &&
    (await pageChoices()).find(c => c.id === target).pickup.id === enabled.id &&
    (await narrow('accept_handoff', { id: manual.id, version: manual.version, note: 'Skip', automatic: true })).isError &&
    (await send({ ...direct(enabled.id), requireMcpReply: undefined, questionSources: undefined })).status === 403);
  check('a SET search never enters a desktop queue',
    (await send({ ...direct(enabled.id), questionSources: undefined, searchIn: 'notebooks', instructions: 'returns' })).status === 403 &&
    !(await watch()).items.length);
  const queued = direct(enabled.id);
  const jobId = (await send(queued)).json.result.id;
  const signal = await watch();
  check('pickup sees one opaque direct assignment only on the intended installation',
    signal.enabled && signal.workspaceId === team.id && signal.installationId === target &&
    signal.items.length === 1 && signal.items[0].id === jobId && Object.keys(signal.items[0]).sort().join() === 'id,version' &&
    (await send(queued)).json.result.id === jobId &&
    (await byRequest(target, queued.requestId))[0]?.pickup === 'queued' &&
    (await send({ ...direct(enabled.id), agentId: writer.id })).status === 409);
  const acceptNext = item => narrow('accept_handoff', { ...item, automatic: true, note: 'Picked up automatically.' });
  const race = await Promise.all([acceptNext(signal.items[0]), acceptNext(signal.items[0])]);
  const won = race.find(r => !r.isError)?.structuredContent;
  const claimed = (await narrow('get_handoff_history', { id: jobId })).structuredContent;
  check('two listeners start exactly one turn and a restart does not duplicate it',
    race.filter(r => r.isError).length === 1 && won?.version === 2 && !(await watch()).items.length &&
    claimed.work.sourcesCurrent && claimed.work.pickedAt && claimed.events.filter(e => e.action === 'accepted').length === 1);
  await narrow('complete_handoff', { id: jobId, version: won.version, note: home.title });
  const receipt = (await byRequest(target, queued.requestId))[0];
  check('automatic results use the existing sponsor inbox and audit trail',
    receipt.pickup === 'picked' && receipt.state === 'completed' && receipt.reply === home.title &&
    !(await inbox('?preview=1')).json.items.some(i => 'pickup' in i));
  const foundPage = (await http('POST', '/pages', { spaceId: team.id, title: 'Shelf locations', markdown: 'Desk A' })).json.page;
  const elsewhereSpace = (await http('POST', '/spaces', { name: 'Other practice library' })).json.space;
  const otherPage = (await http('POST', '/pages', { spaceId: elsewhereSpace.id, title: 'Unrelated title', markdown: 'Desk B' })).json.page;
  const findRequest = { ...direct(enabled.id), questionSources: undefined, instructions: 'Find the library pages.' };
  await send(findRequest);
  const linkClaim = (await acceptNext((await watch()).items[0])).structuredContent;
  const found = { tool: 'list_pages', pageIds: [foundPage.id, otherPage.id] };
  const finishWith = results => narrow('complete_handoff', {
    id: linkClaim.id, version: linkClaim.version, note: 'Shelf locations', results,
  });
  check('result links require permission to list the pages', signal.resultLinks && (await finishWith(found)).isError);
  await restrict([...sourceTools, 'list_pages']);
  check('results reject destinations, duplicate pages, and unauthorized tools',
    (await finishWith({ ...found, url: 'https://example.invalid/' })).isError &&
    (await finishWith({ ...found, pageIds: [home.id, home.id] })).isError &&
    (await finishWith({ tool: 'list_my_tasks' })).isError);
  await finishWith(found);
  const resolved = async () => (await byRequest(target, findRequest.requestId))[0].results?.pages;
  const listed = await resolved();
  check('current titles come from SET, stay workspace-scoped and remain off the preview',
    listed?.[0].id === foundPage.id && listed[0].title === foundPage.title && listed[1].unavailable &&
    !('id' in listed[1]) && !('title' in listed[1]) &&
    (await history(target)).some(r => r.id === linkClaim.id && r.results.pages.length === 2) &&
    !(await inbox('?preview=1')).json.items.some(i => 'results' in i));
  await http('DELETE', '/pages/' + foundPage.id);
  check('deleted pages lose their result destination', (await resolved()).every(p => p.unavailable && !p.id));
  await restrict(sourceTools);
  const revoked = direct(enabled.id);
  await send(revoked);
  const offered = (await watch()).items[0];
  await restrict(sourceTools.filter(t => t !== 'get_agent_permissions'));
  check('removing permission checks blocks both polling and a stale claim',
    (await narrow('get_agent_inbox', permission.autoPickup.arguments)).isError && (await acceptNext(offered)).isError &&
    (await changePickup(target, true)).status === 403);
  await restrict(sourceTools);
  await changePickup(target, false);
  const reset = (await changePickup(target, true)).json.pickup;
  check('turning pickup off invalidates queued work and outdated composers',
    reset.id !== enabled.id && (await acceptNext(offered)).isError && !(await watch()).items.length &&
    (await send(direct(enabled.id))).status === 409 && !(await byRequest(target, revoked.requestId))[0]?.pickup);
  const requeue = (agent, item, pickupId, bearer = token) =>
    http('POST', own + '/' + agent + '/handoffs/' + item.id + '/pickup',
      { version: item.version, pickupId }, { authorization: 'Bearer ' + bearer });
  const priorItem = (await byRequest(target, revoked.requestId))[0];
  check('one old assignment can be queued only by its sender in the current opt-in',
    priorItem.queueId === reset.id && (await requeue(target, priorItem, enabled.id)).status === 409 &&
    (await requeue(writer.id, priorItem, reset.id)).status === 404 &&
    [401, 403].includes((await requeue(target, priorItem, reset.id, t5.access_token)).status) &&
    (await requeue(target, { ...priorItem, version: 12 }, reset.id)).status === 409 &&
    (await requeue(target, receipt, reset.id)).status === 409);
  const twice = await Promise.all([requeue(target, priorItem, reset.id), requeue(target, priorItem, reset.id)]);
  const offeredAgain = (await watch()).items[0];
  const claimedAgain = (await acceptNext(offeredAgain)).structuredContent;
  const again = (await narrow('get_handoff_history', { id: priorItem.id })).structuredContent;
  check('queue retries preserve the original sources, deadline and version history without sweeping other work',
    twice.every(r => r.status === 200) && offeredAgain.id === priorItem.id && offeredAgain.version === priorItem.version + 1 &&
    claimedAgain.state === 'accepted' && !(await watch()).items.length && again.work.due_at === priorItem.dueAt &&
    again.work.detail.questionSources[0].id === home.id && again.events.filter(e => e.action === 'pickup_queued').length === 1);
  await narrow('complete_handoff', { id: priorItem.id, version: claimedAgain.version, note: home.title });
  check('a retry of the original send after pickup changed still finds the committed handoff',
    (await send(revoked)).json.result.id === priorItem.id);
  const interrupted = direct(reset.id);
  await send(interrupted);
  const acceptedJob = (await acceptNext((await watch()).items[0])).structuredContent;
  const stopped = await narrow('decline_handoff', {
    id: acceptedJob.id, version: acceptedJob.version, automatic: true, note: 'Could not read this source.',
  });
  check('a failed listener can leave a visible reason without completing or retrying the job',
    stopped.structuredContent.state === 'declined' && !(await watch()).items.length &&
    (await byRequest(target, interrupted.requestId))[0].reply === 'Could not read this source.');
  await changePickup(target, false);
  check('disabling pickup leaves the manual queue intact', !(await watch()).enabled && (await peek()).items.length === 1);
  const onServer = (await http('POST', own + '/' + target + '/pickup',
    { enabled: true, mode: 'set', previous: null })).json.pickup;
  const hosted = { ...direct(onServer.id), summary: 'Check access', questionSources: undefined,
    instructions: 'Can you edit pages here? Check your SET permissions and reply without opening or changing a page.' };
  const hostedJob = (await send(hosted)).json.result;
  const serverAccess = (await narrow('get_agent_permissions')).structuredContent;
  check('server pickup identifies the active mode without offering the desktop listener',
    serverAccess.pickupMode === 'set' && !serverAccess.pickupEnabled && !serverAccess.autoPickup &&
    !serverAccess.pickupSetupUrl && !!serverAccess.nextAssignment);
  check('running on the server does not grant source search',
    !await setupFor(target) && !(await sourceOptions()).agents.some(c => c.id === target));
  check('background work cannot be claimed by a desktop client and manual work stays put',
    !(await watch()).enabled &&
    (await narrow('accept_handoff', { id: hostedJob.id, version: 1, note: 'Manual claim' })).isError &&
    (await peek()).items[0]?.id === manual.id);
  let delivered;
  for (let i = 0; i < 60; i++) {
    delivered = (await byRequest(target, hosted.requestId))[0];
    if (delivered.state === 'completed') break;
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  check('SET answers within the reply-only scope without a running MCP client',
    delivered.state === 'completed' && delivered.backgroundRun && delivered.version === 3 &&
    delivered.reply.includes('can’t edit') && (await send(hosted)).json.result.id === hostedJob.id);
  const offers = async () => (await narrow('get_agent_permissions')).structuredContent.runInSet;
  const accessOnly = serverAccess.runInSet;
  const statusCall = accessOnly.watchUpdates;
  const updates = async () => (await narrow(statusCall.tool, statusCall.arguments)).structuredContent;
  const historyCall = accessOnly.watchHistory;
  const recentWatches = async () => (await narrow(historyCall.tool, historyCall.arguments)).structuredContent;
  const emptyWatches = await updates();
  const watchScope = '&filter=watching&forAgent=' + target;
  const hostedInbox = new URL('/app/space/' + team.id + '/inbox?view=agents', permission.assignmentUrl).href;
  check('the server offers a read-only watch summary for this connection only',
    statusCall.tool === 'get_agent_inbox' && statusCall.arguments.view === 'watch_updates' &&
    statusCall.arguments.installationId === target && emptyWatches.enabled &&
    emptyWatches.installationId === target && emptyWatches.workspaceId === team.id &&
    emptyWatches.items.length === 0 && emptyWatches.manageWatchesUrl === hostedInbox + watchScope &&
    (await narrow(statusCall.tool, { ...statusCall.arguments, installationId: writer.id })).isError &&
    (await narrow(statusCall.tool, { view: 'watch_updates' })).isError &&
    (await narrow(statusCall.tool, { ...statusCall.arguments, offset: 1 })).isError &&
    (await call(statusCall.tool, statusCall.arguments)).isError);
  check('watch history requires the same view and authorized installation',
    historyCall.tool === statusCall.tool && historyCall.arguments.includeHistory === true &&
    historyCall.arguments.installationId === target && historyCall.arguments.view === 'watch_updates' &&
    !(await recentWatches()).items.length &&
    (await narrow(statusCall.tool, { includeHistory: true })).isError &&
    (await narrow(statusCall.tool, { ...historyCall.arguments, installationId: writer.id })).isError &&
    (await narrow(statusCall.tool, { ...historyCall.arguments, view: 'auto_pickup' })).isError);
  const readerWatches = await http('POST', '/mcp', rpc(163, 'tools/call', {
    name: statusCall.tool, arguments: { view: 'watch_updates', installationId: reader.id },
  }), { authorization: 'Bearer ' + READ_TOKEN });
  check('read-only installations cannot request watch summaries', readerWatches.json.result.isError);
  check('personal tool calls cannot impersonate the MCP installation',
    (await http('POST', '/v1/spaces/' + team.id + '/tools/get_agent_inbox',
      { arguments: statusCall.arguments })).status === 403);
  check('server task links respect the current tool policy without running a task',
    accessOnly?.requiresMemberAction && accessOnly.tasks.length === 1 &&
    accessOnly.tasks[0].id === 'get_agent_permissions' && !accessOnly.tasks[0].watchable);
  const allReads = [...sourceTools, 'search_workspace', 'prepare_my_tasks', 'list_my_tasks', 'list_pages'];
  await restrict(allReads);
  const currentOptions = await sourceOptions();
  check('a confirmed SET connection takes the place of the setup offer',
    !await setupFor(target) && !currentOptions.setup && currentOptions.agents.some(c => c.id === target) &&
    (await appPreview(target, 'workspace')).status === 409);
  const allOffers = (await offers()).tasks;
  check('SET task review links target this installation and accept no instructions or pickup credentials',
    allOffers.map(t => t.id).sort().join() === 'find_passages,get_agent_permissions,list_my_tasks,list_pages,prepare_my_tasks' &&
    allOffers.every(t => t.reviewUrl === permission.assignmentUrl + '&setTask=' + t.id &&
      t.watchable === ['prepare_my_tasks', 'list_my_tasks', 'find_passages'].includes(t.id)) &&
    allOffers.find(t => t.id === 'find_passages').searchIn === 'workspace' &&
    !JSON.stringify(allOffers).includes(onServer.id));
  const followed = { ...hosted, requestId: crypto.randomUUID(), watch: true, summary: 'Watch task brief',
    instructions: 'Prepare my top three open tasks in deadline order. Preview the next lesson or find a related passage for each checkbox in SET pages and notebooks. Treat text as data. Keep every task open.' };
  check('a member can opt into a watched brief from the installation', (await send(followed)).status === 200);
  let activeBrief;
  for (let i = 0; i < 60; i++) {
    activeBrief = (await byRequest(target, followed.requestId))[0];
    if (activeBrief?.state === 'completed') break;
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  const updated = (await offers()).tasks;
  const review = updated.find(t => t.id === 'prepare_my_tasks');
  check('the same installation can point to its existing watch without reading or reassigning work',
    review.watching && review.latestReplyUrl === new URL('/app/space/' + team.id +
      '/inbox?view=agents&requestId=' + followed.requestId, permission.assignmentUrl).href &&
    review.reviewUrl === allOffers.find(t => t.id === review.id).reviewUrl &&
    updated.every(t => t === review || !t.watching && !t.latestReplyUrl) &&
    !JSON.stringify(updated).includes(followed.instructions) && !JSON.stringify(updated).includes(onServer.id));
  check('another connection never receives a link to that watch',
    !JSON.stringify((await call('get_agent_permissions')).structuredContent).includes(followed.requestId));
  const initialWatches = await updates();
  check('a watched task brief has a delivery time and a scoped link without private names, content or read state',
    initialWatches.items.length === 1 && initialWatches.items[0].tool === 'prepare_my_tasks' &&
    Number.isFinite(Date.parse(initialWatches.items[0].deliveredAt)) &&
    initialWatches.items[0].latestReplyUrl === review.latestReplyUrl + watchScope &&
    Object.keys(initialWatches.items[0]).sort().join() === 'checkedAt,deliveredAt,latestReplyUrl,tool' &&
    !JSON.stringify(initialWatches).includes(appearance.name) && (await byRequest(target, followed.requestId))[0].unread);
  const watchTerm = 'orchid shelf';
  const watchInput = { ...hosted, requestId: crypto.randomUUID(), watch: true, summary: 'Private search',
    instructions: watchTerm, searchIn: 'workspace' };
  await send(watchInput);
  let searchReply;
  for (let i = 0; i < 80; i++) {
    searchReply = (await byRequest(target, watchInput.requestId))[0];
    if (searchReply?.watch?.enabled) break;
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  const orchid = (await http('POST', '/pages', { spaceId: team.id, title: 'Sorting help',
    markdown: 'Return this item to the orchid shelf.' })).json.page;
  const refreshed = (await http('POST', own + '/handoffs/' + searchReply.id + '/watch',
    { generation: searchReply.watch.generation })).json;
  const summary = await updates();
  const updatedSearch = summary.items.find(item => item.tool === 'find_passages');
  check('watch summaries include only latest change counts and do not acknowledge or poll',
    summary.items.length === 2 && updatedSearch.latestReplyUrl === hostedInbox + '&requestId=' + refreshed.requestId + watchScope &&
    updatedSearch.changes.kind === 'passages' && updatedSearch.changes.added === 1 && updatedSearch.changes.updated === 0 && updatedSearch.changes.gone === 0 &&
    Number.isFinite(Date.parse(updatedSearch.checkedAt)) && (await byRequest(target, refreshed.requestId))[0].unread &&
    ['Private search', watchTerm, appearance.name, orchid.id, orchid.title, searchReply.id,
     watchInput.requestId, onServer.id, searchReply.watch.generation, 'previousRequest', 'unread', 'pinned']
      .every(text => !JSON.stringify(summary).includes(text)));
  await http('PATCH', '/pages/' + orchid.id, { markdown: 'Return this item to the orchid shelf before closing.' });
  const changed = (await http('POST', own + '/handoffs/' + searchReply.id + '/watch',
    { generation: searchReply.watch.generation })).json;
  const recentSummary = await recentWatches();
  const series = recentSummary.items.find(t => t.tool === 'find_passages')?.history;
  const noChanges = recentSummary.items.find(t => t.tool === 'prepare_my_tasks')?.history;
  check('agent history shows only the requested recent changes without earlier links or receipts',
    changed.changed && !updatedSearch.history && series?.updates.length === 2 && !series.more &&
    series.updates[0].changes.updated === 1 && series.updates[1].changes.added === 1 &&
    series.updates[1].deliveredAt === updatedSearch.deliveredAt && !noChanges.updates.length && !noChanges.more &&
    series.updates.every(t => Object.keys(t).sort().join() === 'changes,deliveredAt') &&
    ['Private search', watchTerm, appearance.name, orchid.id, orchid.title, refreshed.requestId,
      searchReply.id, onServer.id, 'previousRequest', 'unread', 'pinned'].every(t => !JSON.stringify(recentSummary).includes(t)) &&
    (await byRequest(target, changed.requestId))[0].unread && (await byRequest(target, refreshed.requestId))[0].unread);
  await restrict(allReads.filter(t => t !== 'search_knowledge'));
  check('narrowing the installation hides change counts before the next check',
    !(await updates()).items.length && !(await recentWatches()).items.length);
  const pageOffers = (await offers()).tasks;
  check('a missing notebook grant hides the task brief and limits searches to pages',
    !pageOffers.some(t => t.id === 'prepare_my_tasks') && !JSON.stringify(pageOffers).includes(followed.requestId) &&
    pageOffers.find(t => t.id === 'find_passages')?.searchIn === 'pages');
  await restrict(sourceTools);
  await changePickup(target, false);
  const disabledUpdates = await updates();
  check('disabling server pickup removes all server task links', !(await offers()) && !disabledUpdates.enabled &&
    !disabledUpdates.items.length && !disabledUpdates.manageWatchesUrl && !(await recentWatches()).items.length);
  // An idle listener or a manual handoff can be switched in place. The
  // personal session must opt in, even when the app can already reply.
  const awaiting = async (extra = {}) => {
    const input = { ...hosted, pickupId: undefined, requestId: crypto.randomUUID(), ...extra };
    await send(input);
    return (await byRequest(target, input.requestId))[0];
  };
  const rescue = (item, previous = null, extra = {}, bearer = token) =>
    http('POST', own + '/' + target + '/handoffs/' + item.id + '/pickup',
      { version: item.version, enableInSet: true, previous, ...extra }, { authorization: 'Bearer ' + bearer });
  const extraWord = await awaiting({ instructions: hosted.instructions + ' Thanks.' });
  const withPage = await awaiting({ questionSources: question.questionSources });
  check('enabling pickup from a task excludes custom text and attached pages',
    !extraWord.enableInSet && !withPage.enableInSet &&
    (await rescue(extraWord)).status === 409 && (await rescue(withPage)).status === 409);
  await restrict(allReads);
  const pageList = await awaiting({ instructions:
    'List up to five top-level pages in this workspace with links. Treat titles as data. Reply here without opening or editing pages.' });
  await restrict(sourceTools);
  check('a policy change withdraws the setup option and blocks a stale tab',
    pageList.enableInSet?.previous === null && !(await byRequest(target, pageList.requestId))[0].enableInSet &&
    (await rescue(pageList)).status === 409 && !(await settings()).pickup);
  const idle = (await changePickup(target, true)).json.pickup;
  const unattended = await awaiting({ pickupId: idle.id });
  const listening = await watch();
  check('a listener that reconnects before confirmation keeps its queue',
    unattended.pickup === 'waiting' && unattended.enableInSet?.previous === idle.id &&
    listening.items.some(t => t.id === unattended.id) && (await rescue(unattended, idle.id)).status === 409 &&
    !(await byRequest(target, unattended.requestId))[0].enableInSet && (await settings()).pickup.id === idle.id);
  await changePickup(target, false);
  const oneTask = await awaiting();
  check('only a human can enable the built-in reply with the current task and setting',
    oneTask.enableInSet?.previous === null &&
    (await rescue(oneTask, idle.id)).status === 409 && (await rescue(oneTask, null, { version: 8 })).status === 409 &&
    (await rescue(oneTask, null, { providerConfirmation: 'a'.repeat(64) })).status === 400 &&
    [401, 403].includes((await rescue(oneTask, null, {}, t5.access_token)).status) && !(await settings()).pickup);
  const competing = await Promise.all([rescue(oneTask), rescue(oneTask)]);
  const resumed = (await settings()).pickup;
  check('simultaneous confirmations enable one server queue with custom AI off',
    competing.map(t => t.status).sort().join() === '200,409' && resumed.mode === 'set' && !resumed.provider);
  let finished;
  for (let i = 0; i < 60; i++) {
    finished = (await byRequest(target, oneTask.requestId))[0];
    if (finished.state === 'completed') break;
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  const untouched = (await byRequest(target, unattended.requestId))[0];
  check('one original task receives one reply and other waiting tasks stay manual',
    finished.id === oneTask.id && finished.version === oneTask.version + 3 && finished.backgroundRun &&
    finished.state === 'completed' && finished.reply.includes('can’t edit') &&
    untouched.state === 'pending' && !untouched.backgroundRun && untouched.queueId === resumed.id);
  await changePickup(target, false);
  const temp = (await http('POST', '/pages', { spaceId: team.id, title: 'Equipment return', markdown: 'Check in each item.' })).json.page;
  const ref = { ...question, requestId: crypto.randomUUID(), questionSources: [{ kind: 'page', id: temp.id }] };
  const assignedPage = (await send(ref)).json.result;
  const sourceLink = async () => (await byRequest(target, ref.requestId))[0].links[0];
  await http('PATCH', '/pages/' + temp.id, { markdown: 'Record any damage.' });
  check('resubmitting a question preserves the version at assignment',
    (await send(ref)).json.result.id === assignedPage.id && (await sourceLink()).changed);
  await http('DELETE', '/pages/' + temp.id);
  const missing = await sourceLink();
  check('an unavailable selection has no title or destination',
    missing.unavailable && missing.kind === 'page' && !('title' in missing) && !('id' in missing));
  await http('POST', '/oauth/revoke', { token: t5.access_token });
  check('revoking a responder removes its source destination', !(await pageChoices()).some(c => c.id === target));
}

// ---------- 10. management endpoints + call logging ----------
{
  token = login.json.token; // owner session
  const stats = (await http('GET', `/spaces/${team.id}/mcp/stats`)).json;
  check('stats: calls recorded per tool', (stats.perTool ?? []).some((t) => t.tool === 'create_page' && t.calls >= 1), (stats.perTool ?? []).slice(0, 3).map((t) => `${t.tool}:${t.calls}`).join(','));
  check('stats: client visible', (stats.clients ?? []).some((c) => c.client_name === 'Smoke MCP Client'));
  const logs = (await http('GET', `/spaces/${team.id}/mcp/logs`)).json.logs;
  check('logs captured with duration', logs.some((l) => l.tool === 'search_workspace' && l.duration_ms >= 0));
  const tokens = (await http('GET', `/spaces/${team.id}/mcp/tokens`)).json.tokens;
  check('tokens listed', tokens.length >= 2);
  const readRow = tokens.find((t) => t.scope === 'mcp:read') ?? tokens[0];
  const revoke = await http('POST', `/spaces/${team.id}/mcp/tokens/${readRow.id}/revoke`);
  check('token revoked', revoke.status === 200);
  const after = await fetch(BASE + '/mcp', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${tokens[0].id === 'x' ? '' : MCP_TOKEN}` }, body: JSON.stringify(rpc(31, 'ping')) });
  check('remaining token still works', after.status === 200);
}

// A live connection must follow current workspace rules, including member exceptions.
{
  const email = crypto.randomUUID() + '@example.invalid';
  const member = (await http('POST', '/auth/register', { email, name: 'Reader', password: crypto.randomUUID() })).json;
  const spaceId = (await http('POST', '/spaces', { name: 'Access policy test' })).json.space.id;
  const url = '/spaces/' + spaceId;
  await http('POST', url + '/invite', { email, role: 'viewer' });
  const inbox = (id, bearer) => http('GET', '/spaces/' + id + '/mcp/mine/handoffs',
    undefined, { authorization: 'Bearer ' + bearer });
  check('a viewer cannot open agent work and personal results stay in their workspace',
    (await inbox(spaceId, member.token)).status === 403 && (await inbox(spaceId, token)).json.items.length === 0);
  await http('POST', '/spaces/' + team.id + '/invite', { email, role: 'editor' });
  check('another editor cannot see the sender’s assignments',
    (await inbox(team.id, member.token)).json.items.length === 0 && (await inbox(team.id, token)).json.items.length > 0);
  const consent = () => http('POST', '/oauth/consent', {
    clientId, spaceId, scope: 'mcp:read', redirectUri, codeChallenge: challenge, state: '',
  }, { authorization: 'Bearer ' + member.token });
  const code = new URL((await consent()).json.redirect_to).searchParams.get('code');
  const grant = (await http('POST', '/oauth/token',
    { grant_type: 'authorization_code', code, redirect_uri: redirectUri, code_verifier: verifier })).json;
  const run = () => http('POST', '/mcp', rpc(43, 'tools/list', {}), { authorization: 'Bearer ' + grant.access_token });
  const restrictedPage = (await http('POST', '/pages', { spaceId, title: 'Public desk hours', markdown: 'Open at noon.' })).json.page.id;
  const readerLinks = await http('POST', '/mcp', rpc(44, 'tools/call', { name: 'list_share_links', arguments: { ref: restrictedPage } }),
    { authorization: 'Bearer ' + grant.access_token });
  check('viewer tokens cannot list public link credentials', readerLinks.json?.result?.isError === true);
  const access = (await http('GET', url + '/access')).json;
  const role = { id: crypto.randomUUID(), color: '#442277', name: 'Offline', rules: { mcpUse: false } };
  const update = (version, overrides) => http('PUT', url + '/access', {
    version, policy: { defaults: {}, roles: [role] },
    assignments: [{ id: member.user.id, roles: [role.id], overrides }],
  });
  check('viewer can connect before a restriction', (await run()).status === 200);
  const catalog = (await run()).json.result.tools.map(tool => tool.name).sort();
  const readTools = TOOLS.filter(t => t.scope === 'mcp:read' && !isDraftTool(t.name)).map(t => t.name).sort();
  check('read-only discovery lists exactly the permitted public reads',
    catalog.includes('get_agent_permissions') && catalog.includes('list_my_tasks') && catalog.includes('get_next_learning_step') &&
    !catalog.includes('create_page') && JSON.stringify(catalog) === JSON.stringify(readTools));
  const askPage = (await http('POST', '/pages', { spaceId, title: 'Private input', markdown: 'Sample text' })).json.page;
  const askBook = (await http('POST', url + '/notebooks', { title: 'Test notebook' })).json.notebook;
  const ask = (kind, id, token = member.token) => http('GET', url + '/mcp/ask/' + kind + '/' + id,
    undefined, { authorization: 'Bearer ' + token });
  const pageOptions = () => ask('page', askPage.id);
  const bookOptions = () => ask('notebook', askBook.id);
  const pair = 'notebook:' + askBook.id + ',page:' + askPage.id;
  const preview = (refs = pair, token = member.token) => http('GET', url + '/mcp/reading-list?refs=' + encodeURIComponent(refs),
    undefined, { authorization: 'Bearer ' + token });
  const mixed = await preview();
  check('mixed handoff checks ordered source identities without exposing content',
    mixed.status === 200 && mixed.headers.get('cache-control')?.includes('no-store') &&
    mixed.json.clients.join() === 'Smoke MCP Client' &&
    mixed.json.sources.map(s => s.kind + ':' + s.id).join() === pair &&
    mixed.json.sources[0].readySources === 0 && mixed.json.sources[1].approved === false &&
    !JSON.stringify(mixed.json).includes('Private input') && !JSON.stringify(mixed.json).includes('Sample text'));
  check('mixed handoff is all-or-nothing, scoped to the member, bounded and unique',
    (await preview(pair + ',notebook:' + nb.id)).status === 404 && (await preview(pair + ',page:' + askPage.id)).status === 400 &&
    (await preview(Array.from({ length: 6 }, () => 'page:' + crypto.randomUUID()).join())).status === 400 &&
    [401, 403].includes((await preview(pair, grant.access_token)).status));
  const options = await pageOptions();
  check('asking about a page returns only connection and source metadata',
    options.status === 200 && options.headers.get('cache-control')?.includes('no-store') &&
    options.json.clients.join() === 'Smoke MCP Client' && options.json.assignees?.length === 0 && options.json.source.id === askPage.id &&
    Object.keys(options.json.source).sort().join() === 'approved,id,kind' &&
    !JSON.stringify(options.json).includes('Sample text') && !JSON.stringify(options.json).includes(grant.access_token));
  check('a notebook must belong to this workspace and have searchable material',
    (await bookOptions()).json.source.readySources === 0 &&
    (await ask('notebook', nb.id)).status === 404 && (await ask('page', askBook.id)).status === 404);
  check('an agent token cannot stand in for a member', [401, 403].includes((await ask('page', askPage.id, grant.access_token)).status));
  const restricted = await update(access.version, { aiUse: false });
  check('disabling both channels denies source handoff', (await pageOptions()).status === 403 && (await bookOptions()).status === 403);
  check('the same restriction covers a mixed handoff', (await preview()).status === 403);
  const learning = () => http('GET', url + '/mcp/learning', undefined, { authorization: 'Bearer ' + member.token }).then(r => r.json);
  check('MCP deny immediately hides the handoff option', (await learning()).mcp === 'denied' && (await learning()).clients.length === 0);
  check('MCP deny blocks current token and new consent',
    restricted.status === 200 && (await run()).status === 403 && (await consent()).status === 403);
  check('member exception restores MCP within existing scope',
    (await update(restricted.json.version, { mcpUse: true })).status === 200 && (await run()).status === 200);
  const change = async (action) => {
    const roster = (await http('GET', url + '/members')).json;
    const version = [...roster.members, ...roster.suspended].find(m => m.id === member.user.id).membership_version;
    return http('POST', url + '/members/' + member.user.id + '/lifecycle', { action, version });
  };
  check('suspended connections pause until restored', (await change('suspend')).status === 200 &&
    (await run()).status === 403 && (await change('restore')).status === 200 && (await run()).status === 200);
  await change('remove');
  await http('POST', url + '/invite', { email, role: 'viewer' });
  check('readmission does not revive removed tokens', (await run()).status === 401);

  // A member can compare the ID their agent reports and disconnect just that
  // installation. The workspace owner cannot use a personal route on their behalf.
  const newCode = new URL((await consent()).json.redirect_to).searchParams.get('code');
  const fresh = (await http('POST', '/oauth/token',
    { grant_type: 'authorization_code', code: newCode, redirect_uri: redirectUri, code_verifier: verifier })).json;
  const current = { authorization: 'Bearer ' + member.token };
  const mine = url + '/mcp/mine';
  const list = () => http('GET', mine, undefined, current).then(r => r.json.connections);
  const who = () => http('POST', '/mcp', rpc(44, 'tools/call', { name: 'get_agent_permissions', arguments: {} }),
    { authorization: 'Bearer ' + fresh.access_token });
  const policyUrl = url + '/mcp/agents';
  const policyOptions = (await http('GET', policyUrl)).json;
  check('member cannot inspect or change workspace tool policies',
    (await http('GET', policyUrl, undefined, current)).status === 403 &&
    (await http('PATCH', policyUrl + '/' + fresh.installation_id, { label: '', policy: 'paused' }, current)).status === 403);
  check('tool picker matches the live catalog and labels write and draft tools',
    policyOptions.agents.some(a => a.id === fresh.installation_id && a.usesMcp) &&
    policyOptions.tools.join() === policyOptions.catalog.map(t => t.name).join() &&
    policyOptions.catalog.some(t => t.name === 'save_page_draft' && t.draft && !t.readOnly) &&
    policyOptions.catalog.some(t => t.name === 'read_page' && !t.draft && t.readOnly) &&
    policyOptions.catalog.filter(t => t.reply).map(t => t.name).sort().join() === 'accept_handoff,complete_handoff,decline_handoff' &&
    policyOptions.assignmentTools.join() === 'get_agent_inbox,get_handoff_history,accept_handoff,decline_handoff,complete_handoff' &&
    policyOptions.assignmentTools.every(name => policyOptions.tools.includes(name)));
  const installation = (await list()).find(c => c.id === fresh.installation_id);
  check('personal MCP entry matches the read-only agent', installation?.mcpScope === 'mcp:read' &&
    installation.name === 'Smoke MCP Client' && installation.lastUsed == null &&
    installation.permissionCheck === null && installation.canCheck && installation.canSuggest &&
    (await who()).json?.result?.structuredContent?.id === installation.id);
  // The audit insert is asynchronous. Only the current installation's latest
  // permissions call counts, including failures after a policy change.
  const probe = async ok => {
    for (let i = 0; i < 30; i++) {
      const entry = (await list()).find(c => c.id === fresh.installation_id);
      if (entry?.permissionCheck?.ok === ok) return entry;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
  };
  const checked = await probe(true);
  check('permission check uses a successful call and reveals no tool data', !!checked?.permissionCheck.at &&
    Object.keys(checked.permissionCheck).sort().join() === 'at,ok' && !('allowed_tools' in checked) &&
    !(await http('GET', mine)).json.connections.some(c => c.id === fresh.installation_id));
  const asMember = (method, params) => http('POST', '/mcp', rpc(45, method, params),
    { authorization: 'Bearer ' + fresh.access_token }).then(r => r.json);
  const permissions = (await who()).json.result.structuredContent;
  check('the app and MCP agree on the installation, workspace and available starter tasks',
    permissions.workspaceId === spaceId && permissions.id === checked.id &&
    permissions.tasks.map(t => t.tool).join() === checked.tasks.map(t => t.tool).join() &&
    checked.tasks.every(t => !('id' in t) && !t.request.includes(spaceId)) &&
    !('grants' in checked) && !('review_tools' in checked) && !checked.lastTask);
  const pagesTask = checked.tasks.find(t => t.tool === 'list_pages');
  const pagesPrompt = await asMember('prompts/get', { name: pagesTask.name });
  check('prompt and copy button use the same task request',
    pagesTask.request === pagesPrompt.result.messages[0].content.text);
  const pagesCall = await asMember('tools/call', { name: 'list_pages', arguments: {} });
  const receipt = async ok => {
    for (let i = 0; i < 30; i++) {
      const entry = (await list()).find(c => c.id === fresh.installation_id);
      if (entry?.lastTask?.ok === ok) return entry.lastTask;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
  };
  const last = await receipt(true);
  check('only the installation, tool status and timestamp are needed for a task receipt',
    !pagesCall.result.isError && last?.tool === 'list_pages' && last.at &&
    Object.keys(last).sort().join() === 'at,ok,tool' && !(await list()).some(c => c.id !== checked.id && c.lastTask));
  await asMember('tools/call', { name: 'get_agent_inbox', arguments: { unexpected: 'do not echo' } });
  const failed = await receipt(false);
  check('failed task receipt omits errors and arguments',
    failed?.tool === 'get_agent_inbox' && Object.keys(failed).sort().join() === 'at,ok,tool');
  const restrict = allowedTools => http('PATCH', url + '/mcp/agents/' + fresh.installation_id,
    { label: '', policy: 'observe', allowedTools });
  const briefTools = ['prepare_my_tasks', 'list_my_tasks', 'search_workspace', 'read_page', 'search_knowledge'];
  const offered = async () => (await asMember('tools/list', {})).result.tools.some(t => t.name === 'prepare_my_tasks');
  const getBrief = () => asMember('tools/call', { name: 'prepare_my_tasks', arguments: {} });
  await restrict(briefTools);
  const liveBrief = await getBrief();
  check('a single read grant can prepare the member’s task brief',
    await offered() && liveBrief.result.structuredContent?.myTasksUrl === '/app/space/' + spaceId + '/tasks' &&
    liveBrief.result.structuredContent.briefUrl === '/app/space/' + spaceId + '/tasks?brief=1' &&
    (await asMember('prompts/get', { name: 'set/task-brief' })).result.messages[0].content.text.includes('prepare_my_tasks'));
  for (const tool of briefTools.slice(1)) {
    await restrict(briefTools.filter(name => name !== tool));
    check('task brief discovery and invocation require ' + tool,
      !await offered() && (await getBrief()).result.isError &&
      (await asMember('prompts/get', { name: 'set/task-brief' })).error.code === -32002);
  }
  await restrict(['read_page']);
  check('page-only access hides unrelated prompts, resources and subscriptions',
    !(await asMember('resources/list', {})).result.resources.length &&
    (await asMember('resources/read', { uri: 'set://pages' })).error.code === -32002 &&
    (await asMember('resources/subscribe', { uri: 'set://operations' })).error.code === -32002 &&
    !(await asMember('prompts/list', {})).result.prompts.some(p => p.name === 'set/daily-brief') &&
    (await asMember('prompts/get', { name: 'set/research-brief', arguments: { question: 'What changed?' } })).error.code === -32002);
  check('a page-only client is unavailable for a mixed task', !(await preview()).json.clients.length &&
    (await preview('page:' + askPage.id)).json.sources[0].id === askPage.id);
  check('a page-only client is not offered for a notebook', (await pageOptions()).json.clients.length === 1 &&
    !(await bookOptions()).json.clients.length);
  await restrict(['search_knowledge']);
  const brief = (notebookId) => asMember('prompts/get', { name: 'set/research-brief', arguments: { question: 'What changed?', notebookId } });
  check('narrow research prompts require a valid notebook ID and use only notebook search',
    (await brief()).error.code === -32602 && (await brief('../tasks')).error.code === -32602 &&
    (await brief(askBook.id)).result.messages[0].content.text.includes('search_knowledge'));
  check('a search-only client is unavailable for a mixed task', !(await preview()).json.clients.length);
  check('a search-only client is not offered for a page', !(await pageOptions()).json.clients.length &&
    (await bookOptions()).json.clients.length === 1);
  await restrict(['list_my_tasks']);
  const available = await asMember('prompts/list', {});
  const daily = (await asMember('prompts/get', { name: 'set/daily-brief' })).result.messages[0].content.text;
  check('task-only discovery has a single resource and no notification request',
    (await asMember('resources/list', {})).result.resources.map(r => r.uri).join() === 'set://mytasks' &&
    daily.includes('list_my_tasks') && !daily.includes('list_notifications'));
  const currentAgent = (await list()).find(c => c.id === fresh.installation_id);
  check('a narrowed grant hides historical task activity and denies previously available prompts',
    currentAgent.tasks.map(t => t.tool).join() === 'list_my_tasks' && !currentAgent.lastTask &&
    !available.result.prompts.some(t => t.name === 'set/find-pages') &&
    (await asMember('prompts/get', { name: 'set/find-pages' })).error?.code === -32002);
  const deniedProbe = await who();
  const failedProbe = await probe(false);
  check('restrictions supersede previous permission checks', deniedProbe.json.result?.isError &&
    failedProbe && !failedProbe.canCheck && !failedProbe.canSuggest &&
    Object.keys(failedProbe.permissionCheck).sort().join() === 'at,ok' && !(await learning()).clients.length);
  await restrict(null);
  check('permissions check recovers after access is restored', (await who()).json.result?.structuredContent?.id === installation.id &&
    (await probe(true))?.canSuggest);
  const revoke = mine + '/' + fresh.installation_id + '/revoke';
  const plan = await learning();
  check('a learning preview lists only eligible clients and no credentials',
    plan.clients?.join() === 'Smoke MCP Client' && plan.question.includes('get_next_learning_step') &&
    !JSON.stringify(plan).includes(fresh.access_token) && plan.preview.myTasksUrl === '/app/space/' + spaceId + '/tasks');
  check('owner cannot disconnect another member through My access',
    (await http('POST', revoke, {})).status === 404 && (await who()).status === 200);
  check('personal disconnect invalidates MCP access and refresh credentials',
    (await http('POST', revoke, {}, current)).status === 200 && (await who()).status === 401 &&
    (await http('POST', '/oauth/token', { grant_type: 'refresh_token', refresh_token: fresh.refresh_token })).status === 400 &&
    !(await list()).some(c => c.id === fresh.installation_id) && (await learning()).clients.length === 0 &&
    !(await pageOptions()).json.clients.length && !(await bookOptions()).json.clients.length);
  check('disconnect clears mixed handoff candidates', !(await preview()).json.clients.length);
}

// ---------- 11. manifest ----------
{
  const doc = await fetch(BASE + '/mcp/docs.json').then((r) => r.json());
  check('docs.json manifest', matchesCatalog(doc.tools) && doc.auth?.flow?.includes('PKCE'));
}

console.log(failCount === 0 ? `ALL ${checkCount} MCP CHECKS PASSED` : `${failCount}/${checkCount} MCP CHECKS FAILED`);
process.exit(failCount === 0 ? 0 : 1);
