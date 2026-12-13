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
async function grant(who, scope) {
  const verifier = randomBytes(32).toString('base64url');
  const codeChallenge = createHash('sha256').update(verifier).digest('base64url');
  const state = randomUUID();
  const consent = await api(who, '/oauth/consent', { spaceId, clientId, scope, codeChallenge, redirectUri, state });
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
  if (error) return assert.match(text, error);
  return JSON.parse(text);
}

const find = 'h5p_list_training_paths', create = 'h5p_create_from_training', publish = 'h5p_publish_activity';
const { tools } = await rpc(write, 'tools/list', {});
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
await api(editor, '/pages/' + path.items[0].pageId,
  { markdown: source.lessons[0].markdown + '\n5. Return the keys.' }, 200, 'PATCH');
assert.deepEqual((await details(editor)).sourcePath, { id: path.id, changed: true });
assert.equal((await details(viewer)).sourcePath, undefined);
assert.equal((await details(viewer)).publishedRevision, 1);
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
console.log('Training game smoke passed. Verified all seven formats over MCP, privacy, grants, source changes, concurrent retries, recovery, publication and H5P player documents.');
