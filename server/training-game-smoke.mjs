// Writes synthetic training, OAuth grants and a published activity. Isolated, disposable SET only.
import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';

if (process.env.SET_DISPOSABLE_TEST !== '1') throw Error('Requires SET_DISPOSABLE_TEST=1 and an empty local test instance.');
const port = Number(process.env.SET_TEST_PORT ?? 45849);
assert.ok(Number.isInteger(port) && port > 0 && port <= 65535, 'Expected a local SET_TEST_PORT.');
const origin = 'http://127.0.0.1:' + port;
async function api(who, path, body, status = 200, method = body ? 'POST' : 'GET') {
  const response = await fetch(origin + '/api' + path, {
    method, redirect: 'error',
    // The deployment fixture serves both HTTP and HTTPS and has no default
    // APP_URL. Send the browser's origin so the player can bind its grant.
    headers: { ...(who && { authorization: 'Bearer ' + who.token }), ...(body && { 'content-type': 'application/json', origin }) },
    body: body && JSON.stringify(body),
  });
  assert.equal(response.status, status, method + ' ' + path + ' returned ' + response.status);
  return response.json();
}
const register = name => api(null, '/auth/register', { name, email: randomUUID() + '@example.test', password: randomUUID() });
const owner = await register('FixtureOwner');
const editor = await register('FixtureEditor');
const viewer = await register('FixtureViewer');
const spaceId = (await api(owner, '/spaces', { name: 'Synthetic library training' })).space.id;
const space = '/spaces/' + spaceId;
await api(owner, space + '/settings', { settings: { surfaces: { paths: true } } }, 200, 'PATCH');
for (const [who, role] of [[editor, 'editor'], [viewer, 'viewer']]) {
  await api(owner, space + '/invite', { email: who.user.email, role });
}

const source = {
  requestId: randomUUID(), title: 'Library desk handover', activity: 'auto',
  lessons: [
    {
      title: 'Closing procedure',
      markdown: '1. Count the returned books.\n2. Scan each barcode.\n3. Sort books by shelf.\n4. Park the cart by the desk.',
      recall: { question: 'What do you scan?', answer: 'Each barcode.' },
    },
    {
      title: 'Return slips', markdown: 'Put all return slips in the green tray.',
      recall: { question: 'Where do return slips go?', answer: 'The green tray.' },
    },
    {
      title: 'Handover log', markdown: 'Write the cart count in the handover log.',
      recall: { question: 'What goes in the handover log?', answer: 'The cart count.' },
    },
  ],
};
await api(viewer, space + '/training/import', source, 403);
const builder = space + '/ai/game-builder';
for (const member of [editor, viewer]) {
  await api(member, builder, undefined, 403);
  await api(member, builder, { model: 'gemma4:e2b' }, 403);
  await api(member, builder + '/cancel', {}, 403);
}
assert.equal((await api(owner, builder)).access, 'disabled');
assert.deepEqual(await api(editor, builder + '/selection'), { name: null });
await api(viewer, builder + '/selection', undefined, 403);
await api(owner, builder, { model: 'gemma4:e2b' }, 403);
const importTraining = () => api(editor, space + '/training/import', source);
const simultaneous = await Promise.all([importTraining(), importTraining()]);
assert.equal(simultaneous.filter(r => r.game?.reused).length, 1);
const { path, game } = simultaneous.find(r => !r.game?.reused);
assert.ok(game, 'Training imported without a game. Check the installed H5P libraries.');
assert.equal(game.reused, false);
assert.equal(game.type, 'sequence');
assert.match(game.activity.library, /^H5P\.SortParagraphs /);
assert.equal(game.pathId, path.id);
assert.equal(game.activity.publishedRevision, null);
assert.equal(game.activity.draftRevision, 1);
const replay = simultaneous.find(r => r.game?.reused);
assert.equal(replay.path.id, path.id);
assert.equal(replay.game.activity.id, game.activity.id);
assert.equal(replay.game.reused, true);
const attached = async who => (await api(who, space + '/h5p/activities?kind=path&parentId=' + path.id)).activities.map(a => a.id);
assert.deepEqual(await attached(editor), [game.activity.id]);
assert.deepEqual(await attached(viewer), []);

// Check discovered paths but always use the same fixed loopback origin.
const resource = await api(null, '/.well-known/oauth-protected-resource');
assert.equal(new URL(resource.resource).pathname, '/api/mcp');
const metadata = await api(null, '/.well-known/oauth-authorization-server');
assert.ok(metadata.code_challenge_methods_supported.includes('S256'));
assert.equal(new URL(metadata.registration_endpoint).pathname, '/api/oauth/register');
assert.equal(new URL(metadata.token_endpoint).pathname, '/api/oauth/token');
const redirectUri = origin + '/fixture-callback';
const { client_id: clientId } = await api(null, '/oauth/register', {
  client_name: 'Training fixture', redirect_uris: [redirectUri],
});
async function grant(who, scope, workspace = spaceId) {
  const verifier = randomBytes(32).toString('base64url');
  const codeChallenge = createHash('sha256').update(verifier).digest('base64url');
  const state = randomUUID();
  const consent = await api(who, '/oauth/consent', { spaceId: workspace, clientId, scope, codeChallenge, redirectUri, state });
  const params = new URL(consent.redirect_to).searchParams;
  assert.equal(params.get('state'), state);
  const { access_token: token } = await api(null, '/oauth/token', {
    grant_type: 'authorization_code', client_id: clientId, redirect_uri: redirectUri,
    code: params.get('code'), code_verifier: verifier,
  });
  assert.ok(token);
  return { token };
}
const read = await grant(editor, 'mcp:read');
const write = await grant(editor, 'mcp:read mcp:write');
const view = await grant(viewer, 'mcp:read mcp:write');
const rpc = async (who, method, params) => (await api(who, '/mcp', { jsonrpc: '2.0', id: randomUUID(), method, params })).result;
async function tool(who, name, args, error) {
  const result = await rpc(who, 'tools/call', { name, arguments: args });
  assert.equal(result.isError, !!error, name + ' returned unexpected success/error status');
  const text = result.content[0].text;
  if (error) {
    assert.equal(result.structuredContent, undefined);
    return assert.match(text, error);
  }
  assert.deepEqual(result.structuredContent, JSON.parse(text));
  return result.structuredContent;
}

