import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { config } from '../src/config.js';
import { authorization, grant, provider, random, settings } from '../src/spaces/memoryProviders.js';
import { openSecret, sealSecret } from '../src/spaces/memorySecrets.js';

const fixture = { id: 'Vault', name: 'Vault', writable: true };
const json = (obj: unknown) => Response.json(obj);

test('offline consent uses PKCE, distinct callbacks, per-provider tokens and per-link encryption', async () => {
  const orig = { appUrl: config.appUrl, jwtSecret: config.jwtSecret };
  const key = process.env.SET_DROPBOX_APP_KEY;
  try {
    config.appUrl = 'https://set.example.test';
    config.jwtSecret = random();
    process.env.SET_DROPBOX_APP_KEY = 'demo-app';
    for (const mode of ['relay', 'dropbox'] as const) {
      const state = random(),
        verifier = random();
      const url = new URL(authorization(mode, state, verifier));
      assert.equal(url.searchParams.get('state'), state);
      assert.equal(
        url.searchParams.get('code_challenge'),
        createHash('sha256').update(verifier).digest('base64url'),
      );
      assert.equal(url.searchParams.get('redirect_uri'), config.appUrl + '/memory/return/' + mode);
      assert.equal(url.searchParams.get('client_id'), settings()[mode]);
      assert.ok(!url.href.includes(verifier));
      const auth = await grant(mode, { code: 'fixture', verifier }, async (_, init) => {
        assert.equal(init!.redirect, 'error');
        assert.equal((init!.body as URLSearchParams).get('code_verifier'), verifier);
        return json({
          access_token: 'access',
          refresh_token: 'original',
          expires_in: 60,
          account_id: 'test',
        });
      });
      const fresh = await grant(mode, auth, async (_, init) => {
        assert.equal((init!.body as URLSearchParams).get('refresh_token'), 'original');
        return json({ access_token: 'next', refresh_token: 'rotated' });
      });
      assert.equal(fresh.refresh, 'rotated');
      const sealed = sealSecret('memory-cloud', 'sample', fresh);
      assert.ok(!sealed.includes('rotated'));
      assert.deepEqual(openSecret('memory-cloud', 'sample', sealed), fresh);
      assert.throws(() => openSecret('memory-cloud', 'other', sealed));
      assert.throws(() => openSecret('memory-pending', 'sample', sealed));
    }
    config.appUrl = 'http://example.test';
    assert.equal(settings().relay, '');
    assert.equal(settings().dropbox, '');
  } finally {
    Object.assign(config, orig);
    if (key) process.env.SET_DROPBOX_APP_KEY = key;
    else delete process.env.SET_DROPBOX_APP_KEY;
  }
});

test('Miyo isolates folder prefixes, rejects partial listings and checks live write access', async () => {
  let writable = true;
  let total = 3;
  let value = 'Original';
  const client = provider('relay', 'access', async (url, init) => {
    assert.equal(url, 'https://relay.miyo.md/mcp');
    const { method, id, params } = JSON.parse(String(init?.body));
    if (method === 'initialize') return json({ id, result: { protocolVersion: '2025-06-18' } });
    if (method === 'notifications/initialized') return new Response(null, { status: 202 });
    const args = params.arguments;
    let text = '';
    if (params.name === 'list_folders')
      text = '- Vault  (1 file)' + (writable ? '  [allow_writes: true]' : '');
    if (params.name === 'list_files') {
      assert.equal(args.file_path, 'Vault/');
      const files = ['Vault/Notes/Sky.md', 'Other/Vault/Notes.md', 'Vault/.hidden/key.md'];
      text =
        'Found 3 of ' +
        total +
        ' file(s):\n\n' +
        files.map((f, i) => i + 1 + '. ' + f + ' (Title)\n   Modified: 2026-01-01  Chunks: 1').join('\n');
    }
    if (params.name === 'read_file' || params.name === 'edit_file') {
      assert.equal(args.file_path, 'Vault/Notes/Sky.md');
      if (params.name === 'edit_file') {
        assert.equal(args.old_text, value);
        value = args.new_text;
      }
      text = value;
    }
    assert.ok(text);
    return new Response(
      'event: message\ndata: ' +
        JSON.stringify({ id, result: { content: [{ type: 'text', text }] } }) +
        '\n\n',
      { headers: { 'content-type': 'text/event-stream' } },
    );
  });
  const files = await client.files(fixture);
  assert.deepEqual(
    files.map((f) => f.path),
    ['Notes/Sky.md'],
  );
  assert.equal(await files[0].read(), 'Original');
  await files[0].write('Original', 'Edited');
  assert.equal(value, 'Edited');
  value = 'Concurrent edit';
  await assert.rejects(files[0].write('Edited', 'Stale'));
  assert.equal(value, 'Concurrent edit');
  total = 4;
  await assert.rejects(client.files(fixture));
  writable = false;
  assert.equal((await client.folders())[0].writable, false);
  await assert.rejects(client.files(fixture));
});

test('Dropbox paginates, filters siblings and stops on a moved file or revision conflict', async () => {
  let rev = 'a';
  const folder = { '.tag': 'folder', id: 'id:1', path_lower: '/vault', path_display: '/Vault' };
  const file = {
    '.tag': 'file',
    id: 'id:2',
    rev: 'a',
    path_lower: '/vault/sky.md',
    path_display: '/Vault/Sky.md',
  };
  let writes = 0;
  const client = provider('dropbox', 'access', async (url, init) => {
    const path = String(url).split('/').pop();
    if (path === 'get_metadata')
      return json(JSON.parse(String(init?.body)).path === folder.id ? folder : { ...file, rev });
    if (path === 'list_folder') return json({ entries: [], has_more: true, cursor: 'next' });
    if (path === 'continue')
      return json({ entries: [file, { ...file, path_lower: '/vault2/sky.md' }], has_more: false });
    if (path === 'download')
      return new Response('Sample', { headers: { 'Dropbox-API-Result': JSON.stringify(file) } });
    assert.equal(path, 'upload');
    const args = JSON.parse((init!.headers as Record<string, string>)['Dropbox-API-Arg']);
    assert.deepEqual(args.mode, { '.tag': 'update', update: 'a' });
    assert.equal(args.autorename, false);
    writes++;
    return new Response(null, { status: 409 });
  });
  const files = await client.files({ ...fixture, id: folder.id });
  assert.equal(files[0].id,file.id);
  assert.deepEqual(
    files.map((f) => f.path),
    ['Sky.md'],
  );
  assert.equal(await files[0].read(), 'Sample');
  await assert.rejects(files[0].write('Sample', 'Remote edit'));
  rev = 'b';
  await assert.rejects(files[0].write('Sample', 'Stale'));
  assert.equal(writes, 1);
});
