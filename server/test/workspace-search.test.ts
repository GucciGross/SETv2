import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import { pool } from '../src/db.js';
import { signToken } from '../src/lib/tokens.js';
import { pageRoutes } from '../src/pages/routes.js';
import { getTool } from '../src/agents/tools.js';
import { callTool } from '../src/mcp/workspace-tools.js';

const spaceId = crypto.randomUUID(), userId = crypto.randomUUID();
const matches = {
  pages: [{ id: 'p', title: 'Solar guide', icon: null }],
  notebooks: [{ id: 'n', title: 'Solar notes' }],
  databases: [{ id: 'd', name: 'Solar inventory' }],
};
const updated_at = '2026-01-01T00:00:00.000Z';
const source = { id: 's', title: 'Solar film', notebookId: 'n', notebookTitle: 'Solar notes', chunkId: null };

test('memory rechecks membership on every lookup and shares the same read operation with Copilot', async t => {
  const pageId = crypto.randomUUID();
  const args = { pageId };
  const ctx = { userId, spaceId, role: 'viewer', provider: null };
  const tool = getTool('recall_memory')!;
  assert.equal(tool.write, false);
  let member = true;
  t.mock.method(pool, 'query', (async (sql: string, params: unknown[]) => {
    if (sql.includes('FROM memberships')) {
      assert.deepEqual(params, [userId, spaceId]);
      return { rows: member ? [{ role: 'viewer' }] : [] };
    }
    assert.ok(member);
    assert.deepEqual(params, [spaceId, pageId, null, 3, userId]);
    assert.match(sql, /memory_access\(\$1,\$5\)/);
    assert.match(sql, /WHERE l\.agents/);
    return { rows: [{ id: pageId, title: 'Handover', lessons: [] }] };
  }) as any);
  const copilot = await tool.run(args, ctx);
  assert.equal(copilot.result.matches[0].url, `/app/space/${spaceId}/page/${pageId}`);
  const lookup = () => callTool('recall_memory', args, ctx);
  assert.deepEqual(await lookup(), { scope: 'mcp:read', result: copilot.result });
  member = false;
  await assert.rejects(lookup, /access is unavailable/);
  await assert.rejects(tool.run(args, ctx), /access is unavailable/);
});

test('invalid memory requests cannot fall back to recent pages or override the grant', async () => {
  for (const args of [{ query: ' ' }, { query: 'x '.repeat(13) }, { limit: 11 }, { limit: 0.5 },
    { pageId: 'invalid' }, { spaceId: crypto.randomUUID() }]) {
    await assert.rejects(callTool('recall_memory', args, { userId, spaceId, role: 'owner' }), /Check the keywords/);
  }
});

function mockSearch(t: TestContext, rows = matches) {
  const limits: Record<string, number> = {};
  const query = t.mock.method(pool, 'query', (async (sql: string, params: unknown[]) => {
    if (sql.includes('FROM memberships')) {
      return { rows: params[0] === userId && params[1] === spaceId ? [{ role: 'viewer' }] : [] };
    }
    if (sql.includes('p.tags @>')) {
      assert.deepEqual(params, [spaceId, 'solar', 0]);
      return { rows: [] };
    }
    if (sql.includes('FROM sources s')) {
      assert.deepEqual(params, [spaceId, '%Solar%', 10, 'Solar']);
      assert.match(sql, /n\.space_id = \$1/);
      assert.match(sql, /hit\.notebook_id = n\.id/);
      assert.match(sql, /s\.status = 'ready'/);
      limits.sources = Number(params[2]);
      return { rows: [source] };
    }
    const table = /FROM (?:guidance_)?(pages|notebooks|databases)\b/.exec(sql)?.[1] as keyof typeof matches;
    assert.ok(table, sql);
    assert.match(sql, /space_id = \$1/);
    assert.match(sql, /ILIKE \$2/);
    assert.match(sql, /LIMIT \$3/);
    assert.deepEqual(params.slice(0, 2), [spaceId, '%Solar%']);
    limits[table] = Number(params[2]);
    if (table === 'pages') {
      assert.match(sql, sql.includes('updated_at') ? /deleted_at IS NULL/ : /FROM guidance_pages[\s\S]+NOT superseded/);
      assert.match(sql, /markdown ILIKE \$2/);
      if (sql.includes('updated_at')) return { rows: rows.pages.map(page => ({ ...page, updated_at })) };
    }
    return { rows: rows[table] };
  }) as any);
  return { limits, query };
}

test('workspace search requires membership, skips short terms and retains web metadata for viewers', async t => {
  const { limits } = mockSearch(t);
  const app = Fastify();
  t.after(() => app.close());
  await app.register(pageRoutes);
  const token = signToken({ id: userId, name: 'Reader', email: 'reader@example.invalid' });
  const headers = { authorization: `Bearer ${token}` };
  const url = `/spaces/${spaceId}/search`;
  assert.equal((await app.inject({ url, query: { q: 'Solar' } })).statusCode, 401);
  assert.equal((await app.inject({ url: `/spaces/${crypto.randomUUID()}/search?q=Solar`, headers })).statusCode, 404);
  const short = await app.inject({ url, headers, query: { q: ' S ' } });
  assert.deepEqual(short.json(), { pages: [], notebooks: [], databases: [] });
  assert.deepEqual(limits, {});
  const found = await app.inject({ url, headers, query: { q: ' Solar ' } });
  assert.deepEqual(found.json(), { ...matches, pages: [{ ...matches.pages[0], updated_at }], sources: [source] });
  assert.deepEqual(limits, { pages: 20, notebooks: 10, databases: 10, sources: 10 });
});

test('Copilot and MCP use the authorized space, return all kinds and respect their own limits', async t => {
  const { limits } = mockSearch(t);
  const args = { query: 'Solar', spaceId: crypto.randomUUID() };
  const tool = getTool('search_workspace')!;
  assert.equal(tool.write, false);
  const found = await tool.run(args, { spaceId, userId, provider: null });
  assert.deepEqual(found.result, matches);
  assert.deepEqual(limits, { pages: 10, notebooks: 5, databases: 5 });
  assert.deepEqual(found.a2ui?.[0].props.items, [
    { kind: 'page', id: 'p', title: 'Solar guide', icon: '' },
    { kind: 'notebook', id: 'n', title: 'Solar notes' },
    { kind: 'database', id: 'd', title: 'Solar inventory' },
  ]);
  const mcp = await callTool('search_workspace', { ...args, limit: 3 }, { spaceId, userId, role: 'viewer' });
  assert.deepEqual(mcp, { scope: 'mcp:read', result: matches });
  assert.deepEqual(limits, { pages: 3, notebooks: 5, databases: 5 });
});

test('Copilot can retry a failed search and show a database without any page hits', async t => {
  const { query } = mockSearch(t, { ...matches, pages: [], notebooks: [] });
  const search = () => getTool('search_workspace')!.run({ query: 'Solar' }, { spaceId, userId, provider: null });
  query.mock.mockImplementationOnce(async () => { throw new Error('Connection interrupted'); });
  await assert.rejects(search, /Connection interrupted/);
  assert.deepEqual((await search()).a2ui?.[0].props.items, [
    { kind: 'database', id: 'd', title: 'Solar inventory' },
  ]);
});
