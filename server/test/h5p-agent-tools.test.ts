import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import AdmZip from 'adm-zip';
import Fastify from 'fastify';
import { getTool, TOOL_DEFS } from '../src/agents/tools.js';
import { config } from '../src/config.js';
import { sourceCardReads } from '../src/h5p/sourceCards.js';
import { activityList } from '../src/h5p/domain.js';
import { summary, type ActivityRow } from '../src/h5p/service.js';
import { pool } from '../src/db.js';
import { issueTokenPair } from '../src/mcp/oauth.js';
import { mcpRoutes } from '../src/mcp/routes.js';
import { callTool, toolList, TOOLS } from '../src/mcp/tools.js';

const spaceId = crypto.randomUUID(), userId = crypto.randomUUID(), pathId = crypto.randomUUID();
const request = { pathId, requestId: crypto.randomUUID(), type: 'branching' };
const agent = { spaceId, userId, provider: null }, client = { spaceId, userId, role: 'editor' };
const cards = 'h5p_create_from_source', preview = 'h5p_preview_source_cards';
const find = 'h5p_list_training_paths', create = 'h5p_create_from_training', publish = 'h5p_publish_activity';

function fixture(t: TestContext, query: (sql: string, args: unknown[]) => unknown[] = sql => assert.fail(sql)) {
  const access = { role: 'editor', paths: true };
  t.mock.method(pool, 'query', (async (sql: string, args: unknown[]) => {
    if (sql.includes('INSERT INTO mcp_tokens')) return { rows: [{ agent_id: crypto.randomUUID() }] };
    if (sql.includes('LEFT JOIN workspace_access')) {
      assert.deepEqual(args, [spaceId, userId]);
      return { rows: [] };
    }
    if (sql.includes('FROM memberships')) {
      assert.deepEqual(args, sql.includes('access_rules') ? [userId, spaceId, 'mcpUse'] : [userId, spaceId]);
      return { rows: access.role ? [{ role: access.role }] : [] };
    }
    if (sql.includes('FROM settings')) {
      assert.deepEqual(args, [spaceId]);
      return { rows: [{ data: { surfaces: { paths: access.paths } } }] };
    }
    if (sql.includes('FROM users')) return { rows: [{ id: userId, name: 'Fixture', email: 'fixture@example.test' }] };
    return { rows: query(sql, args) };
  }) as any);
  return access;
}

test('H5P discovery distinguishes the published learner view from the author source trail', () => {
  const row: ActivityRow = {
    id: crypto.randomUUID(), space_id: spaceId, title: 'Draft correction', draft_revision: 3,
    published_revision: 2, published_title: 'Check the tray', archived: false, role: 'editor',
    source_deck_id: null, source_activity_id: null, updated_at: new Date().toISOString(), access_epoch: 1,
    card_source: { kind: 'page', id: pathId, title: 'Intake', revision: 'a'.repeat(64), releaseId: crypto.randomUUID() },
    published_source_revision: 'b'.repeat(64),
  };
  const inspect = (item: ReturnType<typeof summary>) => activityList.safeParse({
    total: 1, activities: [item], canInstall: false, canEdit: item.canEdit,
  });
  assert.ok(inspect(summary(row)).success);
  const learner = summary({ ...row, role: 'viewer' });
  assert.equal(learner.title, row.published_title);
  assert.equal(learner.draftRevision, row.published_revision);
  assert.ok(inspect(learner).success);
  assert.ok(!inspect({ ...learner, cardSource: row.card_source }).success);
  assert.ok(!inspect({ ...learner, publishedSourceRevision: row.published_source_revision }).success);
  assert.ok(!inspect({ ...learner, publishedRevision: null }).success);
  assert.ok(toolList().find(t => t.name === 'h5p_list_activities')?.outputSchema);
});

test('Copilot and MCP expose the same source and draft tools with separate publication', () => {
  for (const name of [find, create, preview, cards, 'h5p_create_draft', 'h5p_save_draft', publish]) {
    const tool = toolList().find(t => t.name === name)!;
    assert.equal(getTool(name)!.write, ![find, preview].includes(name));
    assert.equal(tool.annotations.readOnlyHint, [find, preview].includes(name));
    assert.deepEqual(TOOL_DEFS.find(t => t.function.name === name)!.function.parameters, tool.inputSchema);
  }
  const draft = toolList().find(t => t.name === create)!;
  assert.equal(draft.annotations.idempotentHint, true);
  assert.deepEqual(draft.inputSchema.required, ['pathId', 'requestId', 'type']);
  assert.deepEqual(draft.inputSchema.properties.type.enum, ['auto', 'branching', 'sequence', 'cards', 'blanks', 'quiz', 'roleplay', 'mistake']);
  assert.equal(draft.inputSchema.additionalProperties, false);
});

