const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness.cjs');
const reading = load('../reading.ts', {});
const session = { token: 'local-session', origin: 'https://set.example.test' };
const path = '/api/files/65bc7c72-490d-46c0-9870-09677bdd710f';

function fixture({ status = 200, space = 'vault', name = 'Press proof 50%.pdf', interrupt = false } = {}) {
  const state = { calls: [], shared: [], bytes: [], removed: false };
  class Directory {
    create() {}
    delete() { state.removed = true; }
  }
  class File {
    constructor(_, filename) { this.uri = 'file:///cache/' + filename; }
    create() {}
    writableStream() { return new WritableStream({ write(bytes) { state.bytes.push(...bytes); } }); }
  }
  const api = load('../attachments.ts', {
    './reading': reading,
    'expo-crypto': { randomUUID: () => 'synthetic' },
    'expo-file-system': { File, Directory, Paths: { cache: 'cache' } },
    'expo-sharing': { shareAsync: async url => { state.shared.push(url); } },
    'expo/fetch': { fetch: async (url, options) => {
      state.calls.push(url);
      assert.equal(options.credentials, 'omit');
      assert.equal(options.redirect, 'error');
      assert.equal(options.headers.Authorization, 'Bearer ' + session.token);
      const bytes = interrupt ? new ReadableStream({
        pull(c) { c.error(new Error('interrupted')); },
      }) : new Uint8Array([0, 25, 127, 255]);
      return new Response(bytes, { status, headers: {
        'X-SET-File-Space': space, 'Content-Disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(name),
      } });
    } },
  });
  const share = (s = session, href = path) => api.shareAttachment(s, 'vault', href, new AbortController().signal);
  return { share, state };
}

test('stream only the scoped server file into sharing and remove the temporary copy', async () => {
  const { share, state } = fixture();
  await share();
  assert.deepEqual(state.calls, [session.origin + path + '?spaceId=vault']);
  assert.deepEqual(state.bytes, [0, 25, 127, 255]);
  assert.deepEqual(state.shared, ['file:///cache/Press proof 50%.pdf']);
  assert.equal(state.removed, true);
});

test('paired sessions, external targets and query strings cannot initiate a transfer', async () => {
  const { share, state } = fixture();
  await share({ ...session, connection: {} });
  await share({ ...session, origin: 'http://set.example.test' });
  for (const input of ['https://elsewhere.example.test' + path, path + '?share=x', path + '/..']) {
    await share(session, input);
  }
  assert.deepEqual(state.calls, []);
});

test('revocation, wrong workspace, unsafe filenames and partial downloads never open the sheet', async () => {
  for (const options of [{ status: 403 }, { status: 404 }, { space: 'other' }, { space: '' },
    { name: '..' }, { name: '../cover' }, { name: 'cover\\proof' }, { name: 'proof\u202eexe' }]) {
    const { share, state } = fixture(options);
    assert.ok(await share());
    assert.deepEqual(state.shared, []);
  }
  const { share, state } = fixture({ interrupt: true });
  await assert.rejects(share(), /interrupted/);
  assert.equal(state.removed, true);
  assert.deepEqual(state.shared, []);
});
