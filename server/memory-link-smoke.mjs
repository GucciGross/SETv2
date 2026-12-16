// Only run against a fresh disposable stack. No live providers or personal folders.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createHash } from 'node:crypto';

assert.equal(process.env.SET_DISPOSABLE_TEST, '1');
const port = Number(process.env.SET_TEST_PORT);
assert.ok(Number.isInteger(port) && port > 0 && port <= 65535);
const origin = 'http://127.0.0.1:' + port;
async function api(actor, path, data, status = 200, method = data ? 'POST' : 'GET') {
  const response = await fetch(origin + '/api' + path, {
    method,
    redirect: 'error',
    body: JSON.stringify(data),
    headers: {
      ...(actor && { authorization: 'Bearer ' + actor.token }),
      ...(data && { 'content-type': 'application/json' }),
    },
  });
  assert.equal(response.status, status, method + ' ' + path + ' returned ' + response.status);
  return response.json();
}
assert.ok((await api(null, '/ready')).ok);
const register = (name) =>
  api(null, '/auth/register', { name, email: randomUUID() + '@example.test', password: randomUUID() });
const owner = await register('Link owner');
const member = await register('Link editor');
const viewer = await register('Link viewer');
const sid = (await api(owner, '/spaces', { name: 'Memory lab' })).space.id;
const space = '/spaces/' + sid;
const url = space + '/memory-links';
for (const [who, role] of [
  [member, 'editor'],
  [viewer, 'viewer'],
]) {
  await api(owner, space + '/invite', { email: who.user.email, role });
}

const hash = (value) => createHash('sha256').update(value).digest('hex');
const root = hash('sample-folder');
const key = hash('field-guide.md');
const data = { name: 'Study vault', provider: 'obsidian', mode: 'browser' };
const other = await register('Second editor');
await api(owner, space + '/invite', { email: other.user.email, role: 'editor' });
await api(viewer, url, data, 403);
const cloud = (await api(member, url)).cloud;
for (const mode of ['relay', 'dropbox']) {
  if (!cloud[mode]) continue;
  const connect = space + '/memory-connect';
  const start = { action: 'start', mode, origin: cloud.origin };
  await api(viewer, connect, start, 403);
  await api(member, connect, { ...start, origin: 'https://other.example.test' }, 400);
  const { state, url: target } = await api(member, connect, start);
  const query = new URL(target).searchParams;
  assert.equal(query.get('state'), state);
  assert.equal(query.get('code_challenge_method'), 'S256');
  assert.equal(query.get('redirect_uri'), cloud.origin + '/memory/return/' + mode);
  // A pick before the provider returns cannot contact the provider or create a link.
  await api(member, connect, { action: 'pick', mode, state, index: 0 }, 409);
  await api(member, connect, { action: 'cancel', mode, state });
  assert.deepEqual((await api(member, url)).links, []);
}
const { id } = await api(member, url, data);
const link = url + '/' + id;
const sync = (actor, command, status = 200) => api(actor, link + '/sync', { root, command }, status);
const list = { op: 'list' };
await sync(member, list);
await sync(other, list, 403);
await sync(owner, list, 403);
const first = {
  op: 'put',
  key,
  title: 'Field guide',
  markdown: 'Only Saturn has these rings',
  expected: null,
};
await Promise.all([sync(member, first), sync(member, first)]);
const notes = (await api(member, link + '/notes')).notes;
assert.equal(notes.length, 1);
const noteId = notes[0].id;
const note = space + '/memory-notes/' + noteId;
assert.equal((await api(member, note)).markdown, first.markdown);
assert.deepEqual((await api(owner, space + '/pages')).pages, []);
await api(member, '/pages/' + noteId, undefined, 404);
const lookup = async (who) => {
  const path = '/v1' + space;
  const grant = await api(who, path + '/grants', { scopes: ['tools:call'], toolNames: ['recall_memory'] });
  return (await api(grant, path + '/tools/recall_memory', { arguments: { pageId: noteId } })).result.matches;
};
assert.deepEqual(await lookup(member), []);
const privacy = (managed, agents = true) => api(member, link, { managed, agents }, 200, 'PATCH');
await privacy(false);
assert.equal((await lookup(member))[0].excerpt, first.markdown);
for (const who of [other, owner, viewer]) {
  assert.deepEqual((await api(who, url)).links, []);
  await api(who, link + '/notes', undefined, 404);
  await api(who, note, undefined, 404);
  assert.deepEqual(await lookup(who), []);
}
const access = (who, audience, grants = [], status = 200) =>
  api(who, link + '/access', { audience, grants }, status, 'PUT');
