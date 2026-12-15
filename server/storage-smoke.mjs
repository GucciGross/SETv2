// SET_DISPOSABLE_TEST=1 node --import tsx storage-smoke.mjs
// Never accept a database, endpoint, bucket, profile or credentials from the caller.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { cpSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import multipart from '@fastify/multipart';
import { AwsClient } from 'aws4fetch';
import AdmZip from 'adm-zip';

if (process.env.SET_DISPOSABLE_TEST !== '1') throw Error('Set SET_DISPOSABLE_TEST=1 to start fresh loopback test services.');
const dir = mkdtempSync(join(tmpdir(), 'set-attachments-'));
const previousEnv = process.env;
const project = 'set-storage-' + randomBytes(6).toString('hex');
const password = randomBytes(24).toString('hex');
const accessKeyId = randomBytes(9).toString('hex');
const secretAccessKey = randomBytes(16).toString('hex');
const compose = (...args) => execFileSync('docker', ['compose', '-p', project, '-f', 'compose.yaml', ...args], {
  cwd: dir, encoding: 'utf8',
  env: { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('COMPOSE_'))),
    POSTGRES_PASSWORD: password, RUSTFS_ACCESS_KEY: accessKeyId, RUSTFS_SECRET_KEY: secretAccessKey },
});
writeFileSync(join(dir, 'compose.yaml'), `
services:
  db:
    image: pgvector/pgvector@sha256:e6d8e5e37ceb25639628e11ca011b90ff6f2b7beb9c2698b2575f3b0038a4c30
    ports: ["127.0.0.1::5432"]
    environment: [POSTGRES_PASSWORD, POSTGRES_USER=set, POSTGRES_DB=set]
    tmpfs: [/var/lib/postgresql/data]
  s3:
    image: rustfs/rustfs@sha256:9ca9559533b537d10482fe923288b676ad08f92a7069d9a17327fbae3cab688b
    ports: ["127.0.0.1::9000"]
    environment: [RUSTFS_ACCESS_KEY, RUSTFS_SECRET_KEY, RUSTFS_CONSOLE_ENABLE=false]
    tmpfs: ["/data:mode=1777"]
`);
const address = (service, port) => {
  const authority = compose('port', service, String(port)).trim();
  assert.match(authority, /^127\.0\.0\.1:\d+$/);
  return authority;
};
async function ready(check) {
  for (let i = 0; i < 60; i++) {
    try { if (await check()) return; } catch {}
    await wait(500);
  }
  throw Error('Disposable service did not become ready.');
}

const app = Fastify();
const sockets = new Set();
let offline = false;
let upstream;
let pool;
const proxy = createServer(client => {
  if (offline) return client.destroy();
  const destination = connect(upstream, '127.0.0.1');
  sockets.add(client);
  client.on('close', () => { sockets.delete(client); destination.destroy(); });
  destination.on('error', () => client.destroy());
  client.on('error', () => destination.destroy());
  client.pipe(destination).pipe(client);
});

