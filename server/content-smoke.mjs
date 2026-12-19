// Real HTTP and SDK integration. Requires explicitly disposable loopback stacks.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { contentClient, exportCourse, importCourse } from '../examples/content/set.mjs';

if (process.env.SET_DISPOSABLE_TEST !== '1') throw Error('Requires SET_DISPOSABLE_TEST=1 on isolated stacks.');
function origin(port) {
  if (!/^\d+$/.test(port) || +port < 1 || +port > 65535) throw Error('Choose a disposable loopback port.');
  return 'http://127.0.0.1:' + port;
}
const base = origin(process.env.SET_TEST_PORT);
const destination = process.env.SET_IMPORT_PORT && origin(process.env.SET_IMPORT_PORT);
if (destination === base) throw Error('Use a separate instance for import.');
async function call(host, token, path, method = 'GET', body, status = 200) {
  const response = await fetch(host + '/api' + path, {
    method, redirect: 'error',
    headers: { ...(token && { authorization: 'Bearer ' + token }), ...(body && { 'content-type': 'application/json' }) },
    body: body && JSON.stringify(body),
  });
  assert.equal(response.status, status, method + ' ' + path + ' returned ' + response.status);
  return response.json();
}
async function register(host) {
  assert.equal((await call(host, null, '/ready')).ok, true);
  return call(host, null, '/auth/register', 'POST',
    { name: 'Paper Studio', email: randomUUID() + '@example.test', password: randomUUID() });
}
async function setup(host) {
  const { token, user } = await register(host);
  const { space } = await call(host, token, '/spaces', 'POST', { name: 'Fixture classroom' });
  const workspace = '/spaces/' + space.id;
  await call(host, token, workspace + '/settings', 'PATCH', { settings: { surfaces: { paths: true } } });
  const grants = '/v1' + workspace + '/grants';
  const grant = (session, scopes, resourceId, status) => call(host, session, grants, 'POST', { scopes, resourceId }, status);
  const author = await grant(token, ['documents:read', 'documents:write', 'courses:read', 'courses:create', 'courses:publish', 'courses:impact']);
  return { token, user, space, workspace, grant, author, client: contentClient(host, space.id, author.token) };
}
const { token, user: owner, space, workspace, grant, author, client } = await setup(base);
const discovery = await call(base, null, '/v1/');
const spec = await call(base, null, discovery.openapi.slice(4));
assert.equal(spec.openapi, '3.1.0');
const catalog = await call(base, null, '/v1/tools');
const named = Object.values(spec.paths).flatMap(path => Object.values(path)).filter(op => op['x-set-tool']);
assert.deepEqual(named.map(op => op['x-set-tool']).sort(), catalog.tools.map(tool => tool.name).sort());
for (const tool of catalog.tools) {
  const op = spec.paths['/spaces/{spaceId}/tools/' + tool.name].post;
  assert.equal(op['x-set-scope'], 'tools:call');
  assert.deepEqual(op.requestBody.content['application/json'].schema.properties.arguments, tool.inputSchema);
}
assert.equal(spec.paths['/spaces/{spaceId}/page-drafts/{id}/publish'].post['x-set-scope'], 'drafts:publish');
assert.equal(spec.paths['/spaces/{spaceId}/canvas'].put['x-set-scope'], 'canvas:write');
const assignmentSpec = spec.paths['/spaces/{spaceId}/courses/{pathId}/editions/{editionId}/assignments'];
for (const action of ['get', 'put']) assert.equal(assignmentSpec[action]['x-set-scope'], 'courses:assign');
const member = await register(base);
const home = '/v1' + workspace;
await call(base, member.token, home + '/grants', 'POST', { scopes: ['courses:read'] }, 404);
await call(base, token, workspace + '/invite', 'POST', { email: member.user.email, role: 'viewer' });
await grant(member.token, ['courses:publish'], undefined, 403);
await grant(member.token, ['courses:assign'], undefined, 403);
const role = workspace + '/members/' + member.user.id;
await call(base, token, role, 'PATCH', { role: 'editor' });
const editor = await grant(member.token, ['documents:write', 'courses:assign']);
await call(base, token, role, 'PATCH', { role: 'viewer' });
await call(base, editor.token, home + '/documents', 'POST', { title: 'Denied', markdown: 'Denied' }, 403);
await grant(author.token, ['documents:write'], undefined, 403);
await call(base, author.token, '/spaces', 'GET', undefined, 401);
await call(base, author.token, '/mcp', 'POST', { jsonrpc: '2.0', id: 1, method: 'tools/list' }, 401);
const doc = await client.createDocument('Glaze notes', 'Test a small sample.');
{
  const grant = await call(base, token, home + '/grants', 'POST', {
    scopes: ['drafts:read', 'drafts:write', 'tools:call'], toolNames: ['list_page_tasks'],
  });
  const sdk = contentClient(base, space.id, grant.token);
  assert.ok(Array.isArray((await sdk.tool('list_page_tasks')).tasks));
  await assert.rejects(sdk.tool('read_page_draft', { id: randomUUID() }), err => err.status === 403);
  const { drafts } = sdk;
  const options = await drafts.config();
  if (!options.google) {
    assert.equal(options.gmailEnabled, false);
    assert.equal(options.calendarEnabled, false);
    await assert.rejects(drafts.googleSources([{ kind: 'gmail', id: 'demo', title: 'Demo', text: 'Test', warnings: [] }]),
      err => err.status === 403);
  }
  const key = randomUUID();
  const sources = await drafts.pages([doc.id]);
  sources.push(await drafts.file('Extra.txt', Buffer.from('Record the color.').toString('base64')));
  const text = await drafts.combine(sources);
  assert.ok(text.includes(doc.markdown) && text.includes(sources[1].text));
  const first = await drafts.save(key, 0, { title: doc.title, text, sources });
  const variant = {
    version: first.version, mode: 'combine', accepted: [true, false], choices: [],
    proposal: { sections: sources.map(({ text }, source) => ({
      heading: '', text, citations: [{ source, quote: text }],
    })), conflicts: [] },
  };
  assert.deepEqual(await drafts.decisions(key, variant), { text: doc.markdown, omitted: ['Extra'] });
  await assert.rejects(drafts.decisions(key, { ...variant, accepted: [true] }), err => err.status === 400);
  assert.equal((await drafts.review(key, first.version)).text, text);
  assert.ok((await drafts.open(key)).reviewUrl.endsWith('?draft=' + key));
  assert.equal((await drafts.read(key)).title, doc.title);
  assert.equal((await drafts.list()).length, 1);
  await assert.rejects(drafts.publish(key, first.version), err => err.status === 403);
  await drafts.discard(key, first.version);
  assert.deepEqual(await drafts.list(), []);
}
const edit = await client.save(doc.id, doc.revision, 'Keep a dry sample.');
assert.equal((await client.save(doc.id, doc.revision, edit.markdown)).revision, edit.revision);
assert.deepEqual(await client.document(doc.id), edit);
await assert.rejects(client.save(doc.id, doc.revision, 'Overwrite'), { status: 409 });
await assert.rejects(client.createDocument('Unsupported', '<b>test</b>'), { status: 400 });
const scoped = (await grant(token, ['documents:read'], doc.id)).token;
const reader = contentClient(base, space.id, scoped);
assert.equal((await reader.document(doc.id)).title, doc.title);
await assert.rejects(reader.impact(doc.id), { status: 403 });
await assert.rejects(reader.save(doc.id, edit.revision, 'Denied'), { status: 403 });
const foreign = (await call(base, member.token, '/spaces', 'POST', { name: 'Unrelated' })).space.id;
const canvasPath = home + '/canvas';
const canvasRead = (await grant(member.token, ['canvas:read'])).token;
const canvasWrite = (await grant(token, ['canvas:write'])).token;
await grant(member.token, ['canvas:write'], undefined, 403);
await call(base, canvasRead, canvasPath, 'GET', undefined, 403);
await call(base, token, workspace + '/settings', 'PATCH', { settings: { surfaces: { canvas: true } } });
await call(base, canvasWrite, canvasPath, 'GET', undefined, 403);
await call(base, canvasRead, '/v1/spaces/' + foreign + '/canvas', 'GET', undefined, 403);
await call(base, canvasRead, workspace + '/canvas', 'GET', undefined, 401);
const canvas = await call(base, canvasRead, canvasPath);
canvas.board.objects.push({ id: randomUUID(), kind: 'page', pageId: doc.id, x: 0, y: 0, width: 240, height: 56 });
await call(base, canvasRead, canvasPath, 'PUT', canvas, 403);
assert.equal((await call(base, canvasWrite, canvasPath, 'PUT', canvas)).version, 1);
assert.deepEqual(await call(base, canvasRead, canvasPath), { ...canvas, version: 1 });
assert.deepEqual(await call(base, token, workspace + '/canvas'), { ...canvas, version: 1 });
await call(base, token, workspace + '/settings', 'PATCH', { settings: { surfaces: { paths: true } } });
await call(base, scoped, '/v1/spaces/' + foreign + '/documents/' + doc.id, 'GET', undefined, 403);
await call(base, member.token, '/v1/spaces/' + foreign + '/documents/' + doc.id, 'GET', undefined, 404);
const course = { title: 'Print room handover', description: 'End of class', lessons: [
  { title: 'Dry the prints', markdown: 'Use the blue rack.', note: 'Keep the prints flat.',
    recall: { question: 'Which rack?', answer: 'Blue' } },
  { title: 'Return supplies', markdown: 'Return the rollers.' },
] };
const key = randomUUID();
const [path, again] = await Promise.all([client.createCourse(course, key), client.createCourse(course, key)]);
assert.deepEqual(path, again);
await assert.rejects(client.createCourse({ ...course, title: 'Other' }, key), { status: 409 });
const first = await client.review(path.id);
const [published, duplicate] = await Promise.all([client.publish(path.id, first.digest), client.publish(path.id, first.digest)]);
assert.deepEqual(published, duplicate);
const edition = published.edition.id;
assert.equal(published.edition.number, 1);
const learnerGrant = await grant(member.token, ['courses:read', 'progress:write'], path.id);
const learner = contentClient(base, space.id, learnerGrant.token);
await assert.rejects(learner.review(path.id), { status: 403 });
await assert.rejects(learner.list(randomUUID()), { status: 403 });
await assert.rejects(learner.procedure(randomUUID()), { status: 403 });
await assert.rejects(learner.procedure(path.id), { status: 404 });
await assert.rejects(learner.acknowledge(path.id, edition, 2), { status: 404 });
await assert.rejects(client.acknowledge(path.id, edition, 0), { status: 403 });

