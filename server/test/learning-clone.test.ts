import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pool } from '../src/db.js';
import { callTool, toolList } from '../src/mcp/workspace-tools.js';

test('MCP cohort copies require an enabled workspace and share only the original steps', async t => {
  const spaceId = crypto.randomUUID(), userId = crypto.randomUUID(), ref = crypto.randomUUID();
  const items = [{ pageId: crypto.randomUUID(), note: 'Start here', recall: { question: 'How many?', answer: 'Two' } }];
  let enabled = false, copies = 0;
  const run = (role: 'viewer' | 'editor') => callTool('clone_learning_path', { ref }, { spaceId, userId, role });
  const queries = t.mock.method(pool, 'query', (async (sql: string, args: unknown[]) => {
    if (sql.includes('FROM settings')) {
      assert.deepEqual(args, [spaceId]);
      return { rows: [{ data: { surfaces: { paths: enabled } } }] };
    }
    if (sql.includes('FROM learning_paths')) {
      assert.ok(enabled);
      assert.deepEqual(args, [spaceId, ref]);
      return { rows: [{ title: 'Opening', description: 'First shift', items, assignees: [userId] }] };
    }
    if (sql.includes('INSERT INTO learning_paths')) {
      copies++;
      assert.doesNotMatch(sql, /assignees|due_date/);
      assert.deepEqual(args, [spaceId, 'Opening (copy)', 'First shift', JSON.stringify(items)]);
      return { rows: [{ id: 'copy-id', title: 'Opening (copy)' }] };
    }
    assert.match(sql, /INSERT INTO activities/);
    return { rows: [] };
  }) as any);
  assert.match(toolList().find(t => t.name === 'clone_learning_path')!.description, /same pages/);
  await assert.rejects(run('viewer'), /Viewer/);
  assert.equal(queries.mock.calls.length, 0);
  await assert.rejects(run('editor'), /disabled/);
  assert.equal(copies, 0);
  enabled = true;
  const { result } = await run('editor');
  assert.equal(copies, 1);
  assert.equal(result.pathId, 'copy-id');
});