const find = 'h5p_list_training_paths', create = 'h5p_create_from_training', publish = 'h5p_publish_activity';
const initialized = await rpc(write, 'initialize', {
  protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'Training fixture', version: '1' },
});
assert.ok(initialized.capabilities.tools);
const { tools } = await rpc(write, 'tools/list', {});
const matches = await tool(read, 'search_workspace', { query: 'barcode' });
assert.ok(matches.pages.some(page => page.id === path.items[0].pageId));
const lesson = await tool(read, 'read_page', { ref: path.items[0].pageId });
assert.match(lesson.markdown, /Scan each barcode/);
const draft = { requestId: randomUUID(), title: 'Cart refresher', lessons: [
  { title: 'Closing procedure', markdown: lesson.markdown },
] };
await tool(read, 'prepare_course_draft', draft, /mcp:write/);
await tool(view, 'prepare_course_draft', draft, /editor access/);
const prepared = await tool(write, 'prepare_course_draft', draft);
assert.equal(prepared.status, 'needs_review');
assert.equal(prepared.reviewUrl, '/app/space/' + spaceId + '/paths?draft=' + draft.requestId);
assert.deepEqual(await tool(write, 'prepare_course_draft', draft), prepared);
await tool(write, 'prepare_course_draft', { ...draft, title: 'Overwrite' }, /already used/);
await api(owner, space + '/training/drafts/' + draft.requestId, undefined, 404);
assert.equal((await api(editor, space + '/training/drafts/' + draft.requestId)).draft.title, draft.title);
const inspection = await tool(read, 'review_course_changes', { pathId: path.id });
assert.ok(inspection.activities.some(a => a.id === game.activity.id));
assert.equal(inspection.latest, null);
await tool(view, 'review_course_changes', { pathId: path.id }, /editor access/);
assert.equal(tools.find(t => t.name === find).annotations.readOnlyHint, true);
assert.equal(tools.find(t => t.name === create).annotations.idempotentHint, true);
const { paths } = await tool(read, find, { search: 'desk' });
assert.equal(paths.length, 1);
assert.equal(paths[0].pathId, path.id);
assert.equal(paths[0].lessonCount, 3);
assert.equal(paths[0].questionCount, 3);
assert.doesNotMatch(JSON.stringify(paths), /barcode|green tray|markdown|answer/i);
await tool(view, find, {}, /editor access/i);

const request = { pathId: path.id, requestId: randomUUID(), type: 'branching', title: 'Library desk decisions' };
await tool(read, create, request, /mcp:write/);
await tool(view, create, request, /editor access/i);
await tool(write, create, { ...request, publish: true }, /publish/i);
await tool(write, create, { ...request, pathId: randomUUID() }, /workspace/i);
assert.deepEqual(await attached(editor), [game.activity.id]);
const branch = await tool(write, create, request);
assert.equal(branch.reused, false);
assert.equal(branch.type, 'branching');
assert.match(branch.activity.library, /^H5P\.BranchingScenario /);
assert.equal(branch.activity.publishedRevision, null);
assert.equal(branch.studioUrl, `/app/space/${spaceId}/h5p/${branch.activity.id}?preview=1`);
const retry = await tool(write, create, request);
assert.equal(retry.activity.id, branch.activity.id);
assert.equal(retry.reused, true);
await tool(write, create, { ...request, title: 'Changed' }, /already used/i);
assert.equal((await attached(editor)).length, 2);
assert.deepEqual(await attached(viewer), []);

const activity = '/h5p/activities/' + branch.activity.id;
async function player(who, mode) {
  const { url } = await api(who, activity + '/launch', { mode });
  assert.ok(url.startsWith('/api/h5p/runtime/') && url.endsWith('/play'));
  const response = await fetch(origin + url, { redirect: 'error' });
  assert.equal(response.status, 200, 'Expected native H5P document');
  assert.ok((await response.text()).includes('H5P.BranchingScenario'));
}
await player(editor, 'preview');
const publication = { activityId: branch.activity.id, expectedRevision: 1 };
await tool(read, publish, publication, /mcp:write/);
await tool(view, publish, publication, /editor access|not found/i);
await tool(write, publish, { ...publication, expectedRevision: 2 }, /newer revision/i);
await api(viewer, activity, undefined, 404);
await tool(write, publish, publication);
assert.deepEqual(await attached(viewer), [branch.activity.id]);
await player(viewer, 'play');

