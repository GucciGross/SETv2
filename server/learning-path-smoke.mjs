// Disposable, locally isolated SET only. Never run against a shared instance.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

if (process.env.SET_DISPOSABLE_TEST !== '1') throw Error('Requires SET_DISPOSABLE_TEST=1 and an empty local test instance.');
const port = Number(process.env.SET_TEST_PORT ?? 45849);
const base = 'http://127.0.0.1:' + port + '/api';
async function call(who, method, url, data, status = 200) {
  const res = await fetch(base + url, {
    method, redirect: 'error',
    headers: { ...(who ? { authorization: 'Bearer ' + who.token } : {}), ...(data ? { 'content-type': 'application/json' } : {}) },
    body: data ? JSON.stringify(data) : undefined,
  });
  assert.equal(res.status, status, method + ' ' + url + ' returned ' + res.status);
  return url.endsWith('.csv') ? res.text() : res.json();
}
async function register(name) {
  return call(null, 'POST', '/auth/register', { name, email: randomUUID() + '@example.test', password: randomUUID() });
}
const manager = await register('FixtureOwner');
const learner = await register('FixtureLearner');
const spaceId = (await call(manager, 'POST', '/spaces', { name: 'Synthetic training' })).space.id;
const space = '/spaces/' + spaceId;
await call(manager, 'PATCH', space + '/settings', { settings: { surfaces: { paths: true } } });
await call(manager, 'POST', space + '/invite', { email: learner.user.email, role: 'viewer' });
const newPage = async (title, markdown) => (await call(manager, 'POST', '/pages', { spaceId, title, markdown })).page.id;
// Manual publication convention, NOT an immutable approval record.
const pageId = await newPage('Color cards v1', 'Label each card.');
const v2 = await newPage('Color cards v2', 'Label and date each card.');
const path = (await call(manager, 'POST', space + '/paths', { title: 'Onboarding v1', items: [{ pageId }] })).path;
const url = '/paths/' + path.id;
const assign = () => call(manager, 'PATCH', url + '/assign', { assignees: [learner.user.id], dueDate: '2025-01-02' });
await Promise.all([assign(), assign()]);
const notices = (await call(learner, 'GET', '/notifications')).notifications;
assert.equal(notices.filter(n => n.type === 'assigned' && n.payload.pathId === path.id).length, 1);
const grades = await call(manager, 'GET', space + '/gradebook.csv');
assert.match(grades, /FixtureOwner,.*0\/1,,$/);
assert.match(grades, /FixtureLearner,.*0\/1,yes,yes/);
assert.equal((await call(learner, 'GET', url)).path.due_date, '2025-01-02');
await call(learner, 'GET', url + '/progress/all', null, 403);
await call(learner, 'POST', url + '/progress', { itemIndex: 0, pageId, done: true });
assert.equal((await call(manager, 'GET', url + '/progress/all')).members[0].done, 1);
assert.equal((await call(learner, 'GET', space + '/mytasks')).paths[0].done, 1);
await call(manager, 'PATCH', url, { items: [{ pageId: v2 }] }, 409);
const clone = (await call(manager, 'POST', url + '/clone')).path;
await call(manager, 'PATCH', '/paths/' + clone.id, { title: 'Onboarding v2', items: [{ pageId: v2 }] });
const fresh = await call(learner, 'GET', '/paths/' + clone.id);
assert.equal(fresh.progress.length, 0);
assert.equal(fresh.path.items[0].pageId, v2);
assert.equal((await call(learner, 'GET', url)).progress[0].done, true);
const cp = await newPage('Synthetic sum', '```js\n// checkpoint: Sum | expect: 4\n2 + 2\n```');
const auto = (await call(manager, 'POST', space + '/paths', { title: 'Auto', items: [{ pageId: cp }] })).path;
const run = await call(manager, 'POST', '/pages/' + cp + '/checkpoints/0/run');
assert.deepEqual(run.pathsTicked, [auto.id]);
assert.equal((await call(manager, 'GET', '/paths/' + auto.id)).progress[0].done, true);
console.log('PASS: synthetic assign/retry, dates, roles, gradebook, persistence, protected steps, fresh revision path and automatic checkpoint');
