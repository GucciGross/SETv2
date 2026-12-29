import assert from 'node:assert/strict';
import { test } from 'node:test';
import Fastify from 'fastify';
import { getTool } from '../src/agents/tools.js';
import { pool } from '../src/db.js';
import { signToken } from '../src/lib/tokens.js';
import { callTool } from '../src/mcp/workspace-tools.js';
import { myTasksRoutes } from '../src/team/mytasks.js';
import { listMyTasks, parsePageTasks } from '../src/team/tasks.js';

test('checkbox labels stop at line breaks and offsets address the unmodified Markdown', () => {
  const markdown = [
    'Chapter 𝟙', '- [X] Finished', '- [ ]  ', 'Not a label', '\t* [ ] Read notes  ',
    'Another paragraph', '  - [x] Filed', '-', '[ ] Not a checkbox',
  ].join('\r\n');
  const tasks = parsePageTasks(markdown);
  assert.deepEqual(tasks, [
    { index: 0, text: 'Finished', checked: true, markerOffset: markdown.indexOf('[X]') + 1 },
    { index: 2, text: 'Read notes', checked: false, markerOffset: markdown.indexOf('[ ] Read') + 1 },
    { index: 3, text: 'Filed', checked: true, markerOffset: markdown.indexOf('[x]') + 1 },
  ]);
});

test('code examples keep their absolute checkbox ordinals without becoming tasks', () => {
  const markdown = [
    '````md', '- [ ] Example', '```', '- [x] Still fenced', '````',
    '  ~~~text', '* [ ] Example', '  ~~~~', '* [ ] Real task', '```', '- [ ] Unclosed fence',
  ].join('\n');
  assert.deepEqual(parsePageTasks(markdown), [
    { index: 3, text: 'Real task', checked: false, markerOffset: markdown.indexOf('[ ] Real') + 1 },
  ]);
});

