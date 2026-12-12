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
