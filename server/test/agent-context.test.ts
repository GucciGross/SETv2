import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { pool } from '../src/db.js';
import { runAgentLoop } from '../src/agents/engine.js';
import { getTool } from '../src/agents/tools.js';

test('agent tools reject a foreign notebook before reading chunks or generating a deck', async t => {
  const ctx = { spaceId: crypto.randomUUID(), userId: crypto.randomUUID(), provider: null };
  const own = crypto.randomUUID(), foreign = crypto.randomUUID();
  t.mock.method(pool, 'query', (async (sql: string, params: string[]) => {
    if (sql.includes('FROM notebooks')) {
      if (sql.includes('ORDER BY created_at')) {
        assert.deepEqual(params, [ctx.spaceId]);
        return { rows: [{ id: own }] };
      }
      assert.match(sql, /WHERE id = \$1 AND space_id = \$2/);
      assert.equal(params[1], ctx.spaceId);
      return { rows: params[0] === own ? [{ id: own }] : [] };
    }
    assert.match(sql, /FROM chunks/);
    assert.deepEqual(params, [own]);
    return { rows: [] };
  }) as any);
  const search = getTool('search_knowledge')!;
  const generate = getTool('generate_study_material')!;
  for (const notebookId of [foreign, '', [own]]) {
    for (const tool of [search, generate]) {
      const result = await tool.run({ notebookId, query: 'orientation', kind: 'quiz', pageRef: 'Introduction' }, ctx);
      assert.deepEqual(result, { ok: false, result: { error: 'Notebook not found' } });
    }
  }
  for (const notebookId of [own, undefined]) {
    assert.deepEqual(await search.run({ notebookId, query: 'orientation' }, ctx), { ok: true, result: { hits: [] } });
  }
});

for (const clientThreadId of ['client-thread', crypto.randomUUID()]) {
  test(`Copilot DB history keeps prior context for ${clientThreadId.length === 36 ? 'UUID' : 'named'} threads and scopes resource reads`, async () => {
    const spaceId = crypto.randomUUID(), userId = crypto.randomUUID(), runId = crypto.randomUUID();
    const pageId = crypto.randomUUID(), notebookId = crypto.randomUUID();
    let priorLoaded = false, resourceReads = 0, providerCalls = 0;
    const prior = [{ role: 'user', content: 'Earlier training objective' }, { role: 'assistant', content: 'Keep the original assessment.' }];
    const query = mock.method(pool, 'query', (async (sql: string, params: any[] = []) => {
      if (sql.includes('SELECT thread FROM agent_runs')) {
        assert.match(sql, /client_thread_id = \$1/);
        assert.match(sql, /space_id = \$2 AND user_id = \$3 AND id <> \$4/);
        assert.deepEqual(params, [clientThreadId, spaceId, userId, runId]);
        priorLoaded = true;
        return { rows: [{ thread: prior }] };
      }
      if (sql.includes('FROM pages') || sql.includes('FROM notebooks')) {
        assert.match(sql, /space_id = \$2/);
        assert.equal(params[1], spaceId);
        resourceReads++;
        return { rows: [] }; // foreign/missing ids reveal no context
      }
      return { rows: sql.includes('INSERT INTO agent_runs') ? [{ id: runId }]
        : sql.includes('FROM providers') ? [{ base_url: 'http://fixture.invalid', chat_model: 'fixture' }]
          : sql.includes('FROM settings') ? [{ data: { agentApprovals: true } }] : [] };
    }) as any);
    const network = mock.method(globalThis, 'fetch', (async (_url: unknown, options: any) => {
      providerCalls++;
      const messages = JSON.parse(options.body).messages;
      assert.ok(messages.some((m: any) => m.content === 'Earlier training objective'));
      assert.ok(messages.some((m: any) => m.content === 'Keep the original assessment.'));
      assert.ok(messages.some((m: any) => m.content === 'Continue the lesson'));
      return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: 'Continuing with the original assessment.' } }] })}\n\ndata: [DONE]\n\n`);
    }) as typeof fetch);
    try {
      await runAgentLoop({ spaceId, userId, threadId: clientThreadId, source: 'copilot', message: 'Continue the lesson', context: { pageId, notebookId }, emit: () => {} });
      assert.ok(priorLoaded);
      assert.equal(resourceReads, 2);
      assert.equal(providerCalls, 1);
    } finally { query.mock.restore(); network.mock.restore(); }
  });
}
