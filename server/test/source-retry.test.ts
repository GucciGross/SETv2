import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import Fastify from 'fastify';
import { pool } from '../src/db.js';
import { signToken } from '../src/lib/tokens.js';
import { ragRoutes } from '../src/rag/routes.js';
import { callTool, TOOLS } from '../src/mcp/tools.js';

test('a retry claims one failed upload, preserves corrected passages and fills gaps', async t => {
  const db = new PGlite();
  const server = Fastify();
  t.after(async () => { await server.close(); await db.close(); });
  await db.exec(`
    CREATE TABLE users (id uuid, email text, name text);
    CREATE TABLE memberships (space_id uuid, user_id uuid, role text);
    CREATE TABLE notebooks (id uuid, space_id uuid);
    CREATE TABLE providers (space_id uuid, id uuid, chat_model text, is_default boolean, created_at timestamp);
    CREATE TABLE intelligence_settings (space_id uuid);
    CREATE TABLE sources (id uuid, notebook_id uuid, text_content text, status text, error text);
    CREATE TABLE chunks (id uuid DEFAULT gen_random_uuid(), source_id uuid, notebook_id uuid, idx int, heading text,
      content text, page_label text, embedding jsonb, meta jsonb, UNIQUE (source_id, idx));
  `);
  const userId = randomUUID(), spaceId = randomUUID(), source = randomUUID(), book = randomUUID(), passage = randomUUID();
  await db.query("INSERT INTO users VALUES ($1, 'editor@example.test', 'Em')", [userId]);
  await db.query("INSERT INTO memberships VALUES ($1,$2,'editor')", [spaceId, userId]);
  await db.query('INSERT INTO notebooks VALUES ($1,$2)', [book, spaceId]);
  await db.query("INSERT INTO sources VALUES ($1,$2,$3,'error','Interrupted')", [source, book, 'First\n\n# Second\nText']);
  await db.query("INSERT INTO chunks (id,source_id,notebook_id,idx,content) VALUES ($1,$2,$3,0,'Correction')", [passage, source, book]);
  const complete = Promise.withResolvers<string>();
  t.mock.method(pool, 'query', async (sql: string, args: unknown[]) => {
    const result = await db.query(sql, args);
    if (sql.includes("status = 'ready'")) complete.resolve('ready');
    if (sql.includes("status = 'error'")) complete.resolve('error');
    return result;
  });
  await server.register(ragRoutes, { prefix: '/api' });
  const client = { spaceId, userId, role: 'editor', server };
  assert.equal(TOOLS.find(tool => tool.name === 'retry_source_index')?.annotations?.openWorldHint, true);
  const retry = () => callTool('retry_source_index', { id: source }, client);
  const attempts = await Promise.allSettled([retry(), retry()]);
  assert.equal(attempts.filter(x => x.status === 'rejected').length, 1);
  const accepted = attempts.find(x => x.status === 'fulfilled');
  assert.deepEqual(accepted?.value, { scope: 'mcp:write', result: { id: source, status: 'pending' } });
  assert.equal(await complete.promise, 'ready');
  const headers = { authorization: 'Bearer ' + signToken({ id: userId, name: 'Em', email: 'editor@example.test' }) };
  const url = '/api/sources/' + source + '/retry';
  assert.equal((await server.inject({ url, headers, method: 'POST' })).statusCode, 409);
  const { rows } = await db.query<{ id: string; content: string }>('SELECT id,content FROM chunks ORDER BY idx');
  assert.equal(rows[0].id, passage);
  assert.deepEqual(rows.map(c => c.content), ['Correction', '# Second\nText']);
});
