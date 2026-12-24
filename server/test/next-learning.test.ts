import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { getTool } from '../src/agents/tools.js';
import { pool } from '../src/db.js';
import { callTool } from '../src/mcp/tools.js';
import { nextLearningStep, stepToolName } from '../src/team/next-learning.js';

const spaceId = crypto.randomUUID(), userId = crypto.randomUUID();
const ctx = { spaceId, userId, role: 'viewer', provider: null };
const root = '/app/space/' + spaceId;
const path = {
  id: crypto.randomUUID(), title: 'First week', due_date: '2027-03-12', done: 1, total: 4, assigned: true,
  nextPageId: crypto.randomUUID(), nextIndex: 2, nextPageTitle: 'Second shift',
};
const optional = { ...path, assigned: false, title: 'Extra topic', due_date: null };
const edition = { pathId: path.id, editionId: crypto.randomUUID(), number: 3, title: 'Fixed edition',
  nextPageTitle: 'Opening the desk', done: 0, total: 1, nextIndex: 0 };

function schedule(t: TestContext) {
  const data: { paths: object[]; editions: object[]; due: number } = { paths: [], editions: [], due: 0 };
  t.mock.method(pool, 'query', (async (text: string, values: unknown[]) => {
    assert.deepEqual(values, [spaceId, userId]);
    assert.match(text, /surfaces/);
    assert.doesNotMatch(text, /SELECT id, title, markdown|FROM study_notes/);
    if (text.includes('WITH practice AS')) return { rows: [{ due: data.due, upcoming: 1, nextDueAt: null }] };
    if (text.includes('FROM edition_assignments')) return { rows: data.editions };
    assert.match(text, /WITH work AS/);
    return { rows: data.paths };
  }) as any);
  return data;
}

test('Copilot and MCP return the same single available lesson, preserving repeated positions', async t => {
  const data = schedule(t);
  data.paths = [{ ...path, nextPageId: null }, { ...path, done: 4 }, path, optional];
  data.editions = [edition];
  data.due = 1;
  const fromMcp = await callTool(stepToolName, {}, ctx);
  const tool = getTool(stepToolName)!;
  assert.equal(fromMcp.scope, 'mcp:read');
  assert.equal(tool.write, false);
  assert.deepEqual(await tool.run({}, ctx), { ok: true, result: fromMcp.result });
  assert.deepEqual(fromMcp.result.step, {
    kind: 'assigned_path', title: path.title, lesson: path.nextPageTitle, total: 4, done: 1, dueDate: path.due_date,
    url: root + '/page/' + path.nextPageId + '?path=' + path.id + '&step=2',
  });
  assert.equal(fromMcp.result.myTasksUrl, root + '/tasks');
  assert.doesNotMatch(JSON.stringify(fromMcp.result), /Extra topic|Fixed edition|userId|nextPageId/);
  assert.match(fromMcp.result.note, /My Tasks/);
});

test('fixed editions keep their own link and due practice precedes self-study', async t => {
  const data = schedule(t);
  data.paths = [optional];
  data.editions = [{ ...edition, done: 1 }, edition];
  data.due = 3;
  const next = async () => (await nextLearningStep({}, ctx)).step;
  assert.deepEqual(await next(), {
    kind: 'assigned_edition', title: edition.title, lesson: edition.nextPageTitle, editionNumber: 3,
    total: 1, done: 0, url: root + '/paths?path=' + path.id + '&edition=' + edition.editionId,
  });
  data.editions = [];
  assert.deepEqual(await next(), { kind: 'practice', due: 3, url: root + '/practice' });
  data.due = 0;
  assert.equal((await next())?.kind, 'self_study');
  data.paths = [];
  assert.equal(await next(), null);
});

test('a client cannot supply an alternate learner or workspace', async () => {
  await assert.rejects(() => callTool(stepToolName, { userId: crypto.randomUUID() }, ctx), /no arguments/);
  await assert.rejects(() => getTool(stepToolName)!.run({ spaceId: crypto.randomUUID() }, ctx), /no arguments/);
});
