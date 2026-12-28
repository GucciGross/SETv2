import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import Fastify from 'fastify';
import { contentRoutes } from '../src/api/routes.js';
import { installSessionGuard } from '../src/auth/session.js';
import { codeRoutes } from '../src/code/routes.js';
import { config } from '../src/config.js';
import { databaseRoutes, pathRoutes } from '../src/databases/routes.js';
import { pool } from '../src/db.js';
import { fileRoutes } from '../src/files/routes.js';
import { draftRoutes } from '../src/learning/drafts.js';
import { studyNoteRoutes } from '../src/learning/notes.js';
import { practiceRoutes } from '../src/learning/practice.js';
import { revisionRoutes } from '../src/learning/revision.js';
import { learningActions } from '../src/mcp/learning-actions.js';
import { issueTokenPair } from '../src/mcp/oauth.js';
import { mcpRoutes } from '../src/mcp/routes.js';
import { actions, callTool, toolList } from '../src/mcp/tools.js';
import { modelsRoutes } from '../src/models3d/routes.js';
import { pageRoutes } from '../src/pages/routes.js';
import { ragRoutes } from '../src/rag/routes.js';
import { researchRoutes } from '../src/research/routes.js';
import { installRequestScope } from '../src/security/request-scope.js';
import { skillsRoutes } from '../src/skills/routes.js';
import { spaceRoutes } from '../src/spaces/routes.js';
import { studyRoutes } from '../src/study/routes.js';
import { subjectRoutes } from '../src/subjects/routes.js';
import { DEFAULT_SURFACES } from '../src/surfaces.js';
import { activityRoutes } from '../src/team/activity.js';
import { kitRoutes, myTasksRoutes } from '../src/team/mytasks.js';
import { commentRoutes, pathProgressRoutes } from '../src/team/routes.js';
import { wandgxRoutes } from '../src/wandgx/routes.js';