try {
  compose('up', '-d', '--build');
  upstream = Number(address('s3', 9000).split(':')[1]);
  await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve));
  const endpoint = 'http://127.0.0.1:' + proxy.address().port;
  const s3 = new AwsClient({ accessKeyId, secretAccessKey, region: 'us-east-1', service: 's3', retries: 0 });
  const root = endpoint + '/private-assets';
  await ready(async () => (await s3.fetch(root, { method: 'PUT', signal: AbortSignal.timeout(2000) })).ok);
  const a = randomUUID(), b = randomUUID();
  const file = join(dir, 'credentials.json');
  writeFileSync(file, JSON.stringify({
    default: 'local',
    spaces: { [a]: { endpoint, bucket: 'private-assets', accessKeyId, secretAccessKey, region: 'us-east-1',
      direct: true, quotaBytes: 8 * 1024 * 1024 } },
  }), { mode: 0o600 });
  const database = address('db', 5432);
  process.env = {
    TELEMETRY_ENABLED: '0', SET_ATTACHMENT_STORAGE_FILE: file, DATA_DIR: join(dir, 'data'),
    JWT_SECRET: randomBytes(32).toString('hex'), DATABASE_URL: `postgres://set:${password}@${database}/set`,
  };
  const db = await import('./src/db.ts');
  pool = db.pool;
  const { q, one } = db;
  const { migrate } = await import('./src/migrate.ts');
  await ready(() => one('SELECT 1'));
  const previous = join(dir, 'previous');
  cpSync(fileURLToPath(new URL('./sql/', import.meta.url)), previous, {
    recursive: true, filter: name => !/\d+_.*\.sql$/.test(name) || Number(name.match(/(\d+)_.*\.sql$/)[1]) <= 109,
  });
  await migrate(pool, previous);
  const { signToken } = await import('./src/lib/tokens.ts');
  async function user(name) {
    const row = await one("INSERT INTO users(name,email,password_hash) VALUES ($1,$2,'disabled') RETURNING id,name,email", [name, name+'@example.test']);
    return { ...row, token: signToken(row) };
  }
  const alice = await user('alice'), bob = await user('bob'), editor = await user('editor'), viewer = await user('viewer');
  await q("INSERT INTO spaces(id,name,owner_id) VALUES ($1,'Art',$2),($3,'Music',$4)", [a, alice.id, b, bob.id]);
  await q("INSERT INTO memberships(space_id,user_id,role) VALUES ($1,$2,'owner'),($3,$4,'owner'),($1,$5,'editor'),($1,$6,'viewer')",
    [a, alice.id, b, bob.id, editor.id, viewer.id]);
  const legacy = join(dir, 'legacy.bin');
  writeFileSync(legacy, 'legacy');
  const old = await one("INSERT INTO files(space_id,name,path,size_bytes) VALUES ($1,'legacy',$2,6) RETURNING id", [a, legacy]);
  await migrate();
  const { installSessionGuard } = await import('./src/auth/session.ts');
  const { installAssetAccess } = await import('./src/files/access.ts');
  const { fileRoutes } = await import('./src/files/routes.ts');
  const { pageRoutes } = await import('./src/pages/routes.ts');
  const { importZipRoutes } = await import('./src/team/importZip.ts');
  const { cleanPendingUploads } = await import('./src/files/attachments.ts');
  const { importFile } = await import('./src/library/import.ts');
  installSessionGuard(app);
  installAssetAccess(app);
  await app.register(multipart);
  await app.register(fileRoutes, { prefix: '/api' });
  await app.register(pageRoutes, { prefix: '/api' });
  await app.register(importZipRoutes, { prefix: '/api' });
  const base = (await app.listen({ host: '127.0.0.1', port: 0 })) + '/api';
  const call = (user, path, body) => fetch(base + path, {
    method: body ? 'POST' : 'GET', headers: { authorization: 'Bearer ' + user.token,
      ...(!body || body instanceof FormData ? {} : { 'content-type': 'application/json' }) },
    body: body instanceof FormData ? body : JSON.stringify(body),
  });
  const attachment = id => '/files/' + id;
  const files = id => '/spaces/' + id + '/files';
  const upload = (user, path, bytes, name = 'palette.png') => {
    const form = new FormData();
    form.append('files', new Blob([bytes], { type: 'image/png' }), name);
    return call(user, path, form);
  };
  const expectStatus = async (promise, status) => {
    const response = await promise;
    assert.equal(response.status, status);
    return response;
  };
  assert.equal(await (await call(alice, attachment(old.id))).text(), 'legacy');
  assert.equal((await (await call(bob, files(b) + '/storage')).json()).provider, 'local');
  const local = await (await expectStatus(upload(bob, files(b), 'local'), 200)).json();
  assert.equal(await (await call(bob, attachment(local.files[0].id))).text(), 'local');
  await expectStatus(upload(viewer, files(a), 'denied'), 403);
  await expectStatus(upload(bob, files(a), 'denied'), 404);
  const uploaded = await (await expectStatus(upload(editor, files(a.toUpperCase()), 'palette'), 200)).json();
  const id = uploaded.files[0].id;
  const key = root + '/set/v1/' + a + '/files/' + id;
  assert.equal(await (await s3.fetch(key)).text(), 'palette');
  assert.equal(await (await call(viewer, attachment(id))).text(), 'palette');
  await expectStatus(call(bob, attachment(id)), 404);
  const page = await (await expectStatus(call(alice, '/pages', { spaceId: a, title: 'Color study',
    markdown: '![Palette](/api/files/' + id + ')' }), 200)).json();
  assert.ok((await (await call(alice, '/pages/' + page.page.id)).json()).page.markdown.includes(id));
  const zip = new AdmZip();
  zip.addFile('paint.md', Buffer.from('![brush](brush.png)'));
  zip.addFile('brush.png', Buffer.from('brush'));
  await expectStatus(upload(editor, '/spaces/' + a + '/import-zip', zip.toBuffer(), 'study.zip'), 200);
  const dataset = await importFile(a, 'study.png', '.png', Buffer.from('dataset'));
  assert.equal(await (await call(alice, attachment(dataset.id))).text(), 'dataset');
  assert.equal((await one("SELECT count(*) FROM files WHERE space_id=$1 AND object_store IS NOT NULL", [a])).count, '3');
  console.log('PASS upgrade, local compatibility, scoped S3, page, dataset and ZIP');
  const uploads = files(a) + '/uploads';
  const bytes = randomBytes(5 * 1024 * 1024);
  const metadata = { size: bytes.length, name: 'lesson.bin', sha256: createHash('sha256').update(bytes).digest('hex') };
  await expectStatus(call(viewer, uploads, metadata), 403);
  await expectStatus(call(bob, uploads, metadata), 404);
  const pending = await Promise.all([call(alice, uploads, metadata), call(alice, uploads, metadata)]);
  assert.deepEqual(pending.map(r => r.status).sort(), [200, 413]);
  const ticket = await pending.find(r => r.ok).json();
  const finish = uploads + '/' + ticket.id + '/complete';
  const put = body => fetch(ticket.url, { method: 'PUT', headers: ticket.headers, body });
  await expectStatus(call(alice, attachment(ticket.id)), 404);
  await expectStatus(call(alice, finish, {}), 404);
  await expectStatus(put(Buffer.alloc(bytes.length)), 400);
  await expectStatus(put(bytes), 200);
  await expectStatus(put(bytes), 412);
  await expectStatus(call(editor, finish, {}), 404);
  await expectStatus(call(bob, finish, {}), 404);
  await expectStatus(call(alice, attachment(ticket.id)), 404);
  assert.ok(!(await (await call(alice, files(a))).json()).files.some(row => row.id === ticket.id));
  const published = await (await expectStatus(call(alice, finish, {}), 200)).json();
  assert.deepEqual(await (await expectStatus(call(alice, finish, {}), 200)).json(), published);
  assert.ok(Buffer.from(await (await call(viewer, attachment(ticket.id))).arrayBuffer()).equals(bytes));
  console.log('PASS 5 MiB direct PUT, quota race, digest, replay, isolation and completion retry');
  offline = true;
  for (const socket of sockets) socket.destroy();
  await expectStatus(call(alice, attachment(id)), 503);
  await expectStatus(upload(alice, files(a), 'offline'), 503);
  assert.ok(!existsSync(join(dir, 'data', 'files', a)));
  offline = false;
  assert.equal(await (await call(alice, attachment(id))).text(), 'palette');
  await expectStatus(upload(editor, files(a), 'recovered'), 200);
  await q("UPDATE files SET pending_until=now()-interval '2 hours' WHERE pending_until IS NOT NULL");
  assert.deepEqual(await cleanPendingUploads(), { removed: 1, failed: 0 });
  await expectStatus(s3.fetch(key, { method: 'PUT', body: 'altered' }), 200);
  await expectStatus(call(alice, attachment(id)), 502);
  await expectStatus(s3.fetch(key, { method: 'DELETE' }), 204);
  await expectStatus(call(alice, attachment(id)), 404);
  await q('INSERT INTO attachment_stores(space_id,destination) SELECT $1,destination FROM attachment_stores WHERE space_id=$2', [b,a]);
  await expectStatus(upload(bob, files(b), 'must not reroute'), 503);
  console.log('PASS outage, recovery, pending cleanup, replacement, deletion and binding enforcement');
} finally {
  process.env = previousEnv;
  await app.close();
  await pool?.end();
  proxy.close();
  for (const socket of sockets) socket.destroy();
  compose('stop');
  rmSync(dir, { recursive: true, force: true });
}
