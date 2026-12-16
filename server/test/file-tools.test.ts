import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { test, type TestContext } from 'node:test';
import { pool } from '../src/db.js';
import type { Location } from '../src/files/storage.js';

// Select the local store without loading any operator-provided configuration.
// Its methods are replaced before calling any attachment tool.
const original = process.env;
process.env = { ...original };
delete process.env.SET_ATTACHMENT_STORAGE_FILE;
const { digest, storageFor } = await import('../src/files/storage.js');
const { FILE_TOOLS } = await import('../src/files/tools.js');
process.env = original;

function setup(t: TestContext) {
  process.env = { ...original, SET_DEPLOYMENT_MODE: 'cloud' };
  t.after(() => { process.env = original; });
  const ctx = { userId: randomUUID(), spaceId: randomUUID(), role: 'editor' };
  const member = { role: ctx.role, active: true };
  const file = {
    id: randomUUID(), spaceId: ctx.spaceId, name: 'notes.txt', mime: 'text/plain', path: 'internal-storage-path',
    size: 5, sha256: digest('Hello'), pending: false, data: Buffer.from('Hello'),
  };
  const store = storageFor(ctx.spaceId);
  assert.equal(store.destination, null);
  const outbound = t.mock.method(globalThis, 'fetch', async () => { throw Error('Unexpected network'); });
  t.after(() => { assert.equal(outbound.mock.callCount(), 0); });
  const put = t.mock.method(store, 'put', async (location: Location, data: Buffer) => {
    assert.equal(location.id, file.id);
    assert.equal(location.spaceId, ctx.spaceId);
    assert.equal(file.pending, true);
    file.data = Buffer.from(data);
  });
  const read = t.mock.method(store, 'read', async (location: Location) => {
    assert.equal(location.id, file.id);
    return Readable.from([file.data.subarray(0, 2), file.data.subarray(2)]);
  });
  t.mock.method(store, 'remove', async () => { throw Error('Unexpected storage cleanup'); });
  const reserve = t.mock.method(pool, 'connect', async () => ({
    release() {},
    async query(sql: string, params: unknown[]) {
      if (sql.includes('INSERT INTO files')) {
        const [id, spaceId, path, name, mime, size, objectStore, sha256] = params;
        Object.assign(file, { id, spaceId, path, name, mime, size, objectStore, sha256, pending: true });
      } else assert.match(sql, /^(BEGIN|COMMIT|SELECT id FROM spaces|SELECT destination FROM attachment_stores)/);
      return { rows: [] };
    },
  }));
  t.mock.method(pool, 'query', async (sql: string, params: unknown[]) => {
    if (sql.includes('FROM memberships')) {
      assert.match(sql, /cloud_active_spaces/);
      assert.deepEqual(params, [ctx.userId, ctx.spaceId]);
      return { rows: [member] };
    }
    if (sql.startsWith('UPDATE files SET pending_until=NULL')) {
      assert.deepEqual(params, [file.id, file.spaceId]);
      file.pending = false;
      return { rows: [file] };
    }
    assert.match(sql, /FROM files WHERE id=\$1 AND space_id=\$2 AND pending_until IS NULL/);
    assert.equal(params[1], ctx.spaceId);
    return { rows: params[0] === file.id && params[1] === file.spaceId && !file.pending ? [file] : [] };
  });
  const run = (name: string, args: unknown) => FILE_TOOLS.find(tool => tool.name === name)!.run(args, ctx);
  const upload = (name = 'notes.txt', base64 = 'SGVsbG8=') => run('upload_workspace_file', { name, base64 });
  const download = () => run('read_workspace_file', { fileId: file.id });
  const extract = () => run('extract_workspace_file', { fileId: file.id });
  return { run, upload, download, extract, ctx, member, file, put, read, reserve };
}