// All seven shortcuts must work through the actual agent connection. Only the
// explicitly published branching game should appear on the learner's path.
for (const [type, library] of Object.entries({
  sequence: 'H5P.SortParagraphs', cards: 'H5P.Dialogcards', blanks: 'H5P.Blanks', quiz: 'H5P.QuestionSet',
  roleplay: 'H5P.BranchingScenario', mistake: 'H5P.QuestionSet',
})) {
  const draft = await tool(write, create, { pathId: path.id, requestId: randomUUID(), type });
  assert.equal(draft.type, type);
  assert.equal(draft.activity.library.split(' ')[0], library);
  assert.equal(draft.activity.draftRevision, 1);
  assert.equal(draft.activity.publishedRevision, null);
  assert.equal(draft.pathId, path.id);
}
assert.equal((await attached(editor)).length, 8);
assert.deepEqual(await attached(viewer), [branch.activity.id]);
const details = async member => (await api(member, activity)).activity;
assert.deepEqual((await details(editor)).sourcePath, { id: path.id, changed: false });
assert.equal((await details(viewer)).sourcePath, undefined);
const editions = '/v1' + space + '/courses/' + path.id + '/editions';
const frozen = (await api(editor, editions, { digest: inspection.digest })).edition;
await api(editor, '/paths/' + path.id + '/assign', { assignees: [viewer.user.id] }, 200, 'PATCH');
for (const [index, item] of path.items.entries()) {
  await api(viewer, '/paths/' + path.id + '/progress', { itemIndex: index, pageId: item.pageId, done: true });
  await api(viewer, editions + '/' + frozen.id + '/receipts', { index }, 200, 'PUT');
}
// Agents should see the same live page as a human even when the learner has
// already acknowledged a frozen edition of this procedure.
const recall = async (who, args) => (await tool(who, 'recall_memory', args)).matches;
const pageId = path.items[0].pageId;
assert.equal(tools.find(t => t.name === 'recall_memory').annotations.readOnlyHint, true);
const [before] = await recall(read, { query: 'barcode' });
assert.equal(before.id, pageId);
assert.equal(before.title, source.lessons[0].title);
assert.equal(before.url, `/app/space/${spaceId}/page/${pageId}`);
assert.match(before.excerpt, /Scan each barcode/);
assert.doesNotMatch(before.excerpt, /Return the keys/);
assert.equal(before.revision, (await api(viewer, '/pages/' + pageId)).page.revision);
assert.ok(before.lessons.some(l => l.pathId === path.id && l.title === path.title && l.index === 0));
assert.doesNotMatch(JSON.stringify(before.lessons), /"answer"|"done"|"assigned"/);
const { page: edited } = await api(editor, '/pages/' + pageId,
  { markdown: source.lessons[0].markdown + '\n5. Return the keys.' }, 200, 'PATCH');
const [after] = await recall(view, { pageId });
assert.equal(after.id, pageId);
assert.equal(after.revision, edited.revision);
assert.equal(Date.parse(after.updatedAt), Date.parse(edited.updated_at));
assert.notEqual(after.revision, before.revision);
assert.match(after.excerpt, /Return the keys/);
assert.deepEqual(await recall(view, { pageId }), [after]);
assert.equal((await recall(read, { query: 'barcode' }))[0].revision, after.revision);
assert.deepEqual(await recall(read, { limit: 1 }), [after]);
assert.deepEqual((await details(editor)).sourcePath, { id: path.id, changed: true });
assert.equal((await details(viewer)).sourcePath, undefined);
assert.equal((await details(viewer)).publishedRevision, 1);
const affected = await tool(read, 'inspect_training_impact', { pageId: path.items[0].pageId });
assert.ok(affected.courses.some(c => c.id === path.id && c.changed));
assert.ok(affected.activities.some(a => a.id === branch.activity.id));
await tool(view, 'inspect_training_impact', { pageId: path.items[0].pageId }, /editor access/);
const changes = await tool(read, 'review_course_changes', { pathId: path.id });
assert.deepEqual(changes.changed, [0]);
const refresher = await api(editor, space + '/training/import', {
  requestId: randomUUID(), title: 'Updated closing procedure',
  lessons: changes.changed.map(i => {
    const { title, markdown, recall } = changes.snapshot.lessons[i];
    return { title, markdown, recall };
  }),
});
assert.notEqual(refresher.path.items[0].pageId, path.items[0].pageId);
assert.deepEqual(refresher.path.assignees, []);
const prior = (await api(viewer, editions + '/' + frozen.id)).edition;
assert.equal(prior.receipts.length, path.items.length);
assert.equal(prior.snapshot.lessons[0].markdown, source.lessons[0].markdown);
assert.equal((await api(viewer, '/paths/' + path.id)).progress.filter(p => p.done).length, path.items.length);
// An unsuitable game must leave the imported path intact. Retry generation
// against it rather than uploading or duplicating the lesson.
const simple = { requestId: randomUUID(), title: 'Packing', activity: 'sequence',
  lessons: [{ title: 'Packing', markdown: 'Place a charging cable in each returned case.' }] };
const partial = await api(editor, space + '/training/import', simple);
assert.ok(partial.path.id && !partial.game);
assert.match(partial.gameError, /numbered/);
const replacement = await api(editor, space + '/h5p/from-training', {
  requestId: randomUUID(), type: 'auto', pathId: partial.path.id,
});
assert.equal(replacement.type, 'blanks');
assert.equal(replacement.activity.publishedRevision, null);
assert.equal(replacement.pathId, partial.path.id);
// Use the original grants. Canvas references a live published game and never
// copies the private draft or passes any launch grant to the MCP client.
await tool(read, 'read_canvas', {}, /enable Canvas/i);
await api(owner, space + '/settings', { settings: { surfaces: { paths: true, canvas: true } } }, 200, 'PATCH');
const canvas = await tool(read, 'read_canvas', {});
assert.equal(canvas.version, 0);
const frame = { id: randomUUID(), x: 0, y: 0, width: 960, title: 'Handover', notes: 'Ask for one example.', activityId: game.activity.id };
canvas.board.frames.push(frame);
canvas.board.objects.push({ id: randomUUID(), kind: 'page', pageId: path.items[0].pageId, x: 40, y: 80, width: 240, height: 48 });
canvas.board.objects.push({ id: randomUUID(), kind: 'text', text: 'Park the cart by the desk.', color: '#223850',
  size: 22, x: 400, y: 80, width: 320, height: 80 });
