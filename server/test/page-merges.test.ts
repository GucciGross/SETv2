import { allowEdit } from '../src/spaces/resource-rules.js';
import test from 'node:test';
import { collectionRoutes, accessible } from '../src/spaces/collections.js';
import { stamp, subscribe } from '../src/mcp/subscriptions.js';
import { capture, deliver } from '../src/team/mobile.js';
import { PGlite } from '@electric-sql/pglite';
import { savePageContent, saveMarkdown } from '../src/pages/routes.js';
import { mcpActor } from '../src/mcp/actor.js';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import { pool } from '../src/db.js';
import { signToken } from '../src/lib/tokens.js';
import { mergeRoutes, mergeTool } from '../src/pages/merges.js';
test('standalone consolidation, retries and agent revision history in PostgreSQL', async (t) => {
  const db = new PGlite();
  t.after(async () => {
    await db.close();
  });
  const sql = (name) => readFileSync('sql/' + name + '.sql', 'utf8');
  const table = (name, table) =>
    sql(name)
      .split('CREATE TABLE IF NOT EXISTS ' + table + ' (')[1]
      .split(');')[0];
  const tables = ['pages', 'links', 'databases', 'db_rows']
    .map((t) => 'CREATE TABLE ' + t + ' (' + table('001_init', t) + ');')
    .join('');
  await db.exec(
    'CREATE TABLE spaces(id uuid primary key);CREATE TABLE users(id uuid primary key,name text);CREATE TABLE memberships(space_id uuid,user_id uuid,role text); CREATE TABLE memory_link_pages(page_id uuid); CREATE TABLE learning_paths(space_id uuid,items jsonb);' +
      tables +
      'CREATE TABLE activities (' +
      table('007_security_activity', 'activities') +
      ');' +
      sql('024_share_links') +
      sql('123_page_merges') +
      sql('008_mcp') +
      sql('021_page_versions') +
      sql('122_workspace_agents') +
      sql('124_collections') +
      'CREATE TABLE comments(page_id uuid);CREATE TABLE files (' + table('001_init','files') + ');' +
      sql('111_attachment_storage') + sql('127_resource_rules') + sql('152_knowledge_revisions') + sql('153_merge_reviews'),
  );
  const q = (sql, args) => db.query(sql, args);
  t.mock.method(pool, 'query', q);
  t.mock.method(pool, 'connect', async () => ({ query: q, release() {} }));
  const [spaceId, userId, requestId] = Array.from({ length: 3 }, () => crypto.randomUUID());
  await db.query('insert into spaces values ($1)', [spaceId]);
  await db.query("insert into users values ($1,'Editor')", [userId]);
  await db.query("insert into memberships values($1,$2,'owner')", [spaceId, userId]);
  const sources = (
    await db.query(
      "insert into pages(space_id,title,markdown) select $1,'Note '||i,'text'||i from generate_series(1,10) i returning id,md5(markdown) as revision",
      [spaceId],
    )
  ).rows;
  const payload = {
    sources,
    title: 'Merged',
    markdown: 'New text',
    explanation: 'Combined notes',
    requestId,
  };
  const ctx = { spaceId, userId, role: 'editor' };
  const app = Fastify();
  await mergeRoutes(app);
  await collectionRoutes(app);
  t.after(() => app.close());
  const token = signToken({ id: userId, email: 'test@example.invalid', name: 'test' });
  const decide = async (id, state, code = 200) => {
    const res = await app.inject({
      method: 'POST',
      url: '/spaces/' + spaceId + '/merges/' + id,
      headers: { authorization: 'Bearer ' + token },
      payload: { state, ...(state === 'approved' && {digest:(await q("SELECT review->>'digest' AS digest FROM page_merges WHERE id=$1",[id])).rows[0].digest}) },
    });
    assert.equal(res.statusCode, code, res.body);
    return res.json();
  };
  const count = async () =>
    Number((await q('select count(*) from pages where deleted_at is null')).rows[0].count);
  await assert.rejects(() => mergeTool.run(payload, { ...ctx, role: 'viewer' }));
  const p = await mergeTool.run(payload, ctx);
  assert.deepEqual(await mergeTool.run(payload, ctx), p);
  assert.equal(await count(), 10);
  await decide(p.id, 'approved');
  await decide(p.id, 'approved');
  assert.equal(await count(), 1);
  await decide(p.id, 'undone');
  await decide(p.id, 'undone');
  assert.equal(await count(), 10);
  const p2 = await mergeTool.run({ ...payload, requestId: crypto.randomUUID() }, ctx);
  await q("update pages set title='Changed' where id=$1", [sources[0].id]);
  await decide(p2.id, 'approved', 409);
  assert.equal(await count(), 10);
  const p3 = await mergeTool.run({ ...payload, requestId: crypto.randomUUID() }, ctx);
  const result = await decide(p3.id, 'approved');
  await q("update pages set markdown='Changed' where id=$1", [result.pageId]);
  await decide(p3.id, 'undone', 409);
  assert.equal(await count(), 1);
  for (const [i, client] of ['Hermes', 'Codex', 'Hermes'].entries()) {
    await q('insert into mcp_tokens(user_id,space_id,client_id,token_hash) values($1,$2,$3,$4)', [
      userId,
      spaceId,
      client,
      String(i),
    ]);
  }
  await db.exec(sql('132_agent_operations').split('-- A new binding')[0]);
  await q("update workspace_agents set policy='observe',allowed_tools='{read_page}' where client_id='Hermes'");
  const legacy = (await q("select id from workspace_agents where client_id='Hermes'")).rows[0].id;
  const oldCollection = (await q("insert into knowledge_collections(space_id,name) values($1,'Existing') returning id",[spaceId])).rows[0].id;
  const oldRole = (await q("insert into collection_roles(collection_id,name,can_create,can_edit) values($1,'Read',false,false) returning id",[oldCollection])).rows[0].id;
  await q("insert into collection_grants values($1,$2,$3,'agent')",[oldCollection,oldRole,legacy]);
  await db.exec(sql('154_agent_installations'));
  const agents = (await q('select * from workspace_agents order by client_id')).rows;
  assert.equal(agents.length, 3);
  assert.ok(agents.some(a=>a.id===legacy));
  for (const a of agents.slice(1)) {
    assert.equal(a.policy,'observe');
    assert.deepEqual(a.allowed_tools,['read_page']);
    assert.equal((await accessible(spaceId,userId,a.id))[0].can_edit,false);
  }
  assert.equal((await q("select count(distinct agent_id)::int n from mcp_tokens")).rows[0].n,3);
  await q('delete from knowledge_collections where id=$1',[oldCollection]);
  await q("update workspace_agents set policy='granted',allowed_tools=null");
  const actor = { id: agents[1].id, name: 'Hermes', tool: 'append_to_page', spaceId, userId };
  const save = (expectedMarkdown: string, markdown: string) =>
    mcpActor.run(actor, () =>
      savePageContent(result.pageId, spaceId, { expectedMarkdown, markdown }, userId),
    );
  for (let i = 0; i < 55; i++) assert.equal(await save(i ? String(i - 1) : 'Changed', String(i)), true);
  assert.equal(await save('old', 'incorrect'), false);
  const history = (await q('select * from page_versions order by created_at desc')).rows;
  assert.equal(history.length, 55);
  assert.equal((await q("SELECT count(*)::int n FROM knowledge_revisions JOIN page_versions USING(id) WHERE kind='page'")).rows[0].n, 55);
  const base = '/spaces/' + spaceId + '/collections';
  async function call(suffix: string, body?: object, code = 200) {
    const response = await app.inject({
      url: base + suffix,
      method: body ? 'POST' : 'GET',
      headers: { authorization: 'Bearer ' + token },
      payload: body,
    });
    assert.equal(response.statusCode, code, response.body);
    return response.json();
  }
  const col = (await call('', { name: 'Notes' })).id;
  const role = (await call('/' + col + '/roles', { name: 'Writer', create: true, edit: false })).id;
  const before = await stamp(spaceId, userId, actor.id);
  assert.equal((await accessible(spaceId, userId, actor.id)).length, 0);
  await call('/' + col + '/grants', { kind: 'agent', principal: actor.id, roleId: role });
  assert.equal((await accessible(spaceId, userId, actor.id))[0].can_edit, false);
  assert.equal((await accessible(spaceId, userId, agents[0].id)).length, 0);
  const input = { id: crypto.randomUUID(), title: 'Restricted', markdown: 'Private', revision: 0 };
  const path = '/' + col + '/notes';
  assert.equal((await call(path, input)).revision, 1);
  assert.equal((await call(path, input)).revision, 1);
  assert.notEqual(await stamp(spaceId, userId, actor.id), before);
  await call(path, { ...input, title: 'Conflict' }, 409);
  await call(path, { ...input, revision: 1, markdown: 'New' });
  assert.equal((await call(path + '/' + input.id + '?revision=1')).note.markdown, 'Private');
  await q("UPDATE memberships SET role='editor'");
  assert.equal((await accessible(spaceId, userId, actor.id)).length, 0);
  await call(path, undefined, 404);
  await call('/' + col + '/roles', { name: 'Escalate', create: true, edit: true }, 403);
  await q("UPDATE memberships SET role='owner'");
  await call('/' + col + '/grants', { kind: 'agent', principal: actor.id, roleId: null });
  assert.equal(await stamp(spaceId, userId, actor.id), before);
  const rules = '/' + col + '/resources';
  const binding = { kind: 'pages', id: result.pageId, protect: true };
  await call(rules, binding);
  await call(rules, binding);
  await call(rules, { ...binding, id: crypto.randomUUID() }, 409);
  assert.equal((await call(rules + '?kind=pages')).resources[0].collection_id, col);
  assert.equal(await allowEdit(spaceId, userId, 'pages', result.pageId), true);
  assert.equal(await allowEdit(spaceId, userId, 'pages', result.pageId, true), false);
  await assert.rejects(save('54', 'Denied'), /permission/);
  const writer = (await call('/' + col + '/roles', { name: 'Editor', create: false, edit: true })).id;
  await call('/' + col + '/grants', { kind: 'agent', principal: actor.id, roleId: writer });
  assert.equal(await save('54', 'Granted'), true);
  await q("UPDATE memberships SET role='editor'");
  await call(rules, { ...binding, protect: false }, 403);
  await assert.rejects(save('Granted', 'No sponsor'), /permission/);
  await q("UPDATE memberships SET role='owner'");
  await call(rules, { ...binding, protect: false });
  const tokenId = (await q('SELECT id FROM mcp_tokens LIMIT 1')).rows[0].id;
  await subscribe(tokenId, true);
  await subscribe(tokenId, true);
  await subscribe(tokenId, false);
  assert.equal((await q('SELECT * FROM mcp_subscriptions')).rows.length, 0);
  await db.exec(
    'CREATE TABLE notifications (' + table('005_team', 'notifications') + ');' + sql('125_mobile'),
  );
  const key = crypto.randomUUID();
  const first = await capture(spaceId, userId, key, 'Capture', 'Body');
  assert.equal((await capture(spaceId, userId, key, 'Capture', 'Body'))?.page_id, first?.page_id);
  assert.equal(await capture(spaceId, userId, key, 'Capture', 'Changed'), null);
  const pageId = first!.page_id;
  const revision = (await q('SELECT md5(markdown) AS rev FROM pages WHERE id=$1', [pageId])).rows[0].rev;
  assert.ok(await saveMarkdown(pageId, spaceId, userId, 'Updated', revision, true));
  assert.ok(await saveMarkdown(pageId, spaceId, userId, 'Updated', revision, true));
  assert.equal(await saveMarkdown(pageId, spaceId, userId, 'Stale', revision, true), false);
  const rich = await q(
    `UPDATE pages SET content='{"type":"doc","custom":true}' WHERE id=$1 RETURNING md5(markdown) AS rev`,
    [pageId],
  );
  assert.equal(await saveMarkdown(pageId, spaceId, userId, 'Lost block', rich.rows[0].rev, true), false);
  await q("INSERT INTO mobile_devices(token,user_id) VALUES('synthetic',$1)", [userId]);
  await q(
    'INSERT INTO notifications(user_id,space_id,type,payload) VALUES($1,$2,\'assigned\',\'{"title":"private"}\')',
    [userId, spaceId],
  );
  await deliver(async (_, init) => {
    assert.doesNotMatch(String(init?.body), /private/);
    return Response.json({ data: [{ status: 'ok' }] });
  });
  assert.equal((await q('SELECT * FROM mobile_delivery')).rows.length, 0);
  await assert.rejects(() => q("UPDATE page_versions SET title='tampered'"));
  await assert.rejects(() => q('DELETE FROM page_versions'));
  assert.equal(history[0].agent_name, 'Hermes');
  assert.equal(history[0].result_markdown, '54');
  assert.equal(history[0].markdown, '53');
  assert.equal((await q("select * from activities where type='agent_edit'")).rows.length, 56);
});