test('My Tasks reads use caller identity and expose revisions and learning availability only to the personal client', async t => {
  const spaceId = crypto.randomUUID(), userId = crypto.randomUUID();
  const path = {
    id: 'p', title: 'Course', done: 1, total: 3, due_date: '2027-01-02',
    nextIndex: 1, nextPageId: 'a', nextPageTitle: 'Chapter',
  };
  const page = { id: 'a', title: 'Chapter', markdown: '- [X] Finished\n- [ ] Read notes\nNext paragraph', revision: 'a'.repeat(32) };
  const task = { pageId: 'a', pageTitle: 'Chapter', index: 1, text: 'Read notes', checked: false };
  const practice = { due: 2, upcoming: 1, nextDueAt: null };
  let pathsEnabled = true;
  let planReads = 0, issueReads = 0;
  const issue = { id: crypto.randomUUID(), version: 2, state: 'active', title: 'Check the map', priority: 'normal', due: null };
  const query = t.mock.method(pool, 'query', (async (sql: string, params: unknown[]) => {
    if (sql.includes('FROM workspace_issues')) {
      assert.deepEqual(params, [spaceId, userId]);
      assert.match(sql, /'assignee'->>'id'=\$2/);
      assert.match(sql, /'assignee'->>'kind'='person'/);
      assert.match(sql, /'state'<>'done'/);
      issueReads++;
      return { rows: pathsEnabled ? [issue] : [] };
    }
    if (sql.includes('FROM workspace_plans')) {
      assert.deepEqual(params, [userId, spaceId]);
      planReads++;
      return { rows: [{ sections: ['tasks'], revision: 2 }] };
    }
    if (sql.startsWith('SELECT data FROM settings WHERE space_id')) {
      assert.deepEqual(params, [spaceId]);
      return { rows: pathsEnabled ? [{data:{surfaces:{paths:true}}}] : [] };
    }
    if (sql.includes('WITH practice AS')) {
      assert.deepEqual(params, [spaceId, userId]);
      assert.doesNotMatch(sql, /json_agg/);
      return { rows: [practice] };
    }
    if (sql.includes('FROM edition_assignments')) return { rows: [] };
    if (sql.includes('FROM training_cycles')) {
      assert.deepEqual(params, [spaceId, userId]);
      assert.match(sql, /t.learner=\$2/);
      assert.match(sql, /procedure_retired/);
      assert.match(sql, /"paths":true/);
      return { rows: [] };
    }
    if (sql.includes('FROM memberships')) {
      return { rows: params[0] === userId && params[1] === spaceId ? [{ role: 'viewer' }] : [] };
    }
    if (sql.includes('FROM learning_paths')) {
      assert.deepEqual(params, [spaceId, userId]);
      assert.match(sql, /WHERE lp.space_id = \$1/);
      assert.match(sql, /JOIN memberships m ON m.space_id = lp.space_id AND m.user_id = \$2/);
      assert.match(sql, /JOIN settings s ON s.space_id = lp.space_id AND s.data @> '{"surfaces":{"paths":true}}'/);
      assert.match(sql, /lp.assignees \? m.user_id::text AS assigned/);
      assert.match(sql, /pp.user_id = \$2 AND pp.done/);
      assert.match(sql, /p.space_id = w.space_id AND p.id::text = \(step.item ->> 'pageId'\)/);
      assert.match(sql, /pp.item_index = step.pos - 1 AND pp.done/);
      assert.match(sql, /p.deleted_at IS NULL AND NOT p.is_template/);
      return { rows: pathsEnabled ? [{ ...path, assigned: true }] : [] };
    }
    assert.match(sql, /FROM pages/);
    assert.match(sql, /space_id = \$1 AND deleted_at IS NULL AND is_template = false/);
    assert.deepEqual(params, [spaceId]);
    return { rows: [page] };
  }) as any);
  const app = Fastify();
  t.after(() => app.close());
  await app.register(myTasksRoutes);
  const headers = { authorization: 'Bearer ' + signToken({ id: userId, name: 'Reader', email: 'reader@example.invalid' }) };
  const url = `/spaces/${spaceId}/mytasks`;
  assert.equal((await app.inject({ url })).statusCode, 401);
  assert.equal((await app.inject({ url: `/spaces/${crypto.randomUUID()}/mytasks`, headers })).statusCode, 404);
  const result = await app.inject({ url, headers });
  assert.deepEqual(result.json(), { practice, paths: [path], pathsEnabled: true, pinnedPlan: true, issues: [issue], tasks: [{ ...task, revision: page.revision }], completedToday: 1 });
  pathsEnabled = false;
  const disabled = await app.inject({ url, headers });
  assert.equal(disabled.json().pathsEnabled, false);
  assert.deepEqual(disabled.json().paths, []);
  assert.equal('issues' in disabled.json(), false);
  pathsEnabled = true;
  assert.ok(query.mock.calls.some(call => String(call.arguments[0]).includes('md5(markdown) AS revision')));

  const args = { spaceId: crypto.randomUUID(), userId: crypto.randomUUID() };
  const tool = getTool('list_my_tasks')!;
  assert.equal(tool.write, false);
  const read = () => tool.run(args, { spaceId, userId, provider: null });
  query.mock.mockImplementationOnce(async () => { throw new Error('Interrupted'); });
  await assert.rejects(read, /Interrupted/);
  assert.deepEqual(await read(), { ok: true, result: { practice, paths: [path], tasks: [task] } });
  assert.deepEqual(await callTool('list_my_tasks', args, { spaceId, userId, role: 'viewer' }), {
    scope: 'mcp:read', result: { practice, paths: [{ ...path, done: '1', total: '3' }], tasks: [task] },
  });
  assert.equal(planReads, 2, 'MCP and Copilot do not read private plan settings');
  assert.equal(issueReads, 2, 'An agent must use a separate Work grant to read assigned issues');
});