test('saved source tools distinguish page, notebook and versioned requests before opening any source', async t => {
  const draft = toolList().find(t => t.name === cards)!;
  assert.equal(draft.annotations.idempotentHint, true);
  assert.deepEqual(draft.inputSchema.required, ['source', 'requestId']);
  assert.deepEqual(toolList().find(t => t.name === preview)!.inputSchema.required, ['source']);
  const source = { kind: 'page', id: pathId };
  const input = { source, requestId: request.requestId };
  const access = fixture(t);
  for (const extra of [{ revision: '1' }, { publish: true }, { cards: [] }, { assignment: userId },
    { source: { ...source, sourceId: userId } }, { source: { kind: 'notebook', id: pathId } }]) {
    await assert.rejects(callTool(cards, { ...input, ...extra }, client), { name: 'ZodError' });
  }
  access.role = 'viewer';
  await assert.rejects(callTool(cards, input, client), /editor access/i);
  await assert.rejects(callTool(preview, { source }, client), /editor access/i);
  access.role = '';
  assert.equal((await getTool(cards)!.run(input, agent)).ok, false);
});

test('a pinned publication validates the source type and requires the corresponding read grant', async t => {
  const source = { kind: 'page', id: pathId }, revision = 'a'.repeat(64);
  const note = { kind: 'notebook', id: userId, sourceId: pathId };
  const input = { activityId: crypto.randomUUID(), expectedRevision: 1 };
  assert.deepEqual(sourceCardReads(publish, input), []);
  assert.deepEqual(sourceCardReads(publish, { ...input, expectedSource: { source, revision } }), ['read_page']);
  assert.deepEqual(sourceCardReads(publish, { ...input, source, expectedSource: { source: note, revision } }), ['get_source']);
  const passage = { ...note, chunkId: crypto.randomUUID() };
  const grants = ['get_source', 'list_source_chunks'];
  assert.deepEqual(sourceCardReads(publish, { ...input, expectedSource: { source: passage, revision } }), grants);
  for (const tool of [preview, cards]) assert.deepEqual(sourceCardReads(tool, { source: passage }), grants);
  assert.deepEqual(toolList().find(t => t.name === publish)!.inputSchema.properties.expectedSource.required, ['source', 'revision']);
  fixture(t);
  for (const expectedSource of [{ source }, { revision }, { source, revision: 'abc' }, { source: { ...note, sourceId: undefined }, revision }]) {
    await assert.rejects(callTool(publish, { ...input, expectedSource }, client), { name: 'ZodError' });
  }
});

test('source discovery is scoped, paginated and never reads draft documents, lesson text or learner records', async t => {
  const paths = Array.from({ length: 9 }, (_, i) => ({ pathId: crypto.randomUUID(), title: 'Desk ' + i, lessonCount: 3, questionCount: 2 }));
  const access = fixture(t, (sql, args) => {
    assert.match(sql, /FROM learning_paths\s+WHERE space_id = \$1/);
    assert.match(sql, /jsonb_path_query_array\(e.snapshot,'\$\.lessons\[\*\]\.recall'\)/);
    assert.match(sql, /SELECT edition_id FROM procedure_guidance h WHERE h.path_id=learning_paths.id/);
    assert.doesNotMatch(sql, /SELECT \*|markdown|training_drafts|JOIN|pages|progress/i);
    assert.deepEqual(args, [spaceId, 'Desk', 8]);
    return paths;
  });
  const args = { search: ' Desk ', offset: 8 }, result = { paths: paths.slice(0, 8), nextOffset: 16 };
  assert.deepEqual(await getTool(find)!.run(args, agent), { ok: true, result });
  assert.deepEqual(await callTool(find, args, client), { scope: 'mcp:read', result });
  access.paths = false;
  await assert.rejects(callTool(find, args, client), /Enable Learning Paths/);
  await assert.rejects(callTool(create, request, client), /Enable Learning Paths/);
});

