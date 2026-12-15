import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { digest, ObjectStorage, parseStorageFile, storageFor, StorageError } from '../src/files/storage.js';

const tenant = 'af555555-eeee-4abc-8ffa-111111111111';
const other = randomUUID();
const bucket = {
  endpoint: 'https://example.invalid', bucket: 'palette', region: 'auto',
  accessKeyId: randomUUID(), secretAccessKey: randomUUID(), quotaBytes: 1024, direct: true,
};

test('managed S3 and per-workspace overrides are explicit, canonical and credential independent', () => {
  const managed = parseStorageFile(JSON.stringify({ default: bucket }));
  const byos = parseStorageFile(JSON.stringify({ default: 'local', spaces: { [tenant]: bucket } }));
  const rotated = parseStorageFile(JSON.stringify({ default: { ...bucket, secretAccessKey: randomUUID() } }));
  const store = storageFor(tenant, byos);
  assert.equal(store.destination, storageFor(tenant.toUpperCase(), byos).destination);
  assert.equal(store.destination, storageFor(other, managed).destination);
  assert.equal(store.destination, storageFor(tenant, rotated).destination);
  assert.notEqual(store.destination, storageFor(other, byos).destination);
  assert.equal(storageFor(other, byos).destination, null);
  assert.throws(() => storageFor('../outside', byos));
});

test('invalid secret files never expose values or silently enable local writes', () => {
  const bad = [
    { endpoint: 'http://insecure.invalid' }, { endpoint: 'https://user@example.invalid' },
    { endpoint: 'https://example.invalid/subpath' }, { endpoint: 'https://example.invalid?secret=bad' },
    { bucket: '../other' }, { secretAccessKey: '' }, { accidental: true }, { quotaBytes: 0 },
  ];
  for (const patch of bad) {
    const raw = JSON.stringify({ default: 'local', spaces: { [tenant]: { ...bucket, ...patch } } });
    assert.throws(() => parseStorageFile(raw), { message: 'Invalid SET attachment storage configuration' });
  }
  assert.throws(() => parseStorageFile(JSON.stringify({ default: 'local', spaces: { [tenant.toUpperCase()]: bucket } })));
  assert.throws(() => parseStorageFile('{"default":"' + bucket.secretAccessKey), { message: 'Invalid SET attachment storage configuration' });
});

test('a short-lived upload signs exact tenant, length, checksum and create-only condition', async () => {
  const store = new ObjectStorage(bucket);
  const id = randomUUID();
  const file = { id, spaceId: tenant, objectStore: store.destination, path: store.path(tenant, id), size: 4, sha256: digest('test') };
  const ticket = await store.presign(file);
  const url = new URL(ticket.url);
  assert.equal(url.pathname, '/palette/set/v1/' + tenant + '/files/' + id);
  assert.equal(url.searchParams.get('X-Amz-Expires'), '300');
  assert.equal(url.searchParams.get('X-Amz-SignedHeaders'), 'content-length;host;if-none-match;x-amz-checksum-sha256');
  assert.equal(ticket.headers['if-none-match'], '*');
  assert.equal(ticket.headers['x-amz-checksum-sha256'], Buffer.from(file.sha256,'hex').toString('base64'));
  assert.ok(!JSON.stringify(ticket).includes(bucket.secretAccessKey));
  await assert.rejects(store.presign({ ...file, spaceId: other }), StorageError);
  await assert.rejects(store.presign({ ...file, id: randomUUID() }), StorageError);
  await assert.rejects(store.presign({ ...file, objectStore: digest('another') }), StorageError);
  await assert.rejects(new ObjectStorage({ ...bucket, direct: false }).presign(file), StorageError);
});
