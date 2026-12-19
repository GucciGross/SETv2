import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test, type TestContext } from 'node:test';
import { config } from '../src/config.js';
import { pool } from '../src/db.js';
import { HANDOFF_TOOLS } from '../src/mcp/handoffs.js';

const [tool] = HANDOFF_TOOLS;
function setup(t: TestContext, role = 'owner') {
  const appUrl = config.appUrl, env = process.env;
  config.appUrl = 'https://set.example.invalid/path?unrelated=fixture-secret';
  process.env = { ...env, SET_DEPLOYMENT_MODE: 'self-hosted' };
  t.after(() => { config.appUrl = appUrl; process.env = env; });
  const ctx = { userId: randomUUID(), spaceId: randomUUID(), role };
  const member = { role, active: true };
  const surfaces = { paths: true, coding: true, terminal: true, threeD: true };
  const db = t.mock.method(pool, 'query', async (sql: string, params: string[]) => {
    assert.match(sql, /^SELECT /);
    if (sql.includes('FROM memberships')) {
      assert.deepEqual(params, [ctx.userId, ctx.spaceId]);
      return { rows: [member] };
    }
    assert.match(sql, /FROM settings/);
    assert.deepEqual(params, [ctx.spaceId]);
    return { rows: [{ data: { surfaces, secret: 'fixture-secret' } }] };
  });
  const run = (action: string) => tool.run({ action }, ctx);
  return { ctx, member, surfaces, db, run, base: 'https://set.example.invalid/app/space/' + ctx.spaceId + '/' };
}

test('workspace handoffs return only fixed, read-only review steps for the connected workspace', async t => {
  const { base, run } = setup(t);
  assert.equal(tool.name, 'review_workspace_action');
  assert.equal(tool.scope, 'mcp:read');
  assert.equal(tool.annotations.readOnlyHint, true);
  const actions = (tool.inputSchema as any).properties.action.enum;
  for (const action of actions) {
    const result = await run(action);
    assert.deepEqual(Object.keys(result).sort(), ['action', 'changed', 'nextStep', 'reviewUrl']);
    assert.equal(result.action, action);
    assert.equal(result.changed, false);
    assert.ok(result.reviewUrl.startsWith(base) && result.nextStep.length > 0);
    assert.doesNotMatch(JSON.stringify(result), /fixture-secret/);
  }
  assert.equal((await run('google_drive')).reviewUrl, base + 'settings?tab=workspace');
  assert.equal((await run('skill_approval')).reviewUrl, base + 'notebooks?teach=1');
  assert.equal((await run('training_import')).reviewUrl, base + 'paths?import');
});

test('procedure handoffs send people to permitted personal views without exposing a task or making a decision', async t => {
  const { base, run, ctx, member, surfaces } = setup(t, 'viewer');
  const targets = [
    ['procedure_tasks', 'tasks', 'My Tasks', 'viewer'],
    ['procedure_update', 'paths', 'Prepare update', 'editor'],
    ['alignment', 'paths?alignment', 'View report', 'editor'],
    ['procedure_review', 'paths?alignment=pending', 'Review proposal', 'owner'],
    ['procedure_repair', 'paths?alignment=materials', 'paused material', 'owner'],
  ];
  const roles = ['viewer', 'editor', 'owner'];
  for (const role of roles) {
    member.role = ctx.role = role;
    for (const [action, path, next, minimum] of targets) {
      if (roles.indexOf(role) < roles.indexOf(minimum)) {
        await assert.rejects(run(action), /access/);
        continue;
      }
      const result = await run(action);
      assert.equal(result.reviewUrl, base + path);
      assert.ok(result.nextStep.includes(next));
      assert.equal(result.changed, false);
    }
  }
  member.role = 'editor';
  await assert.rejects(run('procedure_review'), /access/);
  member.role = 'owner';
  surfaces.paths = false;
  for (const [action] of targets) await assert.rejects(run(action), /disabled/);
});

test('clients cannot override destinations, pass decisions or supply another workspace', async t => {
  const { ctx, db } = setup(t);
  for (const args of [{}, { action: 'constructor' }, { action: 'https://example.invalid' },
    { action: 'workspace', spaceId: randomUUID() }, { action: 'mcp', url: '/other' },
    { action: 'terminal', command: 'help' }, { action: 'skill_approval', approve: true },
    { action: 'procedure_review', approve: true }, { action: 'procedure_repair', releaseId: randomUUID() },
    { action: 'procedure_tasks', answers: [1] }])
    await assert.rejects(tool.run(args, ctx), /listed action/);
  await assert.rejects(tool.run({ action: 'workspace' }, { ...ctx, spaceId: '../other' }), /unavailable/);
  assert.equal(db.mock.callCount(), 0);
});

test('roles and membership are rechecked for each request including Cloud access changes', async t => {
  const { ctx, member, run } = setup(t, 'viewer');
  await run('receipts');
  await run('assessment');
  await assert.rejects(run('providers'), /access/);
  member.role = ctx.role = 'editor';
  await run('providers');
  for (const action of ['google_drive', 'members', 'mcp', 'h5p_libraries'])
    await assert.rejects(run(action), /access/);
  member.role = 'viewer';
  await assert.rejects(run('assessment'), /access/);
  member.role = ctx.role = 'owner';
  process.env.SET_DEPLOYMENT_MODE = 'cloud';
  await run('google_drive');
  for (const action of ['channels', 'research']) await assert.rejects(run(action), /self-hosted/);
  member.active = false;
  await assert.rejects(run('google_drive'), /access/);
});

test('disabled work surfaces block only their respective links', async t => {
  const { surfaces, run } = setup(t);
  surfaces.paths = surfaces.threeD = surfaces.terminal = surfaces.coding = false;
  for (const action of ['receipts', 'practice', 'training_import', 'model_upload', 'run_code', 'terminal'])
    await assert.rejects(run(action), /disabled/);
  await run('work_surfaces');
  await run('page_import');
});