test('placement search scopes the activity before disclosing attached paths and checks both agent interfaces', async t => {
  const activityId = crypto.randomUUID();
  const result = { publishedRevision: 3, paths: [{ pathId, title: 'Lending', attached: true, lessonCount: 1 }] };
  let visibleSpace = spaceId;
  const access = fixture(t, (sql, args) => {
    if (sql.includes('FROM h5p_activities')) {
      assert.deepEqual(args, [activityId, userId]);
      return [{ id: activityId, space_id: visibleSpace, role: 'editor', published_revision: 3 }];
    }
    assert.match(sql, /x\.activity_id = \$4 AND x\.path_id = learning_paths\.id/);
    assert.doesNotMatch(sql, /assignees|progress|learner|markdown/i);
    assert.deepEqual(args, [spaceId, 'Lending', 0, activityId]);
    return result.paths;
  });
  const args = { search: 'Lending', activityId };
  assert.deepEqual(await getTool(find)!.run(args, agent), { ok: true, result });
  assert.deepEqual(await callTool(find, args, client), { scope: 'mcp:read', result });
  await assert.rejects(callTool(find, { activityId: 'not-an-id' }, client), { name: 'ZodError' });
  visibleSpace = crypto.randomUUID();
  await assert.rejects(callTool(find, args, client), /not found in the connected workspace/);
  access.role = 'viewer';
  await assert.rejects(callTool(find, args, client), /editor access/);
  const attach = toolList().find(t => t.name === 'h5p_attach_activity')!;
  assert.equal(attach.annotations.idempotentHint, true);
  assert.equal(attach.inputSchema.properties.expectedPublishedRevision.minimum, 1);
});

test('stale editor context, foreign destinations and smuggled publication cannot create a draft', async t => {
  const access = fixture(t, (sql, args) => {
    assert.match(sql, /SELECT id FROM learning_paths WHERE id=\$1 AND space_id=\$2/);
    assert.deepEqual(args, [pathId, spaceId]);
    return [];
  });
  const connect = t.mock.method(pool, 'connect', () => assert.fail('No write transaction should start'));
  await assert.rejects(callTool(create, request, client), /not in this workspace/);
  for (const extra of [{ publish: true }, { spaceId }, { userId }, { requestId: 'missing' }, { type: 'unknown' }]) {
    assert.equal((await getTool(create)!.run({ ...request, ...extra }, agent)).ok, false);
    await assert.rejects(callTool(create, { ...request, ...extra }, client), { name: 'ZodError' });
  }
  access.role = 'viewer';
  await assert.rejects(callTool(find, {}, client), /editor access/);
  await assert.rejects(callTool(create, request, client), /editor access/);
  assert.match((await getTool(create)!.run(request, agent)).result.error, /editor access/);
  access.role = '';
  await assert.rejects(callTool(create, request, client), /Workspace not found/);
  assert.equal(connect.mock.callCount(), 0);
});

test('the agent and MCP share the same training receipt and return the latest saved revision on retry', async t => {
  const id = crypto.randomUUID();
  fixture(t, sql => {
    if (sql.includes('FROM learning_paths')) return [{ id: pathId }];
    assert.match(sql, /FROM h5p_activities/);
    return [{ id, space_id: spaceId, role: 'editor', title: 'Desk', draft_revision: 3, published_revision: null }];
  });
  let receipt: unknown;
  t.mock.method(pool, 'connect', (async () => ({
    release() {},
    async query(sql: string, args: unknown[]) {
      if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)) return;
      assert.deepEqual(args.slice(0, 3), [spaceId, userId, request.requestId]);
      receipt ??= args[3];
      if (sql.includes('INSERT INTO training_activities')) return { rowCount: 0 };
      assert.match(sql, /FROM training_activities/);
      return { rows: args[3] === receipt ? [{ activity_id: id, format: 'branching' }] : [] };
    },
  })) as any);
  const { result } = await callTool(create, request, client);
  assert.equal(result.reused, true);
  assert.equal(result.activity.draftRevision, 3);
  assert.equal(result.activity.publishedRevision, null);
  assert.equal(result.studioUrl, `/app/space/${spaceId}/h5p/${id}?preview=1`);
  assert.deepEqual(await getTool(create)!.run(request, agent), { ok: true, result });
  await assert.rejects(callTool(create, { ...request, title: 'Changed' }, client), /already used/);
});

