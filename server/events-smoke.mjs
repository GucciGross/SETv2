// Run inside the server container of a disposable, seeded Compose project only.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { randomBytes, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { destination, drain, enroll, history, remove, replay, verify } from './dist/events/delivery.js';
import { pool, q } from './dist/db.js';

if (process.env.SET_DISPOSABLE_TEST !== '1' || process.env.SEED_DEMO !== '1'
  || new URL(process.env.DATABASE_URL).hostname !== 'db') throw Error('Disposable seeded Compose only');
let token;
async function api(path, data, method = data ? 'POST' : 'GET') {
  const r = await fetch('http://127.0.0.1:4000/api' + path, {
    method, redirect: 'error', headers: { ...(token && { authorization: 'Bearer ' + token }),
      ...(data && { 'content-type': 'application/json' }) }, body: data && JSON.stringify(data),
  });
  assert.equal(r.status, 200, path);
  return r.json();
}
await api('/ready');
token = (await api('/auth/login', { email: 'demo@set.local', password: 'demo-demo' })).token;
async function workspace() {
  const { space } = await api('/spaces', { name: 'Synthetic ceramics lab' });
  await api('/spaces/' + space.id + '/settings', { settings: { surfaces: { paths: true } } }, 'PATCH');
  return space.id;
}
async function publish(spaceId) {
  const base = '/v1/spaces/' + spaceId + '/courses';
  const course = await api(base, { requestId: randomUUID(), title: 'Fire a bowl',
    lessons: [{ title: 'Glaze', markdown: 'Use a test tile.' }] });
  const path = base + '/' + course.id;
  const { digest } = await api(path + '/review');
  const { edition } = await api(path + '/editions', { digest });
  await api(path + '/editions', { digest });
  const receipt = path + '/editions/' + edition.id + '/receipts';
  await api(receipt, { index: 0 }, 'PUT');
  await api(receipt, { index: 0 }, 'PUT');
  return edition.id;
}

const first = await workspace(), second = await workspace();
const received = [];
let status = 307;
const listener = createServer(async (req, res) => {
  let body = '';
  for await (const chunk of req) body += chunk;
  const t = req.url === '/first' ? a : b;
  const event = verify(t, req.headers['x-set-timestamp'], req.headers['x-set-signature'], body);
  assert.equal(event.id, req.headers['idempotency-key']);
  assert.deepEqual(Object.keys(event).sort(), ['editionId','editionNumber','id','occurredAt','pathId','spaceId','type','version']);
  received.push(event);
  res.writeHead(status, { location: '/unexpected' }).end();
});
listener.listen(0, '127.0.0.1');
await once(listener, 'listening');
const origin = 'http://127.0.0.1:' + listener.address().port;
const file = { spaceId: first, url: origin + '/first', secret: randomBytes(32).toString('hex'),
  types: ['course.published','lesson.completed'] };
const a = destination(file, true);
const b = destination({ ...file, url: origin + '/second', secret: randomBytes(32).toString('hex'),
  spaceId: second, types: ['course.published'] }, true);
try {
  await publish(first);
  await enroll(a);
  await enroll(b);
  assert.deepEqual(await history(a), []);
  const id = await publish(first);
  await publish(second);
  assert.equal((await history(a)).length, 2);
  assert.equal((await history(b)).length, 1);
  await assert.rejects(drain(destination({ ...file, url: b.url }, true)), /matching enrollment/);
  await assert.rejects(drain(destination({ ...file, spaceId: second }, true)), /matching enrollment/);
  assert.equal(received.length, 0);
  for (let i = 0; i < 4; i++) {
    // Advance only this fixture's pending retries.
    await q("UPDATE edition_events SET due_at=now() WHERE space_id=$1", [first]);
    assert.equal((await drain(a)).length, 2);
  }
  assert.equal(received.length, 8);
  assert.ok(received.every(e => e.editionId === id && e.spaceId === first));
  const dead = await history(a);
  assert.ok(dead.every(e => e.state === 'dead' && e.history.length === 4 && e.history.every(h => h.status === 307)));
  assert.equal(await replay(b, dead[0].id), null);
  assert.ok(await replay(a, dead[0].id));
  assert.equal(await replay(a, dead[0].id), null);
  status = 204;
  const delivered = await new Promise((resolve, reject) => {
    const child = execFile(process.execPath, ['dist/events/cli.js','drain'], (err, stdout) =>
      err ? reject(err) : resolve(JSON.parse(stdout)));
    child.stdin.end(JSON.stringify(file));
  });
  assert.deepEqual(delivered, [{ id: dead[0].id, status: 204, state: 'sent' }]);
  assert.equal((await drain(b))[0].state, 'sent');
  assert.equal(received.at(-1).spaceId, second);
  assert.equal(received.at(-1).type, 'course.published');
  assert.equal(new Set(received.map(e => e.id)).size, 3);
  assert.deepEqual(await drain(a), []);
  console.log('PASS opt-in, duplicate publication and receipts, tenant filters, signed loopback CLI, redirects, dead letters and replay');
} finally {
  listener.close();
  await remove(a);
  await remove(b);
  await pool.end();
}
