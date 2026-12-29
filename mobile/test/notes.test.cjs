const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { load, offlineClient } = require('./harness.cjs');

const user = () => ({ origin: 'https://workspace.example.test', token: 'synthetic', userId: randomUUID() });
const space = { id: randomUUID(), role: 'editor' };
const note = {
  id: randomUUID(),
  baseId: randomUUID(),
  content: null,
  archived: false,
  title: 'Trail',
  markdown: 'Look up.',
};

function client(
  reply = () => {
    throw Error('Unexpected network call');
  },
) {
  const calls = [];
  const session = {
    request: async (s, path, body, method) => {
      calls.push({ path, body, method });
      return reply(path, body, method);
    },
  };
  const { offline, sql } = offlineClient(session);
  const notes = load('../notes.ts', {
    './offline': offline,
    './session': session,
    'expo-crypto': { randomUUID },
  });
  return { ...notes, ...offline, calls, sql };
}

test('a private draft cannot enter an older shared queue, reappear for another actor or survive sign out', async () => {
  const c = client();
  const s = user();
  const draft = { ...c.draftFor(s, space), title: 'Private trip' };
  const next = { ...draft, markdown: 'Meet by the last tree.' };
  await Promise.all([draft, next].map((value) => c.keepPrivateDraft(s, space.id, draft.localId, value)));
  assert.equal(await c.hasPrivateDrafts(s), true);
  assert.equal(await c.hasPrivateDrafts(user()), false);
  assert.deepEqual(await c.privateDrafts({ ...s }, space.id), [next]);
  assert.deepEqual(await c.privateDrafts({ ...s, origin: 'https://other.example.test' }, space.id), []);
  assert.deepEqual(await c.privateDrafts(user(), space.id), []);
  assert.deepEqual(await c.privateDrafts(s, randomUUID()), []);
  assert.deepEqual(await c.drafts(s, space.id), []);
  assert.equal(await c.flush(s, space.id), 0);
  for (const table of ['writing', 'pending', 'edits', 'cache'])
    assert.equal(c.sql.prepare('SELECT count(*) AS n FROM ' + table).get().n, 0);
  assert.equal(c.calls.length, 0);
  await c.closeOfflineSession(s);
  await assert.rejects(c.keepPrivateDraft(s, space.id, next.localId, next));
  assert.equal(await c.hasPrivateDrafts({ ...s }), false);
  assert.deepEqual(await c.privateDrafts({ ...s }, space.id), []);
});

test('restoring access cannot bring back private drafts cleared on role loss', async () => {
  const c = client();
  const s = user();
  const other = { ...space, id: randomUUID() };
  for (const workspace of [space, other]) {
    const draft = { ...c.draftFor(s, workspace), title: 'First draft' };
    await c.keepPrivateDraft(s, workspace.id, draft.localId, draft);
  }
  await c.restoreWriting(s, [space, { ...other, role: 'viewer' }]);
  await c.restoreWriting(s, [space, other]);
  assert.equal((await c.privateDrafts(s, space.id)).length, 1);
  assert.equal((await c.privateDrafts(s, other.id)).length, 0);
  await c.restoreWriting(s, []);
  assert.equal(await c.hasPrivateDrafts(s), false);
});

test('private operations require the matching account and personal HTTPS session', async () => {
  const c = client();
  const s = user();
  const send = c.prepareNote({ ...c.draftFor(s, space), title: 'Private' });
  for (const changed of [{ connection: {} }, { userId: undefined }, { origin: 'http://localhost' }]) {
    const invalid = { ...s, ...changed };
    assert.throws(() => c.draftFor(invalid, space));
    await assert.rejects(c.findNotes(invalid, space, 'search'));
    await assert.rejects(c.openNote(invalid, space, note.id));
    await assert.rejects(c.savePrivateNote(invalid, space, send));
  }
  await assert.rejects(c.savePrivateNote(user(), space, send));
  await assert.rejects(c.savePrivateNote(s, { ...space, id: randomUUID() }, send));
  await assert.rejects(c.savePrivateNote(s, { ...space, role: 'viewer' }, send));
  await assert.rejects(c.openNote(s, space, '../pages'));
  assert.throws(() => c.draftFor(s, space, { ...note, content: { type: 'doc' } }));
  assert.throws(() => c.draftFor(s, space, { ...note, archived: true }));
  assert.equal(c.calls.length, 0);
});

test('after a lost response a fresh login context replays the original Markdown edit exactly', async () => {
  const c = client(() => {
    if (c.calls.length === 1) throw new TypeError('Connection interrupted.');
    return { note: { ...note, baseId: randomUUID(), title: 'Renamed elsewhere', markdown: 'Changed' } };
  });
  const s = user();
  const command = c.prepareNote({ ...c.draftFor(s, space, note), markdown: 'Changed' });
  await assert.rejects(c.savePrivateNote(s, space, command));
  const [restored] = await c.privateDrafts({ ...s }, space.id);
  const saved = await c.savePrivateNote(s, space, c.prepareNote(restored));
  assert.equal(saved.title, 'Renamed elsewhere');
  assert.deepEqual(c.calls[0], c.calls[1]);
  assert.deepEqual(c.calls[0], {
    path: '/spaces/' + space.id + '/notes/' + note.id,
    method: 'PATCH',
    body: { baseId: note.baseId, requestId: command.attempt, changes: { markdown: 'Changed' } },
  });
  assert.deepEqual(await c.privateDrafts(s, space.id), []);
});

test('an invalid receipt and a version conflict both leave the draft available', async () => {
  const s = user();
  const c = client(() => {
    if (c.calls.length === 1) return { note: { ...note, id: randomUUID() } };
    throw Object.assign(Error('Conflict'), { status: 409 });
  });
  const command = c.prepareNote({ ...c.draftFor(s, space, note), title: 'Path' });
  await assert.rejects(c.savePrivateNote(s, space, command));
  await assert.rejects(c.savePrivateNote(s, space, command), { status: 409 });
  assert.deepEqual(await c.privateDrafts(s, space.id), [command]);
});

test('search terms stay in the POST body and restricted data never enters the shared page cache', async () => {
  const c = client(() => ({ notes: [], nextOffset: null }));
  assert.deepEqual(await c.findNotes(user(), space, 'private content', 100), { notes: [], nextOffset: null });
  assert.equal(c.calls[0].path, '/spaces/' + space.id + '/notes/search');
  assert.deepEqual(c.calls[0].body, { search: 'private content', offset: 100, trashed: '0' });
  assert.equal(c.sql.prepare('SELECT count(*) AS n FROM sqlite_schema WHERE name=?').get('cache').n, 0);
});