test('My Tasks keeps finished and blocked assignments separate from resumable voluntary work', async t => {
  const spaceId = crypto.randomUUID(), userId = crypto.randomUUID();
  const finished = {
    id: 'finished', title: 'Assigned', done: 2, total: 2, due_date: '2027-01-02',
    nextIndex: null, nextPageId: null, nextPageTitle: null,
  };
  const blocked = { ...finished, id: 'blocked', done: 1 };
  const voluntary = {
    id: 'voluntary', title: 'Self-study', done: 1, total: 3, due_date: null,
    nextIndex: 0, nextPageId: 'a', nextPageTitle: 'First chapter',
  };
  t.mock.method(pool, 'query', (async (sql: string, params: unknown[]) => {
    if (sql.includes('WITH practice AS')) return { rows: [{ due: 0, upcoming: 0, nextDueAt: null }] };
    if (!sql.includes('FROM learning_paths')) return { rows: [] };
    assert.deepEqual(params, [spaceId, userId]);
    assert.match(sql, /pp.item_index >= 0 AND pp.item_index < jsonb_array_length\(lp.items\)/);
    assert.match(sql, /p.space_id = lp.space_id AND p.id::text = \(lp.items -> pp.item_index ->> 'pageId'\)/);
    assert.match(sql, /lp.assignees \? m.user_id::text OR p.id IS NOT NULL/);
    assert.match(sql, /WHERE w.assigned OR upcoming.id IS NOT NULL/);
    assert.match(sql, /CASE WHEN w.assigned THEN w.due_date::text END AS due_date/);
    return { rows: [
      { ...voluntary, assigned: false },
      { ...finished, assigned: true },
      { ...blocked, assigned: true },
    ] };
  }) as any);
  assert.deepEqual(await listMyTasks(spaceId, userId), {
    paths: [finished, blocked], started: [voluntary], tasks: [], completedToday: 0,
  });
});

test('large Copilot task previews survive AG-UI serialization and preserve both kinds and counts', async t => {
  const spaceId = crypto.randomUUID(), userId = crypto.randomUUID();
  const title = '"Quoted" \\ notes '.repeat(300);
  const page = {
    id: crypto.randomUUID(), title,
    markdown: Array.from({ length: 45 }, (_, i) => `- [ ] Read "${i}" ${'\\'.repeat(150)}`).join('\n'),
  };
  const paths = Array.from({ length: 12 }, () => ({
    id: crypto.randomUUID(), title, total: 3, done: 1, due_date: null, assigned: true,
    nextIndex: 1, nextPageId: page.id, nextPageTitle: title,
  }));
  t.mock.method(pool, 'query', (async (sql: string) => ({
    rows: sql.includes('FROM edition_assignments') ? [] : sql.includes('WITH practice AS') ? [{ due: 3, upcoming: 0, nextDueAt: null }] : sql.includes('FROM learning_paths') ? paths : [page],
  })) as any);
  const { result } = await getTool('list_my_tasks')!.run({}, { spaceId, userId, provider: null });
  const event = JSON.stringify({ ...result, hasScreenshot: false }).slice(0, 4000);
  const preview = JSON.parse(event);
  assert.equal(preview.truncated, true);
  assert.equal(preview.totalPaths, 12);
  assert.equal(preview.practice.due, 3);
  assert.equal(preview.totalTasks, 45);
  assert.equal(preview.route, '/app/tasks');
  assert.equal(preview.paths[0].id, paths[0].id);
  assert.equal(preview.paths[0].nextPageId, page.id);
  assert.equal(preview.tasks[0].pageId, page.id);
  assert.equal(preview.tasks[0].index, 0);
  const { result: full } = await callTool('list_my_tasks', {}, { spaceId, userId, role: 'viewer' });
  assert.equal(full.tasks.length, 45);
  assert.equal(full.paths[0].title, title);
});
