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

function mockSearch(t: TestContext, rows = matches) {
  const limits: Record<string, number> = {};
  const query = t.mock.method(pool, 'query', (async (sql: string, params: unknown[]) => {
    if (sql.includes('FROM memberships')) {
      return { rows: params[0] === userId && params[1] === spaceId ? [{ role: 'viewer' }] : [] };
    }
    const table = /FROM (pages|notebooks|databases)\b/.exec(sql)?.[1] as keyof typeof matches;
    assert.ok(table, sql);
    assert.match(sql, /space_id = \$1/);
    assert.match(sql, /ILIKE \$2/);
    assert.match(sql, /LIMIT \$3/);
    assert.deepEqual(params.slice(0, 2), [spaceId, '%Solar%']);
    limits[table] = Number(params[2]);
    if (table === 'pages') {
      assert.match(sql, /deleted_at IS NULL/);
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
  assert.deepEqual(found.json(), { ...matches, pages: [{ ...matches.pages[0], updated_at }] });
  assert.deepEqual(limits, { pages: 20, notebooks: 10, databases: 10 });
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