test('every MCP batch call checks the grant before dispatch, even for a current editor', async t => {
  fixture(t, sql => sql.includes('SELECT t.status, a.policy') ? [{ status: 'active', policy: 'granted' }] : []);
  const app = Fastify();
  const enabled = config.mcpEnabled;
  config.mcpEnabled = true;
  t.after(async () => { config.mcpEnabled = enabled; await app.close(); });
  await mcpRoutes(app);
  const calls: string[] = [];
  const batch = [find, create, publish].map((name, id) => {
    t.mock.method(TOOLS.find(tool => tool.name === name)!, 'run', async () => { calls.push(name); return {}; });
    return { id, jsonrpc: '2.0', method: 'tools/call', params: { name, arguments: {} } };
  });
  async function send(scope: string) {
    const { access_token } = await issueTokenPair(userId, spaceId, 'fixture', scope);
    const response = await app.inject({
      method: 'POST', url: '/mcp', headers: { authorization: 'Bearer ' + access_token }, payload: batch,
    });
    assert.equal(response.statusCode, 200);
    return response.json();
  }
  const [read, draft, publication] = await send('mcp:read');
  assert.equal(read.result.isError, false);
  for (const { result } of [draft, publication]) {
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /mcp:write/);
  }
  assert.deepEqual(calls, [find]);
  await send('mcp:read mcp:write');
  assert.deepEqual(calls, [find, find, create, publish]);
});

test('large native Branching Scenario semantics can be explored without truncating a field', async t => {
  fixture(t);
  const dir = await mkdtemp(join(tmpdir(), 'set-h5p-tools-')), old = config.dataDir;
  config.dataDir = dir;
  t.after(async () => { config.dataDir = old; await rm(dir, { recursive: true, force: true }); });
  const library = { machineName: 'H5P.BranchingScenario', majorVersion: 1, minorVersion: 8 };
  const folder = 'H5P.BranchingScenario-1.8';
  const path = join(dir, 'h5p', 'libraries', folder);
  const zip = new AdmZip(fileURLToPath(new URL('../h5p/libraries.h5p', import.meta.url)));
  await mkdir(path, { recursive: true });
  await writeFile(join(path, 'library.json'), JSON.stringify({ ...library, title: 'Branching', patchVersion: 0, runnable: 1 }));
  await writeFile(join(path, 'semantics.json'), zip.readAsText(folder + '/semantics.json'));
  const types = getTool('h5p_content_types')!;
  const list = await types.run({ search: 'branch' }, agent);
  assert.equal(list.result.libraries[0].machineName, library.machineName);
  const field = 'branchingScenario.content';
  const index = await types.run({ library }, agent);
  assert.ok(index.result.fields.includes(field));
  const content = await types.run({ library, field }, agent);
  assert.ok(JSON.stringify(content.result).length < 4000);
  assert.equal(content.result.semantics[0].name, 'content');
  const nested = await callTool(types.name, { library, field: field + '.type' }, client);
  assert.equal(nested.result.semantics[0].type, 'library');
  await assert.rejects(callTool(types.name, { library, field: '__proto__' }, client), /Unknown field/);
});

test('the source reader must be available on the same MCP grant as the card operation', async t => {
  const allowed = [preview, cards, 'read_page'];
  fixture(t, sql => sql.includes('SELECT t.status, a.policy') ?
    [{ status: 'active', policy: 'granted', allowed_tools: allowed }] : []);
  const app = Fastify(), enabled = config.mcpEnabled;
  config.mcpEnabled = true;
  t.after(async () => { config.mcpEnabled = enabled; await app.close(); });
  await mcpRoutes(app);
  const calls: string[] = [];
  for (const name of [preview, cards]) {
    t.mock.method(TOOLS.find(tool => tool.name === name)!, 'run', async () => { calls.push(name); return {}; });
  }
  const send = async (kind: 'notebook' | 'page') => {
    const source = { kind, id: pathId, ...(kind === 'notebook' && { sourceId: userId }) };
    const { access_token } = await issueTokenPair(userId, spaceId, 'fixture', 'mcp:read mcp:write');
    const payload = [preview, cards].map((name, id) => ({
      id, jsonrpc: '2.0', method: 'tools/call', params: { name, arguments: { source, ...(id && { requestId: request.requestId }) } },
    }));
    const response = await app.inject({ method: 'POST', url: '/mcp', headers: { authorization: 'Bearer ' + access_token }, payload });
    return response.json();
  };
  for (const { result } of await send('notebook')) assert.match(result.content[0].text, /get_source/);
  assert.deepEqual(calls, []);
  await send('page');
  assert.deepEqual(calls, [preview, cards]);
  allowed[2] = 'get_source';
  for (const { result } of await send('page')) assert.match(result.content[0].text, /read_page/);
  await send('notebook');
  assert.deepEqual(calls, [preview, cards, preview, cards]);
});
