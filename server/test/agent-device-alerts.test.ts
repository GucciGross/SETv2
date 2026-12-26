import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import Fastify from 'fastify';
import { pool } from '../src/db.js';
import { signToken } from '../src/lib/tokens.js';
import { agentAlertRoutes } from '../src/team/agent-alerts.js';
import { deliverAgentUpdate, pushTarget } from '../src/team/agent-delivery.js';

const user = randomUUID(), device = randomUUID(), space = randomUUID(), work = randomUUID();
const endpoint = 'https://push.example.invalid/fixture';
const url = '/app/space/' + space + '/inbox?view=agents&filter=unread';

test('agent preferences require the member’s own device, current access and a matching revision', async t => {
  const app = Fastify();
  agentAlertRoutes(app);
  t.after(() => app.close());
  const path = '/spaces/' + space + '/push/agent-alerts';
  const authorization = 'Bearer ' + signToken({ id: user, name: 'Editor', email: 'editor@example.invalid' });
  const post = (payload: object) => app.inject({ method: 'POST', url: path, headers: { authorization }, payload });
  const put = (payload: object) => app.inject({ method: 'PUT', url: path, headers: { authorization }, payload });
  let role = 'editor';
  let saved = { device, mode: 'off', revision: 0 };
  t.mock.method(pool, 'query', async (sql: string, values: unknown[]) => {
    if (sql.includes('FROM memberships')) return { rows: role ? [{ role }] : [] };
    if (sql.includes('LEFT JOIN agent_device_alerts')) {
      assert.deepEqual(values.slice(0, 2), [user, space]);
      return { rows: values[2] === endpoint ? [saved] : [] };
    }
    if (sql.includes('SELECT endpoint FROM push_subscriptions')) {
      assert.equal(values[1], user);
      return { rows: values[0] === device ? [{ endpoint }] : [] };
    }
    assert.deepEqual(values.slice(0, 3), [device, user, space]);
    if (sql.includes('SELECT subscription_id AS device')) return { rows: [saved] };
    if ((values[4] ?? 0) !== saved.revision) return { rows: [] };
    saved = { device, mode: String(values[3]), revision: saved.revision + 1 };
    return { rows: [saved] };
  });
  assert.equal((await app.inject({ method: 'POST', url: path, payload: { endpoint } })).statusCode, 401);
  const status = await post({ endpoint });
  assert.match(status.headers['cache-control'] as string, /no-store/);
  assert.deepEqual(status.json(), { current: saved, allowed: true });
  assert.equal((await post({ endpoint: endpoint + '/different' })).json().current, null);
  const enable = { ...saved, mode: 'watches' };
  assert.equal((await put({ ...enable, user })).statusCode, 400);
  assert.equal((await put({ ...enable, device: randomUUID() })).statusCode, 404);
  role = 'viewer';
  assert.equal((await put(enable)).statusCode, 403);
  role = 'owner';
  const receipt = (await put(enable)).json();
  assert.deepEqual(receipt, { ...enable, revision: 1 });
  assert.deepEqual((await put(enable)).json(), receipt);
  assert.equal((await put({ ...enable, mode: 'all' })).statusCode, 409);
  role = 'viewer';
  assert.equal((await post({ endpoint })).json().allowed, false);
  assert.deepEqual((await put({ ...receipt, mode: 'off' })).json(), { device, mode: 'off', revision: 2 });
  role = 'editor';
  assert.equal((await put(enable)).statusCode, 409);
  role = '';
  assert.equal((await post({ endpoint })).statusCode, 404);
});

test('alerts use generic lock-screen text and the personal unread list, with no delivery after role loss', async t => {
  assert.equal(pushTarget(endpoint), endpoint);
  for (const bad of ['file:///tmp/fixture', 'http://push.example.invalid/', 'https://localhost/fixture',
    'https://127.0.0.1/example', 'https://[::1]/path', 'not a URL']) assert.equal(pushTarget(bad), undefined);
  let role = 'editor', change = true;
  const calls: unknown[] = [];
  t.mock.method(pool, 'query', async (sql: string, values: unknown[]) => {
    if (sql.includes('FROM memberships')) return { rows: [{ role }] };
    assert.deepEqual(values, [space, user, work]);
    assert.match(sql, /seen_version/);
    assert.match(sql, /s.user_id=d.user_id/);
    return { rows: [{ id: device, endpoint, change, auth: 'fixture', p256dh: 'fixture' }] };
  });
  const check = () => deliverAgentUpdate(space, user, work, async (sub, body, options) => {
    calls.push({ id: sub.id, body, topic: options?.topic });
    throw Error('Simulated transport outage');
  });
  await check();
  change = false;
  await check();
  role = 'viewer';
  await check();
  assert.deepEqual(calls, ['An agent found a change.', 'You have an agent update.'].map(body =>
    ({ id: device, body: { body, title: 'SET', url }, topic: space.replaceAll('-', '') })));
});

test('notification clicks leave an editor open and reuse only a matching SET tab', async () => {
  const origin = 'https://library.example.invalid';
  const calls: string[] = [];
  const tabs = [{ url: origin + '/app/space/' + space + '/page/' + randomUUID(),
    navigate: () => calls.push('navigate'), focus: () => calls.push('editor') }];
  let clicked: (event: unknown) => void;
  const self = {
    location: { origin },
    addEventListener(name: string, cb: typeof clicked) { if (name === 'notificationclick') clicked = cb; },
    clients: { matchAll: async () => tabs, openWindow: (href: string) => calls.push(href) },
  };
  runInNewContext(readFileSync(new URL('../../web/public/sw.js', import.meta.url), 'utf8'), { self, URL });
  const click = (url: string) => new Promise<void>((resolve, reject) =>
    clicked({ notification: { data: { url }, close() {} }, waitUntil: (p: Promise<void>) => p.then(resolve, reject) }));
  await click(url);
  tabs.push({ ...tabs[0], url: origin + url, focus: () => calls.push('focus') });
  await click(url);
  await click('https://other.example.invalid/app/');
  assert.deepEqual(calls, [origin + url, 'focus', origin + '/app']);
});