canvas.board.links.push({ source: canvas.board.objects[0].id, target: canvas.board.objects[1].id });
await tool(write, 'save_canvas', canvas, /published activities/i);
frame.activityId = branch.activity.id;
await tool(read, 'save_canvas', canvas, /mcp:write/);
await tool(view, 'save_canvas', canvas, /editor access/i);
await api(viewer, space + '/canvas', canvas, 403, 'PUT');
assert.equal((await tool(write, 'save_canvas', canvas)).version, 1);
await api(owner, space + '/canvas', canvas, 409, 'PUT');
assert.equal((await api(editor, space + '/canvas', canvas, 200, 'PUT')).version, 1);
assert.equal((await api(editor, space + '/canvas/history')).versions.length, 1);
assert.deepEqual((await tool(view, 'read_canvas', {})).board, canvas.board);
assert.deepEqual((await api(viewer, space + '/canvas')).board, canvas.board);
frame.title = 'Revised handover';
await tool(write, 'save_canvas', canvas, /changed/i);
assert.equal((await api(editor, space + '/canvas', { ...canvas, version: 1 }, 200, 'PUT')).version, 2);
const outsider = await register('FixtureGuest');
await api(outsider, space + '/canvas', undefined, 404);
await api(outsider, space + '/canvas', canvas, 404, 'PUT');
console.log('Canvas smoke passed. Verified MCP and REST roles, scope, retries, conflicts and published H5P references.');