// Reading, publishing, assigning and acknowledging are independent capabilities.
const assignmentGrant = await grant(token, ['courses:assign'], path.id);
const manager = contentClient(base, space.id, assignmentGrant.token);
const student = member.user.id;
const session = contentClient(base, space.id, token);
const editionUrl = home + '/courses/' + path.id + '/editions/' + edition;
async function deniedRoster(actor, status, courseId = path.id, editionId = edition) {
  await assert.rejects(actor.listAssignments(courseId, editionId), { status });
  await assert.rejects(actor.assign(courseId, editionId, [student]), { status });
}
for (const actor of [learner, client, contentClient(base, space.id, member.token), contentClient(base, space.id, editor.token)]) {
  await deniedRoster(actor, 403);
}
await deniedRoster(manager, 403, randomUUID());
await deniedRoster(manager, 404, path.id, randomUUID());
await assert.rejects(manager.read(path.id, edition), { status: 403 });
await assert.rejects(manager.procedure(path.id), { status: 403 });
for (const invalid of [[], [student, randomUUID()], Array.from({ length: 101 }, () => randomUUID())]) {
  await assert.rejects(manager.assign(path.id, edition, invalid), { status: 400 });
  assert.deepEqual(await manager.listAssignments(path.id, edition), { assignments: [] });
}
const [assigned, retried] = await Promise.all([0, 1].map(() => manager.assign(path.id, edition, [student])));
assert.deepEqual(assigned, retried);
const assignedAt = assigned.assignments[0].assignedAt;
assert.ok(Number.isFinite(Date.parse(assignedAt)));
assert.deepEqual(assigned, { assignments: [{ userId: student, assignedAt }] });
await call(base, token, '/paths/' + path.id, 'DELETE', undefined, 409);
assert.deepEqual(await manager.listAssignments(path.id, edition), assigned);
assert.deepEqual((await learner.read(path.id, edition)).edition.assignment, { assignedAt });
assert.equal((await client.read(path.id, edition)).edition.assignment, null);

