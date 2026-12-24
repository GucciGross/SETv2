import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import Fastify from 'fastify';
import { pool } from '../src/db.js';
import { signToken } from '../src/lib/tokens.js';
import { callTool } from '../src/mcp/workspace-tools.js';
import { notificationRoutes } from '../src/team/routes.js';

const userId = crypto.randomUUID(), spaceId = crypto.randomUUID(), otherSpace = crypto.randomUUID();
const created = new Date('2027-02-01T00:00:00Z');
const stored = [
  { id: 'a', type: 'assigned', space_id: spaceId, space_name: 'Lab', payload: { pathId: 'p' }, read: false, created_at: created },
  { id: 'b', type: 'mention', space_id: otherSpace, space_name: 'Studio', payload: { pageId: 's' }, read: true, created_at: created },
];
const due = { path_id: 'p', title: 'Orientation', space_id: spaceId, space_name: 'Lab', done: 1, total: 3, due_date: '2027-02-03' };
const reminders = [
  due, { ...due, path_id: 'finished', done: 3 }, { ...due, path_id: 'empty', done: 0, total: 0 },
  { ...due, path_id: 'another', space_id: otherSpace, space_name: 'Studio' },
];

function mockFeed(t: TestContext, scoped: boolean) {
  t.mock.method(pool, 'query', (async (sql: string, params: string[]) => {
    assert.deepEqual(params, scoped ? [userId, spaceId] : [userId]);
    const inbox = sql.includes('FROM notifications');
    if (inbox) {
      assert.match(sql, /n.user_id = \$1::uuid/);
      assert.match(sql, scoped ? /LIMIT 25/ : /LIMIT 50/);
    } else {
      assert.match(sql, /pp.user_id = \$1::uuid AND pp.done/);
      assert.match(sql, /m.user_id = \$1::uuid/);
      assert.match(sql, /lp.assignees \? \(\$1::uuid::text\)/);
      assert.match(sql, /BETWEEN current_date AND current_date \+ 7/);
    }
    if (scoped) assert.match(sql, inbox ? /AND n.space_id = \$2::uuid/ : /AND lp.space_id = \$2::uuid/);
    else assert.doesNotMatch(sql, /\$2/);
    return { rows: (inbox ? stored : reminders).filter(row => !scoped || row.space_id === params[1]) };
  }) as any);
}

test('MCP scopes stored notices and unfinished reminders to the authenticated workspace', async t => {
  mockFeed(t, true);
  const args = { userId: crypto.randomUUID(), spaceId: otherSpace };
  const result = await callTool('list_notifications', args, { userId, spaceId, role: 'viewer' });
  assert.deepEqual(result, {
    scope: 'mcp:read', result: { notifications: [
      { type: 'assigned', payload: { pathId: 'p', spaceId }, read: false, created_at: created },
      { type: 'due_soon', payload: { pathId: 'p', title: due.title, dueDate: due.due_date, done: 1, total: 3, spaceId },
        read: true, created_at: due.due_date },
    ] },
  });
});

test('the signed-in bell includes all spaces and only counts stored notices as unread', async t => {
  mockFeed(t, false);
  const app = Fastify();
  t.after(() => app.close());
  await app.register(notificationRoutes);
  const url = '/notifications';
  assert.equal((await app.inject({ url })).statusCode, 401);
  const token = signToken({ id: userId, name: 'Reader', email: 'reader@example.invalid' });
  const response = await app.inject({ url, headers: { authorization: 'Bearer ' + token } });
  assert.equal(response.statusCode, 200);
  const { notifications, unread } = response.json();
  assert.equal(unread, 1);
  assert.deepEqual(notifications.map((n: any) => [n.id, n.payload.spaceId, n.synthesized]), [
    ['a', spaceId, false], ['b', otherSpace, false], ['due-p', spaceId, true], ['due-another', otherSpace, true],
  ]);
});

test('the inbox uses the signed-in workspace, a stable unread cursor and idempotent per-person writes', async t => {
  const app = Fastify();
  t.after(() => app.close());
  await app.register(notificationRoutes);
  const url = '/spaces/' + spaceId + '/inbox';
  const headers = { authorization: 'Bearer ' + signToken({ id: userId, email: 'test@example.invalid', name: 'Reader' }) };
  const id = crypto.randomUUID(), cursor = crypto.randomUUID(), updates: boolean[] = [];
  t.mock.method(pool, 'query', (async (sql: string, params: unknown[]) => {
    if (sql.includes('SELECT role FROM memberships')) {
      assert.equal(params[0], userId);
      return { rows: params[1] === spaceId ? [{ role: 'viewer' }] : [] };
    }
    assert.deepEqual(params.slice(0, 2), [userId, spaceId]);
    if (sql.includes('UPDATE notifications')) {
      assert.match(sql, /WHERE user_id=\$1 AND space_id=\$2 AND id=\$3/);
      if (params[2] !== id) return { rows: [] };
      updates.push(params[3] as boolean);
      return { rows: [{ read: params[3] }] };
    }
    assert.match(sql, /m.role='owner'/);
    assert.match(sql, /n.space_id = \$2::uuid/);
    assert.match(sql, /ORDER BY n.created_at DESC, n.id DESC LIMIT 51/);
    if (params[2]) {
      assert.equal(params[2], cursor);
      assert.match(sql, /AND NOT n.read/);
      assert.match(sql, /AND \(n.created_at,n.id\) </);
      return { rows: [] };
    }
    return { rows: Array.from({ length: 51 }, (_, index) => ({ ...stored[0], id: index === 49 ? cursor : crypto.randomUUID() })) };
  }) as any);
  assert.equal((await app.inject({ url })).statusCode, 401);
  assert.equal((await app.inject({ url: url.replace(spaceId, otherSpace), headers })).statusCode, 404);
  const response = await app.inject({ url, headers });
  assert.equal(response.statusCode, 200);
  assert.equal(response.headers['cache-control'], 'no-store');
  assert.equal(response.json().notifications.length, 50);
  assert.equal(response.json().next, cursor);
  assert.deepEqual((await app.inject({ url: url + '?unread=1&before=' + cursor, headers })).json(), { notifications: [], next: null });
  assert.equal((await app.inject({ url: url + '?before=bad', headers })).statusCode, 400);
  const write = (notice: string, read: unknown) => app.inject({ url: url + '/' + notice, headers, method: 'PUT', payload: { read } });
  assert.equal((await write(id, 'true')).statusCode, 400);
  assert.equal((await write(cursor, true)).statusCode, 404);
  for (const read of [true, true, false]) assert.deepEqual((await write(id, read)).json(), { read });
  assert.deepEqual(updates, [true, true, false]);
});
