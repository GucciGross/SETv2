import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { getTool } from '../src/agents/tools.js';
import { pool } from '../src/db.js';
import { callTool } from '../src/mcp/workspace-tools.js';

const spaceId = crypto.randomUUID(), userId = crypto.randomUUID();
const args = { spaceId: crypto.randomUUID(), userId: crypto.randomUUID() };
const practice = { due: 2, upcoming: 0, nextDueAt: null };
const course = (title: string, due_date: string | null = null) => ({
  id: crypto.randomUUID(), title, due_date, done: 1, total: 3,
  nextIndex: 1, nextPageId: crypto.randomUUID(), nextPageTitle: title + ' notes',
});

function fixture(t: TestContext, assigned: ReturnType<typeof course>[], started: ReturnType<typeof course>[],
  pages: { id: string; title: string; markdown: string }[] = []) {
  t.mock.method(pool, 'query', (async (sql: string, params: unknown[]) => {
    if (sql.includes('WITH practice AS')) {
      assert.deepEqual(params, [spaceId, userId]);
      return { rows: [practice] };
    }
    if (sql.includes('FROM edition_assignments')) return { rows: [] };
    if (sql.includes('FROM learning_paths')) {
      assert.deepEqual(params, [spaceId, userId]);
      return { rows: [
        ...assigned.map(p => ({ ...p, assigned: true })),
        ...started.map(p => ({ ...p, assigned: false })),
      ] };
    }
    assert.match(sql, /FROM pages/);
    assert.doesNotMatch(sql, /AS revision/);
    assert.deepEqual(params, [spaceId]);
    return { rows: pages };
  }) as any);
  const tool = getTool('list_my_tasks')!;
  assert.equal(tool.write, false);
  return {
    copilot: () => tool.run(args, { spaceId, userId, provider: null }),
    mcp: () => callTool('list_my_tasks', args, { spaceId, userId, role: 'viewer' }),
  };
}

test('both readers keep voluntary learning separate from the caller’s due assignments', async t => {
  const required = course('Orientation', '2027-01-05'), voluntary = course('Presentation skills');
  const { copilot, mcp } = fixture(t, [required], [voluntary]);
  assert.deepEqual(await copilot(), {
    ok: true, result: { paths: [required], started: [voluntary], tasks: [], practice },
  });
  assert.deepEqual(await mcp(), {
    scope: 'mcp:read', result: {
      paths: [{ ...required, done: '1', total: '3' }],
      started: [{ ...voluntary, done: '1', total: '3' }],
      tasks: [], practice,
    },
  });
});

test('resumable courses appear even with no assigned work', async t => {
  const voluntary = course('Workshop');
  const { copilot, mcp } = fixture(t, [], [voluntary]);
  const { result } = await copilot();
  assert.deepEqual(result.paths, []);
  assert.deepEqual(result.started, [voluntary]);
  assert.equal((await mcp()).result.started[0].nextPageId, voluntary.nextPageId);
});

test('workspaces without voluntary courses keep the existing response shape', async t => {
  const { copilot, mcp } = fixture(t, [course('Orientation')], []);
  for (const response of [await copilot(), await mcp()]) {
    assert.deepEqual(Object.keys(response.result).sort(), ['paths', 'practice', 'tasks']);
  }
});

test('task readers keep assigned editions separate and bound to the signed-in learner', async t => {
  const editions = Array.from({ length: 25 }, (_, index) => ({
    pathId: crypto.randomUUID(), editionId: crypto.randomUUID(), number: index + 1,
    assignedAt: new Date('2026-12-15T00:00:00.000Z'), title: 'Print studio', done: 1, total: 2,
    nextIndex: 1, nextPageTitle: 'Drying the print',
  }));
  t.mock.method(pool, 'query', (async (sql: string, params: unknown[]) => {
    if (sql.includes('FROM edition_assignments')) {
      assert.deepEqual(params, [spaceId, userId]);
      assert.match(sql, /r\.user_id = a\.user_id/);
      assert.match(sql, /e\.snapshot->'lessons'/);
      return { rows: editions };
    }
    if (sql.includes('WITH practice AS')) return { rows: [practice] };
    return { rows: [] };
  }) as any);
  const mcp = await callTool('list_my_tasks', args, { spaceId, userId, role: 'viewer' });
  assert.deepEqual(mcp.result.editionAssignments, editions);
  assert.deepEqual(mcp.result.paths, []);
  const { result } = await getTool('list_my_tasks')!.run(args, { spaceId, userId, provider: null });
  assert.ok(JSON.stringify({ ...result, hasScreenshot: false }).length <= 4000);
  assert.equal(result.totalEditionAssignments, 25);
  assert.equal(result.editionAssignments[0].editionId, editions[0].editionId);
  assert.equal(result.editionAssignments[0].nextPageId, undefined);
});

test('the AG-UI budget retains each group’s first action and full counts while MCP stays complete', async t => {
  // Each control character takes six characters after JSON escaping.
  const label = '\u0001'.repeat(280);
  const assigned = Array.from({ length: 11 }, () => course(label, '2027-01-05'));
  const started = Array.from({ length: 16 }, () => course(label));
  const page = { id: crypto.randomUUID(), title: label, markdown: ('- [ ] ' + label + '\n').repeat(12) };
  const { copilot, mcp } = fixture(t, assigned, started, [page]);
  const { result } = await copilot();
  const event = JSON.stringify({ ...result, hasScreenshot: false });
  assert.ok(event.length <= 4000);
  const preview = JSON.parse(event);
  assert.equal(preview.truncated, true);
  assert.equal(preview.route, '/app/tasks');
  assert.deepEqual(preview.practice, practice);
  assert.deepEqual([preview.totalPaths, preview.totalStarted, preview.totalTasks], [11, 16, 12]);
  assert.equal(preview.paths[0].id, assigned[0].id);
  assert.equal(preview.started[0].id, started[0].id);
  assert.equal(preview.started[0].nextPageId, started[0].nextPageId);
  assert.equal(preview.tasks[0].pageId, page.id);
  const { result: full } = await mcp();
  assert.equal(full.started.length, started.length);
  assert.equal(full.started.at(-1).title, label);
});