// Keep the second owner entirely outside the first workspace. Exercise the
// real API with local hash embeddings and a queue with no desktop client.
const second = (await api(outsider, '/spaces', { name: 'Other library' })).space.id;
const other = '/spaces/' + second;
const isolated = await grant(outsider, 'mcp:read', second);
assert.deepEqual(await recall(isolated, { pageId }), []);
assert.deepEqual(await recall(isolated, { query: 'barcode' }), []);
await tool(isolated, 'read_page', { ref: path.items[0].pageId }, /not found|not in this workspace/i);
assert.equal((await tool(isolated, 'search_workspace', { query: 'barcode' })).pages.length, 0);
for (const url of [space + '/search?q=barcode', space + '/export.zip', space + '/export.md',
  '/pages/' + path.items[0].pageId + '/export.md', activity + '/export', activity]) {
  await api(outsider, url, undefined, 404);
}
for (const url of ['/pages/' + path.items[0].pageId + '/export.md', activity + '/export']) {
  const response = await fetch(origin + '/api' + url, { redirect: 'error', headers: { authorization: 'Bearer ' + owner.token } });
  assert.equal(response.status, 200);
  assert.ok((await response.arrayBuffer()).byteLength > 0);
}
const query = 'barcode shelf inventory';
for (const [who, root, denied, label] of [[owner, space, outsider, 'Red'], [outsider, other, owner, 'Green']]) {
  const { notebook } = await api(who, root + '/notebooks', { title: label + ' catalogue' });
  const url = '/notebooks/' + notebook.id;
  const { sources } = await api(who, url + '/sources', { name: label, text: label + ' ' + query + ' record.' });
  let ready = false;
  for (let i = 0; i < 60; i++) {
    const { status } = (await api(who, url)).sources[0];
    if (status === 'ready') { ready = true; break; }
    if (status === 'error') break;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok(ready, 'Local notebook ingestion must finish');
  const { hits } = await api(who, url + '/search', { query });
  assert.ok(hits.some(hit => hit.vectorScore > 0));
  assert.ok(hits.every(hit => hit.sourceId === sources[0].id));
  await api(denied, url + '/search', { query }, 404);
  await api(denied, '/sources/' + sources[0].id + '/chunks', undefined, 404);
}
const { task } = await api(owner, space + '/teach', { title: 'Discuss the shelf layout' });
const local = (await api(owner, space + '/companion/tokens', { name: 'Library fixture' })).token;
const remote = (await api(outsider, other + '/companion/tokens', { name: 'Other fixture' })).token;
const sibling = (await api(owner, space + '/companion/tokens', { name: 'Second device' })).token;
try {
  const resultUrl = '/companion/tasks/' + task.id + '/result';
  const active = id => '/companion/tasks/' + id + '/active';
  await api(viewer, space + '/companion/stop', {}, 403);
  await api(viewer, space + '/teach', { title: 'Denied request' }, 403);
  await api(local, active(task.id), undefined, 404);
  assert.equal((await api(remote, '/companion/next')).task, null);
  await api(remote, resultUrl, { status: 'done' }, 404);
  assert.equal((await api(local, '/companion/next')).task.id, task.id);
  assert.equal((await api(local, active(task.id))).active, true);
  await api(sibling, active(task.id), undefined, 404);
  await api(sibling, resultUrl, { status: 'done' }, 404);
  await api(local, resultUrl, { status: 'done' });
  await api(local, resultUrl, { status: 'error' }, 404);
  assert.equal((await api(owner, space + '/teach')).tasks[0].status, 'done');
  for (const control of ['stop', 'interrupt', 'revoke']) {
    const pending = (await api(editor, space + '/teach', { title: 'Show shelf', kind: 'native', app: 'Catalog' })).task;
    assert.equal((await api(sibling, '/companion/next')).task.id, pending.id);
    assert.equal((await api(sibling, active(pending.id))).active, true);
    await api(editor, space + '/teach', { title: 'Second request' });
    if (control === 'stop') await api(owner, space + '/companion/stop', {});
    if (control === 'interrupt') await api(sibling, '/companion/stop', {});
    if (control === 'revoke') await api(owner, '/companion/tokens/' + sibling.id, undefined, 200, 'DELETE');
    const denied = control === 'revoke' ? 401 : 404;
    await api(sibling, active(pending.id), undefined, denied);
    await api(sibling, '/companion/tasks/' + pending.id + '/result', { status: 'done' }, denied);
    assert.equal((await api(local, '/companion/next')).task, null);
  }
} finally {
  for (const [who, pair] of [[owner, local], [outsider, remote]]) {
    await api(who, '/companion/tokens/' + pair.id, undefined, 200, 'DELETE');
    await api(pair, '/companion/next', undefined, 401);
  }
}
console.log('Tenant checks passed for MCP, search and vectors, exports, H5P and companion queues.');

// One author, two client protocols and an unrelated workspace the author also owns.
// No Google authorization or model provider is needed to merge text safely.
{
  const content = '/v1' + space;
  const base = content + '/page-drafts';
  const id = randomUUID();
  const draftRead = await grant(editor, 'mcp:read mcp:drafts');
  const draftWrite = await grant(editor, 'mcp:read mcp:write mcp:drafts');
  const catalog = (await api(null, '/v1/tools')).tools;
  const manifest = (await api(null, '/mcp/docs.json')).tools;
  assert.deepEqual(catalog.map(t => t.name).sort(), manifest.map(t => t.name).sort());
  assert.equal(catalog.length, new Set(catalog.map(t => t.name)).size);
  assert.ok(!tools.some(t => t.name === 'read_page_draft'));
  await tool(write, 'list_page_drafts', {}, /mcp:drafts/);
  await tool(draftRead, 'save_page_draft', {}, /mcp:write/);
  await tool(read, 'create_database', { body: { name: 'Denied' } }, /mcp:write/);
  const source = await tool(write, 'create_document', { body: { title: 'Hours', markdown: 'Open at nine.' } });
  const attachment = await tool(write, 'upload_workspace_file', { name: 'Notes.txt', base64: 'SGVsbG8=' });
  const ref = { fileId: attachment.file.id };
  assert.equal((await tool(read, 'read_workspace_file', ref)).base64, 'SGVsbG8=');
  assert.equal((await tool(write, 'extract_workspace_file', ref)).source.text, 'Hello');
  const settings = await tool(await grant(owner, 'mcp:read'), 'review_workspace_action', { action: 'google_drive' });
  assert.equal(settings.changed, false);
  assert.ok(settings.reviewUrl.includes('/app/space/' + spaceId + '/settings'));
  assert.equal((await tool(read, 'read_document', { documentId: source.id })).markdown, source.markdown);
  const { sources } = await tool(draftRead, 'collect_draft_pages', { ids: [source.id] });
  const { source: file } = await tool(draftRead, 'extract_draft_file', {
    filename: 'Returns.md', base64: Buffer.from('Leave books on the oakwood desk.').toString('base64'),
  });
  sources.push(file);
  const { text } = await tool(draftRead, 'combine_draft_sources', { text: '', sources });
  assert.ok(text.includes(file.text) && text.includes(source.markdown));
  const { draft } = await tool(draftWrite, 'save_page_draft', { id, version: 0, title: source.title, text, sources });
  assert.deepEqual(await recall(draftRead, { query: 'oakwood' }), []);
  const key = { id, version: draft.version };
  assert.equal((await tool(draftRead, 'review_page_draft', key)).draft.text, text);
  const reader = await api(editor, content + '/grants', { scopes: ['drafts:read'] });
  const writer = await api(editor, content + '/grants', { scopes: ['drafts:publish'] });
  await api(viewer, content + '/grants', { scopes: ['drafts:read'] }, 403);
  assert.equal((await api(reader, base + '/' + id)).draft.text, text);
  await api(reader, base + '/' + id + '/publish', { version: 1 }, 403);
  await api(writer, base + '/' + id, undefined, 403);
  const receipt = await api(writer, base + '/' + id + '/publish', { version: 1 });
  assert.deepEqual(await tool(draftWrite, 'publish_page_draft', key), receipt);
  assert.notEqual(receipt.pageId, source.id);
  assert.equal((await api(editor, '/pages/' + receipt.pageId)).page.markdown, text);
  assert.equal((await recall(view, { query: 'oakwood' }))[0].id, receipt.pageId);
  await api(editor, '/pages/' + receipt.pageId, undefined, 200, 'DELETE');
  assert.deepEqual(await recall(view, { pageId: receipt.pageId }), []);
  assert.deepEqual(await recall(view, { query: 'oakwood' }), []);
  assert.equal((await api(editor, '/pages/' + source.id)).page.markdown, source.markdown);
  const named = await api(editor, content + '/grants', {
    scopes: ['tools:call'], toolNames: ['list_workspace_members', 'list_page_templates', 'get_page_details'],
  });
  const invoke = (name, args = {}, status = 200) => api(named, content + '/tools/' + name, { arguments: args }, status);
  await invoke('recall_memory', {}, 403);
  const memory = await api(viewer, content + '/grants', { scopes: ['tools:call'], toolNames: ['recall_memory'] });
  const lookup = (args) => api(memory, content + '/tools/recall_memory', { arguments: args });
  const { page: long } = await api(editor, '/pages', {
    spaceId, title: 'Archive', markdown: 'Shelf. '.repeat(200) + 'Store at 50%_RH.',
  });
  const [hit] = (await lookup({ query: '50%_rh ARCHIVE' })).result.matches;
  assert.equal(hit.id, long.id);
  assert.equal(hit.truncated, true);
  assert.equal(hit.excerpt.length, 600);
  assert.match(hit.excerpt, /Store at 50%_RH/);
  assert.deepEqual((await lookup({ query: '50%_X' })).result.matches, []);
  await invoke('read_page_draft', { id }, 403);
  await invoke('delete_database', { id }, 403);
  const roster = (await invoke('list_workspace_members')).result.members;
  assert.ok(roster.length >= 3 && roster.every(row => !('email' in row)));
  assert.ok(Array.isArray((await invoke('list_page_templates')).result.templates));
  assert.equal((await invoke('get_page_details', { id: source.id })).result.page.title, source.title);
  const { space: sibling } = await api(editor, '/spaces', { name: 'Separate team' });
  const { page } = await api(editor, '/pages', { spaceId: sibling.id, title: 'Separate page', markdown: 'Private shelf.' });
  await invoke('get_page_details', { id: page.id }, 400);
  await tool(read, 'get_page_details', { id: page.id }, /not available/);
  await tool(write, 'trash_page', { id: page.id }, /not available/);
  assert.equal((await api(editor, '/pages/' + page.id)).page.markdown, 'Private shelf.');
  console.log('Draft and workspace API/MCP checks passed for ' + catalog.length + ' catalog entries.');
}
{
  const cards = space + '/h5p/from-source';
  const readSource = (who, source, status = 200) => api(who, space + '/h5p/card-source?' + new URLSearchParams(source), undefined, status);
  const { page } = await api(editor, '/pages', { spaceId, title: 'Returns desk', markdown: 'Q: Where?\nA: Green tray.' });
  const { notebook } = await api(editor, space + '/notebooks', { title: 'Library' });
  const { sources } = await api(editor, '/notebooks/' + notebook.id + '/sources', { text: 'Use the green tray for holds. Scan the barcode on the book.', name: 'Desk notes' });
  const note = { kind: 'notebook', id: notebook.id, sourceId: sources[0].id };
  const empty = (await api(editor, '/pages', { spaceId, title: 'Empty' })).page;
  await readSource(editor, { kind: 'page', id: empty.id }, 422);
  await readSource(owner, { ...note, sourceId: randomUUID() }, 404);
  const foreign = (await api(owner, '/spaces', { name: 'Other library' })).space;
  const sibling = (await api(owner, '/pages', { spaceId: foreign.id, title: 'Private', markdown: 'Other branch' })).page;
  await readSource(owner, { kind: 'page', id: sibling.id }, 404);
  const auto = 'h5p_create_from_source', preview = 'h5p_preview_source_cards';
  const grantCards = toolNames => api(editor, '/v1' + space + '/grants', { scopes: ['tools:call'], toolNames });
  const invokeCards = async (key, name, args, status = 200) =>
    (await api(key, '/v1' + space + '/tools/' + name, { arguments: args }, status)).result;
  const onlyCards = await grantCards([auto, preview, publish]);
  const pageKey = await grantCards([auto, preview, publish, 'read_page']);
  const bookKey = await grantCards([auto, preview, publish, 'get_source']);
  const indexedKey = await grantCards([auto, preview, publish, 'get_source', 'list_source_chunks']);
  const [{ id: chunkId }] = (await api(editor, '/sources/' + note.sourceId + '/chunks')).chunks;
  const passage = { ...note, chunkId };
  const originalFile = await readSource(editor, note);
  const original = await readSource(editor, passage);
  await readSource(viewer, passage, 403);
  await readSource(owner, { ...passage, sourceId: randomUUID() }, 404);
  await readSource(owner, { ...passage, chunkId: randomUUID() }, 404);
  await api(editor, '/chunks/' + chunkId, { content: 'Q: Where do returns go?\nA: Blue shelf.', heading: 'New desk' }, 200, 'PATCH');
  const corrected = await readSource(editor, passage);
  assert.deepEqual(corrected.cards, [{ question: 'Where do returns go?', answer: 'Blue shelf.' }]);
  assert.equal(corrected.origin.chunkId, chunkId);
  assert.match(corrected.origin.locator, /New desk/);
  assert.notEqual(corrected.origin.revision, original.origin.revision);
  assert.deepEqual(await readSource(editor, note), originalFile);
  const correctedBuild = { source: passage, requestId: randomUUID(), revision: corrected.origin.revision };
  await invokeCards(bookKey, preview, { source: passage }, 403);
  await invokeCards(bookKey, auto, correctedBuild, 403);
  await tool(write, auto, { ...correctedBuild, revision: original.origin.revision }, /source changed/i);
  assert.deepEqual((await invokeCards(indexedKey, preview, { source: passage })).cards, corrected.cards);
  const correctedDraft = await tool(write, auto, correctedBuild);
  assert.equal(correctedDraft.activity.publishedRevision, null);
  assert.deepEqual(correctedDraft.activity.cardSource, corrected.origin);
  const publishPassage = { activityId: correctedDraft.activity.id, expectedRevision: 1,
    expectedSource: { source: passage, revision: corrected.origin.revision } };
  await invokeCards(bookKey, publish, publishPassage, 403);
  await tool(write, publish, { ...publishPassage, expectedSource: { source: note, revision: originalFile.origin.revision } }, /original source/i);
  await api(editor, '/chunks/' + chunkId, { content: 'Q: Where do returns go?\nA: Orange shelf.' }, 200, 'PATCH');
  await invokeCards(indexedKey, publish, publishPassage, 409);
  assert.equal((await invokeCards(indexedKey, auto, correctedBuild)).activity.id, correctedDraft.activity.id);
  await api(viewer, '/h5p/activities/' + correctedDraft.activity.id, undefined, 404);
  await tool(read, preview, { source: { kind: 'page', id: sibling.id } }, /unavailable/);
  await tool(read, preview, { source: { kind: 'page', id: empty.id } }, /readable/);
  await tool(write, auto, { source: { ...note, sourceId: randomUUID() }, requestId: randomUUID() }, /unavailable/);
  for (const source of [{ kind: 'page', id: page.id }, note]) {
    await readSource(viewer, source, 403);
    const review = await readSource(editor, source);
    assert.match(review.cards[0].answer, /green tray/i);
    if (source.kind === 'notebook') {
      assert.equal(review.cards.length, 2);
      assert.equal(review.cards[1].question, 'Scan the _____ on the book.');
      assert.equal(review.cards[1].answer, 'Scan the barcode on the book.');
    }
    const proposed = await tool(read, preview, { source });
    assert.deepEqual(proposed.cards, review.cards);
    assert.deepEqual(proposed.origin, review.origin);
    assert.ok(!('excerpt' in proposed));
    await tool(view, preview, { source }, /editor access/i);
    const build = { requestId: randomUUID(), source };
    await tool(write, auto, { ...build, publish: true }, /publish/i);
    await tool(view, auto, build, /editor access/i);
    await tool(read, auto, build, /mcp:write/);
    await tool(write, auto, { ...build, revision: '0'.repeat(64) }, /source changed/i);
    const [key, wrong] = source.kind === 'page' ? [pageKey, bookKey] : [bookKey, pageKey];
    for (const denied of [onlyCards, wrong]) {
      await invokeCards(denied, auto, build, 403);
      await invokeCards(denied, preview, { source }, 403);
    }
    assert.deepEqual(await invokeCards(key, preview, { source }), proposed);
    const direct = await Promise.all([tool(write, auto, build), invokeCards(key, auto, build)]);
    assert.equal(direct[0].activity.id, direct[1].activity.id);
    assert.equal(direct.filter(d => d.reused).length, 1);
    const made = direct[0].activity;
    assert.equal(made.title, proposed.title);
    assert.equal(made.publishedRevision, null);
    assert.equal(made.draftRevision, 1);
    assert.equal(made.library, 'H5P.Dialogcards 1.9');
    assert.deepEqual(made.cardSource, review.origin);
    assert.equal(direct[0].studioUrl, '/app/space/' + spaceId + '/h5p/' + made.id + '?preview=1');
    await api(viewer, '/h5p/activities/' + made.id, undefined, 404);
    const livePreview = await api(editor, '/h5p/activities/' + made.id + '/launch', { mode: 'preview' });
    assert.equal(livePreview.recallCards, true);
    await invokeCards(key, auto, { ...build, title: 'Replaced' }, 409);
    const pinned = { requestId: randomUUID(), source, revision: proposed.origin.revision, title: 'Reviewed practice' };
    assert.equal((await tool(write, auto, pinned)).activity.title, pinned.title);

    const body = { requestId: randomUUID(), source, revision: review.origin.revision,
      title: 'Desk practice', cards: [{ question: 'Which tray?', answer: 'Green & blue.' }] };
    await api(viewer, cards, body, 403);
    await api(editor, cards, { ...body, cards: [] }, 422);
    await api(editor, cards, { ...body, revision: '0'.repeat(64) }, 409);
    const created = await Promise.all([api(editor, cards, body), api(editor, cards, body)]);
    const draft = created[0].activity;
    assert.equal(draft.id, created[1].activity.id);
    assert.equal(created.filter(item => item.reused).length, 1);
    assert.equal(draft.library, 'H5P.Dialogcards 1.9');
    assert.deepEqual(draft.cardSource, review.origin);
    await api(editor, cards, { ...body, title: 'Change' }, 409);
    const url = '/h5p/activities/' + draft.id;
    await api(viewer, url, undefined, 404);
    await api(owner, url + '/placements', { kind: 'path', id: path.id }, 200, 'PUT');
    const checked = { expectedRevision: 1, expectedSource: { source, revision: review.origin.revision } };
    const proposedPublish = { activityId: made.id, ...checked };
    const publishUrl = '/h5p/activities/' + made.id + '/publish';
    await api(editor, publishUrl, { ...checked, expectedSource: { source } }, 422);
    await api(editor, publishUrl, { ...checked, expectedSource: { source: { ...source, id: sibling.id }, revision: review.origin.revision } }, 409);
    for (const denied of [onlyCards, wrong]) await invokeCards(denied, publish, proposedPublish, 403);
    await tool(write, publish, { ...proposedPublish, expectedSource: { source, revision: '0'.repeat(64) } }, /source changed/i);
    await api(viewer, '/h5p/activities/' + made.id, undefined, 404);
    await api(owner, url + '/publish', checked);
    if (source.kind === 'page') await api(editor, '/pages/' + page.id, { markdown: 'New tray' }, 200, 'PATCH');
    else await api(editor, '/sources/' + source.sourceId, undefined, 200, 'DELETE');
    await api(editor, publishUrl, checked, source.kind === 'page' ? 409 : 404);
    await tool(write, publish, proposedPublish, source.kind === 'page' ? /source changed/i : /unavailable/i);
    await api(viewer, '/h5p/activities/' + made.id, undefined, 404);
    if (source.kind === 'page') {
      const latest = await readSource(editor, source);
      const publishReviewed = { ...proposedPublish, expectedSource: { source, revision: latest.origin.revision } };
      const result = await invokeCards(key, publish, publishReviewed);
      assert.equal(result.activity.publishedRevision, 1);
      assert.deepEqual(result.activity.cardSource, review.origin);
    }
    assert.equal((await api(editor, cards, body)).activity.id, draft.id);
    const replay = await tool(write, auto, build);
    assert.equal(replay.activity.id, made.id);
    assert.equal(replay.reused, true);
    await invokeCards(key, auto, { ...pinned, requestId: randomUUID() }, source.kind === 'page' ? 409 : 404);
    if (source.kind === 'page') {
      // A live placement changes neither the audience nor a frozen edition.
      const search = space + url + '/paths?search=Packing';
      const args = { activityId: draft.id, search: 'Packing' };
      const placing = { kind: 'path', id: partial.path.id, expectedPublishedRevision: 1 };
      const attach = url + '/placements';
      await api(viewer, search, undefined, 403);
      await api(viewer, attach, placing, 403, 'PUT');
      await api(editor, attach, { ...placing, expectedPublishedRevision: 2 }, 409, 'PUT');
      await api(editor, attach, { ...placing, expectedPublishedRevision: 0 }, 422, 'PUT');
      await api(owner, '/spaces/' + foreign.id + '/settings', { settings: { surfaces: { paths: true } } }, 200, 'PATCH');
      await api(owner, '/spaces/' + foreign.id + url + '/paths', undefined, 404);
      await tool(read, 'h5p_attach_activity', { ...placing, activityId: draft.id }, /mcp:write/);
      await tool(write, 'h5p_attach_activity', { ...placing, activityId: draft.id, expectedPublishedRevision: 2 }, /publication changed/i);
      const options = await api(editor, search);
      assert.equal(options.publishedRevision, 1);
      assert.equal(options.paths.length, 1);
      assert.equal(options.paths[0].pathId, partial.path.id);
      assert.equal(options.paths[0].attached, false);
      assert.deepEqual((await api(editor, search + '&offset=8')).paths, []);
      assert.deepEqual(options, await tool(read, find, args));
      assert.doesNotMatch(JSON.stringify(options), /markdown|assignees|answer|desk practice|progress/i);
      await Promise.all([api(editor, attach, placing, 200, 'PUT'),
        tool(write, 'h5p_attach_activity', { ...placing, activityId: draft.id })]);
      assert.equal((await tool(read, find, args)).paths[0].attached, true);
      const onPath = await api(viewer, space + '/h5p/activities?kind=path&parentId=' + partial.path.id);
      assert.equal(onPath.activities.filter(a => a.id === draft.id).length, 1);
      assert.deepEqual((await api(editor, '/paths/' + partial.path.id)).path.assignees, []);
    }
    const published = (await api(viewer, url)).activity;
    assert.equal(published.publishedRevision, 1);
    assert.ok(!('cardSource' in published));
    const launch = await api(viewer, url + '/launch', { mode: 'play' });
    assert.equal(launch.recallCards, true);
    assert.ok(!('cardSource' in launch));
    assert.ok(!JSON.stringify(launch).includes(review.origin.revision));
    assert.deepEqual((await api(owner, url)).activity.cardSource, review.origin);
  }
  const installation = (await tool(write, 'get_agent_permissions', {})).id;
  const allow = allowedTools => api(owner, space + '/mcp/agents/' + installation,
    { policy: 'granted', label: '', allowedTools }, 200, 'PATCH');
  const discovery = async () => (await rpc(write, 'tools/list', {})).tools.map(t => t.name).sort();
  await allow([auto, preview]);
  assert.deepEqual(await discovery(), []);
  await tool(write, preview, { source: note }, /read_page or get_source/i);
  await allow([auto, preview, 'read_page']);
  assert.deepEqual(await discovery(), [auto, preview, 'read_page'].sort());
  await tool(write, preview, { source: note }, /requires get_source/i);
  await tool(write, auto, { source: note, requestId: randomUUID() }, /requires get_source/i);
  await allow([publish, preview, 'get_source']);
  await tool(write, preview, { source: passage }, /requires list_source_chunks/i);
  await tool(write, publish, publishPassage, /requires list_source_chunks/i);
  await allow([publish, 'read_page']);
  await tool(write, publish, { activityId: randomUUID(), expectedRevision: 1,
    expectedSource: { source: note, revision: '0'.repeat(64) } }, /requires get_source/i);
  await allow(null);
  console.log('PASS: Studio, MCP and API cards, reader permissions, attribution, isolation, stale and concurrent saves, publication and replay');
}
console.log('Training game smoke passed. Verified all seven formats over MCP, privacy, grants, source changes, concurrent retries, recovery, publication and H5P player documents.');