// Compare both personal projections, including the next frozen lesson, without relying on list order.
async function checkWork(bearer, expected) {
  const byEdition = (a, b) => a.number - b.number;
  for (const endpoint of ['/mytasks', '/paths']) {
    const work = await call(base, bearer, workspace + endpoint);
    assert.deepEqual([...(work.editionAssignments ?? [])].sort(byEdition), [...expected].sort(byEdition), endpoint);
  }
}
const initial = { pathId: path.id, editionId: edition, number: 1, title: course.title, total: 2, done: 0,
  assignedAt, nextIndex: 0, nextPageTitle: course.lessons[0].title };
await checkWork(member.token, [initial]);
await checkWork(token, []);
assert.deepEqual((await call(base, member.token, workspace + '/mytasks')).paths, []);
assert.deepEqual((await call(base, member.token, '/paths/' + path.id)).path.assignees, []);
await call(base, token, '/paths/' + path.id + '/assign', 'PATCH', { assignees: [member.user.id] });
const live = (await call(base, member.token, workspace + '/mytasks')).paths;
await call(base, member.token, editionUrl + '/receipts', 'PUT', { index: 0, userId: owner.id }, 400);
await call(base, token, editionUrl + '/receipts', 'PUT', { index: 1, userId: student }, 400);
const [receipt, replay] = await Promise.all([0, 1].map(() => learner.acknowledge(path.id, edition, 0)));
assert.deepEqual(receipt, replay);
assert.deepEqual((await client.read(path.id, edition)).edition.receipts, []);
assert.deepEqual((await call(base, member.token, '/paths/' + path.id)).progress, []);
assert.deepEqual((await call(base, member.token, workspace + '/mytasks')).paths, live);
const inProgress = { ...initial, done: 1, nextIndex: 1, nextPageTitle: course.lessons[1].title };
await checkWork(member.token, [inProgress]);
assert.deepEqual(await manager.listAssignments(path.id, edition), assigned);
const appended = await manager.assign(path.id, edition, [owner.id]);
const ownerTime = appended.assignments.find(row => row.userId === owner.id)?.assignedAt;
assert.ok(Number.isFinite(Date.parse(ownerTime)));
assert.equal(appended.assignments.length, 2);
assert.deepEqual(appended.assignments.find(row => row.userId === student), assigned.assignments[0]);
assert.deepEqual(await manager.assign(path.id, edition, [student]), appended);
const ownerReceipt = await session.acknowledge(path.id, edition, 1);
assert.deepEqual((await client.read(path.id, edition)).edition.receipts, [ownerReceipt.receipt]);
await call(base, member.token, editionUrl + '?userId=' + owner.id, 'GET', undefined, 400);
await call(base, token, editionUrl + '?userId=' + student, 'GET', undefined, 400);
await checkWork(token, [{ ...initial, assignedAt: ownerTime, done: 1 }]);
const source = await client.document(path.items[0].pageId);
assert.deepEqual((await client.impact(source.id)).courses, [{ id: path.id, title: path.title, latest: 1, changed: false }]);
await assert.rejects(reader.document(source.id), { status: 403 });
await client.save(source.id, source.revision, 'Use the green rack.');
assert.equal((await client.impact(source.id)).courses[0].changed, true);
await assert.rejects(client.publish(path.id, first.digest), { status: 409 });
const revised = await client.review(path.id);
assert.deepEqual(revised.changed, [0]);
const second = await client.publish(path.id, revised.digest);
assert.equal(second.edition.number, 2);
assert.equal((await learner.list(path.id, 2)).editions.length, 1);
const previous = (await learner.read(path.id, edition)).edition;
assert.deepEqual(previous.receipts, [receipt.receipt]);
assert.deepEqual(previous.assignment, { assignedAt });
assert.equal(previous.snapshot.lessons[0].markdown, source.markdown);
const fresh = (await learner.read(path.id, second.edition.id)).edition;
assert.deepEqual(fresh.receipts, []);
assert.equal(fresh.assignment, null);
assert.equal(fresh.snapshot.lessons[0].markdown, 'Use the green rack.');
assert.deepEqual(await manager.listAssignments(path.id, fresh.id), { assignments: [] });
const latest = await manager.assign(path.id, fresh.id, [student]);
const newTime = latest.assignments[0].assignedAt;
assert.ok(Number.isFinite(Date.parse(newTime)));
assert.deepEqual(latest, { assignments: [{ userId: student, assignedAt: newTime }] });
assert.deepEqual((await learner.read(path.id, fresh.id)).edition.assignment, { assignedAt: newTime });
assert.deepEqual(await manager.listAssignments(path.id, edition), appended);
assert.deepEqual((await learner.read(path.id, edition)).edition, previous);
const nextEdition = { ...initial, editionId: fresh.id, number: 2, assignedAt: newTime };
await checkWork(member.token, [inProgress, nextEdition]);
await learner.acknowledge(path.id, edition, 1);
await checkWork(member.token, [{ ...inProgress, done: 2, nextIndex: null, nextPageTitle: null }, nextEdition]);
await checkWork(token, [{ ...initial, assignedAt: ownerTime, done: 1 }]);
assert.deepEqual((await call(base, member.token, workspace + '/mytasks')).paths, live);
assert.deepEqual((await learner.read(path.id, fresh.id)).edition.receipts, []);
assert.deepEqual(await manager.listAssignments(path.id, edition), appended);
await call(base, member.token, '/spaces/' + foreign + '/settings', 'PATCH', { settings: { surfaces: { paths: true } } });
await deniedRoster(contentClient(base, foreign, assignmentGrant.token), 403);
await deniedRoster(contentClient(base, foreign, member.token), 404);
await call(base, member.token, '/v1/spaces/' + foreign + '/documents/' + source.id + '/impact', 'GET', undefined, 404);
await call(base, member.token, '/v1/spaces/' + foreign + '/courses/' + path.id + '/editions/' + edition, 'GET', undefined, 404);
const portable = JSON.parse(JSON.stringify(exportCourse(previous)));
assert.deepEqual(portable.course, course);
const target = destination ? (await setup(destination)).client : client;
const cloned = await importCourse(target, portable, randomUUID());
const copy = await target.review(cloned.id);
assert.notEqual(copy.snapshot.lessons[0].pageId, source.id);
assert.deepEqual(exportCourse(copy).course, portable.course);
assert.equal((await target.list(cloned.id)).editions.length, 0);
await call(base, token, workspace + '/settings', 'PATCH', { settings: { surfaces: { paths: false } } });
await assert.rejects(learner.read(path.id, edition), { status: 403 });
await deniedRoster(manager, 403);
await call(base, member.token, workspace + '/paths', 'GET', undefined, 403);
assert.deepEqual((await call(base, member.token, workspace + '/mytasks')).editionAssignments ?? [], []);
await call(base, token, '/auth/logout', 'POST');
await assert.rejects(client.document(doc.id), { status: 401 });
console.log('PASS: content discovery, grants, roles, revocation, scoped Markdown, retries, frozen editions, edition assignments, personal receipts, source impact, ' +
  (destination ? 'two-instance text round trip' : 'same-instance text round trip'));