test('upload, read and repeatable draft extraction use the same completed attachment and only safe fields', async t => {
  const { upload, download, extract, ctx, member, file, put, reserve } = setup(t);
  for (const tool of FILE_TOOLS) {
    const write = tool.name === 'upload_workspace_file';
    assert.equal(tool.scope, write ? 'mcp:write' : 'mcp:read');
    assert.equal(tool.annotations.readOnlyHint, !write);
    assert.equal(tool.annotations.idempotentHint, !write);
  }
  const base64 = Buffer.from('Draft text').toString('base64');
  const created = await upload('Notes.MD', base64);
  const metadata = { id: file.id, name: 'Notes.MD', mime: 'text/markdown', size_bytes: 10, sha256: digest('Draft text') };
  assert.deepEqual(created, { file: metadata });
  assert.deepEqual(await download(), { file: metadata, base64 });
  const source = { kind: 'upload', id: file.id, title: 'Notes', text: 'Draft text', warnings: [] };
  assert.deepEqual(await extract(), { source });
  assert.deepEqual(await extract(), { source });
  ctx.role = member.role = 'viewer';
  assert.deepEqual(await download(), { file: metadata, base64 });
  await assert.rejects(upload(), /editor access/);
  await assert.rejects(extract(), /editor access/);
  assert.equal(reserve.mock.callCount(), 1);
  assert.equal(put.mock.callCount(), 1);
});

test('workspace, pending, membership and subscription checks precede file access', async t => {
  const { download, extract, upload, member, file, read, reserve } = setup(t);
  file.pending = true;
  await assert.rejects(download(), /not found/);
  file.pending = false;
  file.spaceId = randomUUID();
  await assert.rejects(download(), /not found/);
  await assert.rejects(extract(), /not found/);
  member.role = 'viewer';
  await assert.rejects(download(), /workspace access/);
  member.role = 'editor';
  member.active = false;
  await assert.rejects(download(), /workspace access/);
  await assert.rejects(upload(), /workspace access/);
  assert.equal(read.mock.callCount(), 0);
  assert.equal(reserve.mock.callCount(), 0);
});

test('invalid identifiers, paths, active content and noncanonical or oversized uploads never reach storage', async t => {
  const { run, upload, download, file, read, reserve } = setup(t);
  for (const name of ['../private.txt', 'C:\\tmp\\file', 'notes\n.txt', 'file.html', 'icon.SVG']) {
    await assert.rejects(upload(name), /plain file name/);
  }
  await assert.rejects(upload('notes.md', Buffer.from('<script>example</script>').toString('base64')), /active HTML/);
  for (const data of ['!!!=', 'SGVsbG8', 'data:text/plain;base64,SGVsbG8=', Buffer.alloc(10 * 1024 * 1024 + 1).toString('base64')]) {
    await assert.rejects(upload('file.txt', data), /base64/);
  }
  await assert.rejects(run('read_workspace_file', { fileId: file.id, spaceId: randomUUID() }), /UUID/);
  await assert.rejects(run('read_workspace_file', { fileId: '../file' }), /UUID/);
  file.mime = 'text/html; charset=utf-8';
  await assert.rejects(download(), /Unsupported/);
  file.size = 10 * 1024 * 1024 + 1;
  await assert.rejects(download(), /10 MiB/);
  assert.equal(read.mock.callCount(), 0);
  assert.equal(reserve.mock.callCount(), 0);
});

test('short, oversized and corrupt streams fail closed without exposing storage details', async t => {
  const { download, file, read, member } = setup(t);
  file.size = 4;
  await assert.rejects(download(), /unavailable or incomplete/);
  file.size = 6;
  await assert.rejects(download(), /integrity/);
  file.size = 5;
  file.sha256 = digest('other');
  await assert.rejects(download(), /integrity/);
  read.mock.mockImplementationOnce(async () => { throw Error('internal-storage-path'); });
  await assert.rejects(download(), { message: 'Attachment unavailable or incomplete.' });
  file.sha256 = digest(file.data);
  read.mock.mockImplementationOnce(async () => { member.active = false; return Readable.from([file.data]); });
  await assert.rejects(download(), /workspace access/);
});