test('workspace action catalog and delegated API requests', async t => {
  // In-process Fastify only. No listener, migrations, service credentials or live database.
  const server = Fastify();
  const user = { id: randomUUID(), name: 'Fixture Editor', email: 'editor@example.invalid' };
  const spaceId = randomUUID(), otherSpace = randomUUID(), id = randomUUID();
  const ctx = { server, spaceId, userId: user.id, role: 'editor' };
  const revision = '0'.repeat(32);
  const prior = { jwtSecret: config.jwtSecret, mcpEnabled: config.mcpEnabled };
  Object.assign(config, { jwtSecret: randomUUID(), mcpEnabled: true });
  t.after(async () => { Object.assign(config, prior); await server.close(); });
  const unexpected = async () => { throw Error('Unexpected external operation'); };
  const outbound = t.mock.method(globalThis, 'fetch', unexpected);
  const transactions = t.mock.method(pool, 'connect', unexpected);
  let role = ctx.role;
  let resourceLookups = 0;
  const audit: string[] = [];
  t.mock.method(pool, 'query', async (sql: string, params: unknown[]) => {
    if (sql.includes('INSERT INTO mcp_tokens')) return { rows: [{ agent_id: crypto.randomUUID() }] };
    if (sql.includes('SELECT t.status, a.policy')) return { rows: [{ status: 'active', policy: 'granted' }] };
    if (sql.includes('INSERT INTO mcp_calls')) audit.push(JSON.stringify(params));
    if (/^(INSERT INTO|UPDATE) mcp_/.test(sql.trim())) return { rows: [] };
    if (sql.includes('FROM memberships WHERE user_id')) {
      assert.deepEqual(params, sql.includes('access_rules') ? [user.id, spaceId, 'mcpUse'] : [user.id, spaceId]);
      return { rows: [{ role, active: true }] };
    }
    if (sql.includes('FROM users WHERE id')) {
      assert.deepEqual(params, [user.id]);
      return { rows: [user] };
    }
    if (sql.includes('SELECT database_id FROM db_views')) return { rows: [{ database_id: id }] };
    // Both workspaces can have the same editor. The resource's real workspace
    // must be checked against the grant before reading any content.
    if (/^SELECT (?:\w+\.)?space_id FROM /.test(sql)) {
      assert.deepEqual(params, [id]);
      resourceLookups++;
      return { rows: [{ space_id: otherSpace }] };
    }
    if (sql.includes('FROM pages') && sql.includes(' AS revision')) {
      assert.deepEqual(params, [spaceId, id]);
      return { rows: [{ id, title: 'Lesson', markdown: 'Read me', revision }] };
    }
    if (sql.includes('FROM settings')) {
      assert.deepEqual(params, [spaceId]);
      return { rows: [{ data: { provider: 'private-fixture', surfaces: {
        paths: true, terminal: false, coding: 'private-fixture', hidden: true,
      } } }] };
    }
    if (sql.includes('FROM workspace_members m JOIN users')) {
      assert.deepEqual(params, [spaceId, role === 'owner']);
      return { rows: [{ ...user, role }] };
    }
    throw Error('Unexpected SQL in workspace action test');
  });
  const routes = new Set<string>();
  const requests: string[] = [];
  server.addHook('onRoute', route => { routes.add(route.method + ' ' + route.url); });
  server.addHook('preValidation', async req => {
    if (req.url !== '/api/mcp') requests.push(JSON.stringify([req.url, req.headers, req.body]));
  });
  installSessionGuard(server);
  installRequestScope(server);
  await server.register(async api => {
    await api.register(contentRoutes, { prefix: '/v1' });
    for (const register of [
      (await import('../src/spaces/collections.js')).collectionRoutes, spaceRoutes, pageRoutes, databaseRoutes, pathRoutes, practiceRoutes, revisionRoutes, draftRoutes,
      (await import("../src/intelligence/routes.js")).intelligenceRoutes, studyNoteRoutes, ragRoutes, subjectRoutes, researchRoutes, studyRoutes, modelsRoutes, fileRoutes,
      codeRoutes, commentRoutes, pathProgressRoutes, myTasksRoutes, kitRoutes, activityRoutes, mcpRoutes,
      skillsRoutes, wandgxRoutes,
    ]) await register(api);
  }, { prefix: '/api' });
  await server.ready();
  const run = async (name: string, args: unknown = {}) => (await callTool(name, args, ctx)).result;

  await t.test('catalog names are unique and actions resolve to registered JSON routes', () => {
    const tools = toolList();
    assert.equal(new Set(tools.map(tool => tool.name)).size, tools.length);
    for (const action of actions) {
      assert.ok(routes.has(action.method + ' /api' + action.path), action.name);
      const tool = tools.find(tool => tool.name === action.name);
      assert.ok(tool, action.name);
      assert.equal(tool.annotations.readOnlyHint, action.method === 'GET', action.name);
      assert.equal(tool.inputSchema.additionalProperties, false, action.name);
      assert.equal(tool.inputSchema.properties.spaceId, undefined, action.name);
    }
  });

  await t.test('MCP, HTTP, OpenAPI and the public tool index agree on inputs', async () => {
    const manual = await readFile(new URL('../../web/public/SET-AGENT.md', import.meta.url), 'utf8');
    const index = manual.split('## Tool index')[1];
    const rows = [...index.matchAll(/^\| `(\w+)` \| [^|]+ \| [^|]+ \| ([^|]+) \|/gm)];
    const keys = new Map(rows.map(([, name, cell]) => [name, [...cell.matchAll(/`(\w+)`/g)].map(m => m[1]).sort()]));
    assert.equal(keys.size, rows.length, 'Duplicate tool in SET-AGENT.md');
    const { tools } = (await server.inject('/api/v1/tools')).json();
    const mcp = (await server.inject('/api/mcp/docs.json')).json();
    const { paths } = (await server.inject('/api/v1/openapi.json')).json();
    const schemas = new Map<string, any>(mcp.tools.map((tool: any) => [tool.name, tool]));
    assert.equal(schemas.size, tools.length);
    for (const { name, inputSchema, outputSchema } of tools) {
      assert.deepEqual(keys.get(name), [...(inputSchema.required ?? [])].sort(), 'SET-AGENT.md · ' + name);
      assert.deepEqual(schemas.get(name)?.inputSchema, inputSchema, 'MCP · ' + name);
      assert.deepEqual(schemas.get(name)?.outputSchema, outputSchema, 'MCP result · ' + name);
      const { requestBody: request, responses } = paths['/spaces/{spaceId}/tools/' + name].post;
      assert.deepEqual(request.content['application/json'].schema.properties.arguments, inputSchema, 'OpenAPI · ' + name);
      const result = responses[200].content['application/json'].schema.properties.result;
      assert.deepEqual(result, outputSchema ?? {}, 'OpenAPI result · ' + name);
    }
    for (const name of ['setup_workspace', 'list_workspace_agents', 'list_sops', 'prepare_sop_update',
      'get_agent_permissions', 'create_page', 'read_page', 'create_notebook', 'add_notebook_source', 'prepare_course_draft',
      'create_handoff', 'get_agent_inbox', 'get_handoff_history', 'accept_handoff', 'update_handoff',
      'complete_handoff', 'decline_handoff', 'cancel_handoff',
      'preview_voice_memo', 'import_voice_memo', 'find_tagged_knowledge', 'set_knowledge_tags'])
      assert.equal(schemas.get(name)?.outputSchema?.type, 'object', name);
  });

  await t.test('foreign resources fail after lookup, including joined resources and writes', async () => {
    const bodies: Record<string, unknown> = {
      replace_page_markdown: { revision, markdown: 'Edited' },
      save_research_to_collection: { collectionId:id, revision:'0'.repeat(64) },
      create_database_view: { name: 'Agenda', type: 'calendar' },
      create_unlinked_database_row: { createPage: false, cells: {} },
      update_learning_path: { title: 'Revision' },
      assign_learning_path: { assignees: [], expected: { assignees: [], dueDate: null } },
      set_learning_path_progress: { itemIndex: 0, done: true, pageId: id },
      rate_practice_card: { index: 0, pageId: id, version: '1', rating: 'again' },
      update_quiz_settings: { shuffle: true },
      review_study_card: { itemIndex: 0, grade: 1 },
      rename_model_3d: { name: 'Fixture' },
    };
    const resources = actions.filter(a => !a.path.includes(':spaceId') && a.path.includes('/:'));
    assert.ok(resources.filter(a => learningActions.includes(a)).length >= 12);
    for (const action of resources) {
      const args = Object.fromEntries([...action.path.matchAll(/:(\w+)/g)].map(([, key]) => [key, id]));
      const before = resourceLookups;
      await assert.rejects(run(action.name, {
        ...args, ...(action.input ? { body: bodies[action.name] ?? {} } : {}),
      }), /Resource not available in this workspace/, action.name);
      assert.equal(resourceLookups, before + 1, action.name);
    }
  });

  await t.test('stale grants, viewer writes and malformed arguments fail before dispatch', async () => {
    const before = requests.length;
    role = 'viewer';
    await assert.rejects(run('read_document', { documentId: id }), /Insufficient workspace access/);
    ctx.role = role;
    await assert.rejects(run('trash_page', { id }), /Insufficient workspace access/);
    role = ctx.role = 'editor';
    await assert.rejects(run('get_learning_path', { id, spaceId: otherSpace }), /Check the action arguments/);
    await assert.rejects(run('get_learning_path', { id: '../spaces' }), /Check the action arguments/);
    await assert.rejects(run('toggle_page_task', { body: { pageId: id, index: 0, checked: true } }), /Check the action arguments/);
    await assert.rejects(run('create_database', { body: { name: 'Test', spaceId: otherSpace } }), /Check the action arguments/);
    await assert.rejects(run('update_document', { documentId: id, body: { markdown: 'Edited' } }), /Check the action arguments/);
    await assert.rejects(run('get_practice_plan', { query: { token: 'private-fixture' } }), /Check the action arguments/);
    assert.equal(requests.length, before);
  });

  await t.test('read grants dispatch scoped requests without credentials or private response fields', async () => {
    const { access_token } = await issueTokenPair(user.id, spaceId, 'fixture', 'mcp:read');
    const before = requests.length;
    const rpc = (name: string, args: object = {}) => ({
      jsonrpc: '2.0', id: name, method: 'tools/call', params: { name, arguments: args },
    });
    const response = await server.inject({
      method: 'POST', url: '/api/mcp',
      headers: { authorization: 'Bearer ' + access_token, cookie: 'session=private-fixture' },
      payload: [rpc('list_work_surfaces'), rpc('list_workspace_members'), rpc('read_document', { documentId: id }),
        rpc('delete_learning_path', { id })],
    });
    assert.equal(response.statusCode, 200);
    const [settings, roster, document, deletion] = response.json();
    assert.deepEqual(settings.result.structuredContent, { surfaces: { ...DEFAULT_SURFACES, paths: true, terminal: false } });
    assert.deepEqual(roster.result.structuredContent, { members: [{ id: user.id, name: user.name, role }] });
    assert.deepEqual(document.result.structuredContent, { id, title: 'Lesson', markdown: 'Read me', revision });
    assert.equal(deletion.result.isError, true);
    assert.equal(requests.length, before + 3);
    assert.equal(audit.length, 4);
    const trace = [...requests, response.body, ...audit].join('\n');
    assert.doesNotMatch(trace, /private-fixture|editor@example\.invalid|"authorization"|"cookie"/i);
    assert.ok(!trace.includes(access_token));
  });
  assert.equal(outbound.mock.callCount(), 0);
  assert.equal(transactions.mock.callCount(), 0);
});