await access(owner, 'members', [], 404);
await api(owner, link, { managed: true, agents: true }, 404, 'PATCH');
console.log(
  'PASS private by account, private from owners, excluded from shared pages and agent recall until enabled',
);
await privacy(true);
assert.equal((await api(owner, note)).editable, false);
await access(member, 'members', [], 403);
await access(owner, 'editors');
assert.equal((await api(other, note)).editable, false);
await api(viewer, note, undefined, 404);
await access(owner, 'members', [{ userId: other.user.id, permission: 'none' }]);
await api(other, note, undefined, 404);
assert.equal((await lookup(viewer))[0].linked, true);
const updated = { markdown: 'Blue atmosphere', revision: hash(first.markdown) };
await api(viewer, note, updated, 403, 'PATCH');
await access(owner, 'owners', [{ userId: viewer.user.id, permission: 'edit' }], 400);
await access(owner, 'owners', [{ userId: randomUUID(), permission: 'read' }], 400);
await access(owner, 'owners', [{ userId: other.user.id, permission: 'edit' }]);
assert.deepEqual(await lookup(viewer), []);
await api(other, note, updated, 200, 'PATCH');
await api(other, note, updated, 200, 'PATCH');
await api(member, note, { ...updated, markdown: 'Stale copy' }, 409, 'PATCH');
await sync(member, { ...first, expected: updated.revision, markdown: 'Stale folder' }, 409);
const expected = hash(updated.markdown);
assert.equal((await sync(member, { op: 'get', key, expected })).markdown, updated.markdown);
await sync(member, { op: 'ack', key, expected });
await sync(member, { ...first, expected, markdown: 'New local copy' });
assert.equal((await lookup(other))[0].excerpt, 'New local copy');
await privacy(false);
await privacy(true);
assert.deepEqual(await lookup(other), []);
await api(other, note, undefined, 404);
await api(owner, link, undefined, 404, 'DELETE');
console.log(
  'PASS owner routing, user overrides, role ceiling, agent revocation, guarded edits and two-way sync',
);
const win = await api(member, url, { ...data, mode: 'windows' });
const extension = await api(member, url, { ...data, mode: 'extension', provider: 'miyo' });
const plugin = await api(member, url, { ...data, mode: 'obsidian' });
const device = (pair, status = 200, command = list, folder = root) =>
  api({ token: pair.key }, '/memory-sync', { root: folder, command }, status);
for (const pair of [win, extension, plugin]) {
  assert.match(pair.key, /^setmem_[0-9a-f]{64}$/);
  assert.deepEqual((await device(pair)).entries, []);
  await device(pair, 409, list, hash('other-folder'));
}
await api(viewer, url, { ...data, mode: 'extension' }, 403);
await api(owner, link + '/pair', { mode: 'extension' }, 404);
await api(viewer, link + '/pair', { mode: 'obsidian' }, 403);
await device(extension, 200, first);
await device(extension, 200, first);
assert.equal((await device(extension)).entries.length, 1);
assert.deepEqual((await device(plugin)).entries, []);
assert.deepEqual(
  (await api(owner, url)).links.map((l) => l.id),
  [id],
);
const switched = await api(member, link + '/pair', { mode: 'obsidian' });
await sync(member, list, 403);
assert.equal((await device(switched)).entries[0].current, hash('New local copy'));
const replacement = await api(member, link + '/pair', { mode: 'extension' });
await device(switched, 403);
assert.equal((await device(replacement)).entries[0].current, hash('New local copy'));
assert.equal((await api(owner, note)).editable, false);
console.log(
  'PASS independent plugin and extension pairing, retries, retained notes and immediate key rotation',
);
await api(owner, space + '/members/' + member.user.id, { role: 'viewer' }, 200, 'PATCH');
for (const pair of [win, plugin, extension, replacement]) await device(pair, 403);
await api(owner, space + '/members/' + member.user.id, { role: 'editor' }, 200, 'PATCH');
for (const pair of [win, plugin, extension]) {
  await api(member, url + '/' + pair.id, undefined, 200, 'DELETE');
  await device(pair, 403);
}
await api(member, link, undefined, 200, 'DELETE');
await device(replacement, 403);
await api(member, note, undefined, 404);
console.log('PASS permission changes and disconnection stop device access');
