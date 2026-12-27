const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness.cjs');

const item = { value: 'content://files/1', shareType: 'file', mimeType: 'application/octet-stream' };
const source = 'file:///cache/expo-sharing/Proof%2007.pdf';
const uuid = '34ec7787-1ee8-4061-9aee-f1bf77db8167';
const staged = 'file:///cache/set-inbox-' + uuid;

function inbox(overrides = {}) {
  const state = { pending: [item], copies: [], moves: [], removed: [], cache: [] };
  class File {
    constructor(...parts) { this.uri = parts.map(p => p.uri ?? p).join('/'); }
    get name() { return this.uri.split('/').pop(); }
    get exists() { return state.cache.includes(this.uri); }
    async move(to) { state.moves.push([this.uri, to.uri]); }
    async copy(to) {
      state.copies.push([this.uri, to.uri]);
      await state.onCopy?.();
    }
    delete() { state.removed.push(this.uri); }
  }
  class Directory {
    constructor(name) { this.name = name; }
    delete() { state.removed.push(this.name); }
  }
  const api = load('../incoming.ts', {
    'expo-crypto': { randomUUID: () => uuid },
    'expo-file-system': { File, Directory, Paths: { cache: {
      uri: 'file:///cache', list: () => [
        ...state.cache.map(uri => new File(uri)), ...(state.folders ?? []).map(name => new Directory(name)),
      ],
    } } },
    'expo-sharing': {
      getSharedPayloads: () => state.pending,
      getResolvedSharedPayloadsAsync: async () => [{ ...item, contentUri: source, ...overrides }],
      clearSharedPayloads: () => { state.pending = []; },
    },
  });
  return { ...api, state };
}

test('a shared file keeps its original name and type until upload, even after another share', async () => {
  const { state, takeSharedFile, discardIncoming, removeAttachment } = inbox({
    contentUri: source.replace('file:///', 'file:/'), originalName: 'Épreuve 50%.pdf', contentMimeType: 'application/pdf',
  });
  state.onCopy = () => assert.equal(state.pending[0], item);
  const attachment = await takeSharedFile(item, () => true);
  assert.deepEqual(attachment, { name: 'Épreuve 50%.pdf', type: 'application/pdf', requestId: uuid });
  assert.deepEqual(state.copies, [[source, staged]]);
  assert.equal(state.pending.length, 0);
  state.pending = [{ shareType: 'text', value: 'Additional note' }];
  assert.equal(discardIncoming(), true);
  assert.equal(discardIncoming(), false);
  assert.deepEqual(state.removed, []);
  removeAttachment(attachment);
  assert.deepEqual(state.removed, [staged]);
});

test('a failed copy can be retried and an encoded local basename is decoded once', async () => {
  const { state, takeSharedFile } = inbox();
  state.onCopy = () => { throw Error('No space'); };
  await assert.rejects(takeSharedFile(item, () => true), /No space/);
  assert.equal(state.pending[0], item);
  assert.deepEqual(state.removed, [staged]);
  state.onCopy = undefined;
  assert.equal((await takeSharedFile(item, () => true)).name, 'Proof 07.pdf');
  assert.equal(state.pending.length, 0);
});

test('a newer share or loss of focus prevents a late copy from being attached', async () => {
  const { state, takeSharedFile } = inbox();
  assert.equal(await takeSharedFile(item, () => false), undefined);
  assert.equal(state.copies.length, 0);
  const next = { ...item, value: 'content://files/2' };
  state.onCopy = () => { state.pending = [next]; };
  assert.equal(await takeSharedFile(item, () => true), undefined);
  assert.deepEqual(state.removed, [staged]);
  assert.equal(state.pending[0], next);
});

test('dismissing a failed import releases its slot without removing a newer share or the original', async () => {
  const { state, takeSharedFile, discardIncoming } = inbox({ contentUri: null });
  await assert.rejects(takeSharedFile(item, () => true));
  assert.equal(discardIncoming(item), true);
  assert.deepEqual(state.pending, []);
  const next = { ...item, value: 'content://files/2' };
  for (const newer of [next, { ...item, shareType: 'text' }]) {
    state.pending = [newer];
    assert.equal(discardIncoming(item), false);
    assert.deepEqual(state.pending, [newer]);
  }
  assert.deepEqual(state.removed, []);
});

test('a share must resolve to a local copy of the selected item', async () => {
  for (const override of [{ contentUri: null }, { contentUri: 'https://example.test/1' },
    { contentUri: 'file://host/path' }, { value: 'content://files/2' }]) {
    const { state, takeSharedFile } = inbox(override);
    await assert.rejects(takeSharedFile(item, () => true));
    assert.equal(state.copies.length, 0);
  }
});

test('signing out clears all workspace shares and any unhandled viewer share, leaving picker files alone', () => {
  const { state, endSharing } = inbox();
  const notes = new Map([
    ['editor', { attachment: { requestId: uuid } }],
    ['owner', { attachment: { requestId: 'picked', uri: 'file:///documents/local.pdf' } }],
  ]);
  endSharing(notes);
  assert.equal(notes.size, 0);
  assert.equal(state.pending.length, 0);
  assert.deepEqual(state.removed, [staged]);
});

test('only a private DocumentPicker copy may move, even when the source has a familiar name', async () => {
  const { state, stagePickedFile, stagedFile } = inbox();
  const picked = { uri: 'file:///cache/DocumentPicker/7.pdf', name: 'Cover.pdf', mimeType: 'application/pdf' };
  assert.deepEqual(await stagePickedFile(picked), { name: 'Cover.pdf', type: 'application/pdf', requestId: uuid });
  assert.deepEqual(state.moves, [[picked.uri, staged]]);
  const original = 'file:///documents/DocumentPicker/7.pdf';
  await stagePickedFile({ ...picked, uri: original });
  assert.deepEqual(state.copies, [[original, staged]]);
  assert.deepEqual(state.removed, []);
  assert.throws(() => stagedFile('../original'));
});

test('on restart, keep a staged attachment, prune orphans and flag missing bytes without dropping text', () => {
  const { state, recoverAttachments } = inbox();
  const orphan = staged.slice(0, -1) + '8';
  const note = { body: 'Check the spine', attachment: { requestId: uuid, name: 'Fold.pdf' } };
  const notes = new Map([['editor', note]]);
  state.cache = [staged, orphan, staged + '.pdf', 'file:///cache/set-inbox-mine', 'file:///cache/notes'];
  state.folders = ['DocumentPicker', 'set-inbox-' + uuid, 'set-outbox-old', 'set-outbox-' + uuid];
  recoverAttachments(notes);
  assert.equal(note.attachment.missing, false);
  assert.deepEqual(state.removed, [orphan, 'set-outbox-' + uuid]);
  state.cache = [];
  recoverAttachments(notes);
  assert.equal(note.attachment.missing, true);
  assert.equal(note.body, 'Check the spine');
  assert.equal(note.attachment.requestId, uuid);
});
