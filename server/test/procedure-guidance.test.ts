import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import Fastify from 'fastify';
import type { PoolClient } from 'pg';
import { PGlite } from '@electric-sql/pglite';
import { pool } from '../src/db.js';
import { signToken } from '../src/lib/tokens.js';
import { intelligenceRoutes } from '../src/intelligence/routes.js';
import { contentRoutes } from '../src/api/routes.js';
import { pageRoutes } from '../src/pages/routes.js';
import { getTool } from '../src/agents/tools.js';
import { callTool } from '../src/mcp/workspace-tools.js';
import { trainingTools } from '../src/operations/training.js';
import { acknowledge, readEdition } from '../src/learning/editions.js';
import { assignedEditions, editionRoster } from '../src/learning/assignments.js';
import { repair } from '../src/learning/repairs.js';

test('approved guidance survives live edits, filters retired copies and respects review decisions', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  const sql = (name: string) => readFileSync(new URL('../sql/' + name + '.sql', import.meta.url), 'utf8');
  // Minimal unrelated tables for the real search, review and release migrations.
  await db.exec(`
    CREATE TABLE spaces(id uuid PRIMARY KEY);
    CREATE TABLE users(id uuid PRIMARY KEY);
    CREATE TABLE memberships(space_id uuid,user_id uuid,role text,access_rules jsonb,custom_roles uuid[],overrides jsonb);
    CREATE TABLE workspace_access(space_id uuid,roles jsonb,defaults jsonb);
    CREATE TABLE workspace_agents(space_id uuid,id uuid,user_id uuid,policy text);
    CREATE TABLE settings(space_id uuid,data jsonb);
    CREATE TABLE pages(id uuid PRIMARY KEY,space_id uuid,title text,markdown text,updated_at timestamptz DEFAULT now(),
      parent_id uuid,icon text,is_daily boolean,is_template boolean DEFAULT false,deleted_at timestamptz,
      history_id uuid DEFAULT gen_random_uuid(),tags text[] NOT NULL DEFAULT '{}');
    CREATE TABLE links(space_id uuid,source_id uuid,target_id uuid);
    CREATE TABLE page_versions(id uuid);
    CREATE TABLE mcp_tokens(id uuid PRIMARY KEY);
    CREATE TABLE learning_paths(id uuid PRIMARY KEY,space_id uuid,title text,items jsonb,description text,created_at timestamptz,assignees jsonb);
    CREATE TABLE path_progress(path_id uuid,user_id uuid,item_index integer,done boolean);
    CREATE TABLE notebooks(id uuid,space_id uuid,title text,description text,created_at timestamptz);
    CREATE TABLE sources(id uuid,notebook_id uuid,name text,created_at timestamptz,status text);
    CREATE TABLE chunks(id uuid,notebook_id uuid,source_id uuid,heading text,content text,page_label text,idx integer);
    CREATE TABLE databases(id uuid,space_id uuid,name text,created_at timestamptz);
    CREATE TABLE db_rows(id uuid,database_id uuid,cells jsonb,updated_at timestamptz);
    CREATE TABLE files(id uuid,space_id uuid,name text,mime text,created_at timestamptz,pending_until timestamptz,sha256 text);
    CREATE TABLE media_index(space_id uuid,file_id uuid,indexed_at timestamptz,segments jsonb,sha256 text);
    CREATE TABLE memory_link_pages(page_id uuid,title text,markdown text,updated_at timestamptz,link_id uuid);
    CREATE TABLE memory_links(id uuid,agents boolean);
    CREATE FUNCTION memory_access(uuid,uuid) RETURNS TABLE(link_id uuid) LANGUAGE sql AS $$SELECT NULL::uuid WHERE false$$;
  `);
  for (const migration of ['110_path_editions', '124_collections', '129_intelligence', '130_model_choices',
    '137_procedure_releases', '138_procedure_guidance']) await db.exec(sql(migration));
  t.mock.method(pool, 'query', (query: string, args: any[]) => db.query(query, args));
  const app = Fastify();
  t.after(() => app.close());
  intelligenceRoutes(app);
  await app.register(pageRoutes);
  await app.register(contentRoutes, { prefix: '/v1' });
  const [spaceId, other, userId, path, edition, release, current, retired, note] =
    Array.from({ length: 9 }, () => randomUUID());
  const ctx = { spaceId, userId, role: 'editor', provider: null };
  const headers = { authorization: 'Bearer ' + signToken({ id: userId, name: 'Reviewer', email: 'reviewer@example.invalid' }) };
  const tool = async (name: string, args: object) => (await callTool(name, args, ctx)).result;
  const approved = 'Route outbound parcels to the new counter.';
  await db.query('INSERT INTO spaces VALUES ($1),($2)', [spaceId, other]);
  await db.query('INSERT INTO users VALUES ($1)', [userId]);
  await db.query("INSERT INTO memberships VALUES ($1,$2,'editor','{}','{}','{}')", [spaceId, userId]);
  await db.query(`INSERT INTO settings VALUES ($1,'{"surfaces":{"paths":true}}')`, [spaceId]);
  await db.query(`INSERT INTO pages(id,space_id,title,markdown) VALUES
      ($1,$2,'Shipping',$3), ($4,$2,'Old shipping','Route parcels to the old counter.'),
      ($5,$2,'Manual','Send orders to the yard.'),(gen_random_uuid(),$6,'Shipping','Other workspace parcels')`,
    [current, spaceId, approved, retired, note, other]);
  await db.query("INSERT INTO learning_paths VALUES ($1,$2,'Orientation','[]')", [path, spaceId]);
  await db.query(`INSERT INTO path_editions(id,path_id,number,digest,snapshot,published_by)
    VALUES ($1,$2,1,repeat('a',64),'{"lessons":[{}]}',$3)`, [edition, path, userId]);
  await db.query(`INSERT INTO procedure_releases
    (id,space_id,page_id,path_id,edition_id,title,markdown,digest,request_id,fingerprint,approved_by,assignees)
    VALUES ($1,$2,$3,$4,$5,'Shipping',$6,'digest',gen_random_uuid(),'fingerprint',$7,'{}')`,
    [release, spaceId, current, path, edition, approved, userId]);
  await db.query("INSERT INTO procedure_materials VALUES ($1,'page',$2,'revision','stale',false)", [release, retired]);
  const original = (await tool('search_intelligence', { query: 'Shipping' })).hits.find(h => h.id === current);
  await db.query('INSERT INTO procedure_heads VALUES ($1,$2,$3,$4)', [spaceId, current, path, release]);
  await db.query("UPDATE pages SET markdown='Unapproved parcels',title='Rerouting' WHERE id=$1", [current]);
  const hit = await tool('ask_intelligence', { query: 'parcels' });
  assert.equal(hit.answer, approved + ' [1]');
  assert.equal(hit.sources.length, 1);
  assert.equal(hit.sources[0].releaseId, release);
  assert.equal(hit.sources[0].revision, original.revision);
  assert.equal(hit.sources[0].url, '/app/space/' + spaceId + '/paths?path=' + path + '&edition=' + edition);
  const currentProcedure = () => app.inject({ url: '/v1/spaces/' + spaceId + '/courses/' + path + '/procedure', headers });
  const response = await currentProcedure();
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json(), { procedure: { releaseId: release, editionId: edition, pageId: current,
    title: 'Shipping', markdown: approved, url: hit.sources[0].url } });
  await db.exec('BEGIN');
  await db.query("INSERT INTO procedure_materials VALUES ($1,'page',$2,'revision','withheld',false)", [release, current]);
  assert.equal((await currentProcedure()).statusCode, 404);
  await db.exec('ROLLBACK');
  assert.equal((await tool('read_page', { ref: 'Shipping' })).markdown, approved);
  assert.deepEqual((await tool('read_page', { ref: 'Shipping' })).tags, []);
  const fromChat = (await getTool('read_page')!.run({ ref: current }, ctx)).result;
  assert.equal(fromChat.markdown, approved);
  assert.equal(fromChat.spaceId, ctx.spaceId);
  assert.equal(fromChat.id, current);
  assert.equal((await tool('read_page', { ref: retired })).superseded, true);
  await assert.rejects(tool('read_page', { ref: 'Old shipping' }), /not found/);
  const draft = (await app.inject({ url: '/v1/spaces/' + spaceId + '/documents/' + current, headers })).json();
  assert.equal(draft.workingCopy, true);
  assert.equal(draft.markdown, 'Unapproved parcels');
  const live = async (id: string) => (await app.inject({ url: '/pages/' + id, headers })).json().page;
  const working = await live(current);
  assert.equal(working.workingCopy, true);
  assert.equal(working.editionUrl, hit.sources[0].url);
  assert.equal(working.markdown, draft.markdown);
  assert.equal((await live(retired)).superseded, true);
  const ordinary = await live(note);
  for (const key of ['workingCopy', 'superseded', 'editionUrl']) assert.ok(!(key in ordinary));
  await db.exec(`UPDATE settings SET data='{}'`);
  assert.equal((await live(current)).editionUrl, undefined);
  await db.exec(`UPDATE settings SET data='{"surfaces":{"paths":true}}'`);
  const memory = await tool('recall_memory', { query: 'parcels' });
  assert.deepEqual(memory.matches.map(m => m.excerpt), [approved]);
  assert.equal((await tool('recall_memory', { pageId: retired })).matches[0].superseded, true);
  assert.equal((await tool('search_workspace', { query: 'Unapproved' })).pages.length, 0);
  const query = { query: 'orders' };
  const [manual] = (await tool('search_intelligence', query)).hits;
  const review = () => app.inject({ url: '/spaces/' + spaceId + '/intelligence/review', method: 'POST',
    headers, payload: { kind: 'page', id: note, revision: manual.revision, decision: 'superseded' } });
  assert.equal((await review()).statusCode, 403);
  await db.exec(`UPDATE memberships SET overrides='{"verifySources":true}'`);
  assert.equal((await review()).statusCode, 200);
  assert.equal((await review()).statusCode, 200);
  assert.equal((await tool('read_page', { ref: note })).superseded, true);
  assert.equal((await tool('ask_intelligence', query)).mode, 'insufficient');
  await db.query("UPDATE pages SET markdown='Send orders to the depot.' WHERE id=$1", [note]);
  assert.equal((await review()).statusCode, 409);
  const revised = await tool('search_intelligence', query);
  assert.equal(revised.hits.length, 1);
  assert.equal(revised.hits[0].superseded, false);
  // An existing disagreement can predate preview checks. Answering should
  // recognize the same destination conflict even across different verbs.
  await db.exec('BEGIN');
  const peerPath = randomUUID(), peerEdition = randomUUID(), peerRelease = randomUUID();
  await db.query("INSERT INTO learning_paths VALUES ($1,$2,'Sorting','[]')", [peerPath, spaceId]);
  await db.query(`INSERT INTO path_editions(id,path_id,number,digest,snapshot,published_by)
    VALUES ($1,$2,1,repeat('d',64),'{"lessons":[{}]}',$3)`, [peerEdition, peerPath, userId]);
  await db.query(`INSERT INTO procedure_releases
    (id,space_id,page_id,path_id,edition_id,title,markdown,digest,request_id,fingerprint,approved_by,assignees)
    VALUES ($1,$2,$3,$4,$5,'Sorting','Move outbound parcels to the old counter.','digest',gen_random_uuid(),'fingerprint',$6,'{}')`,
    [peerRelease, spaceId, note, peerPath, peerEdition, userId]);
  await db.query('INSERT INTO procedure_heads VALUES ($1,$2,$3,$4)', [spaceId, note, peerPath, peerRelease]);
  assert.equal((await tool('ask_intelligence', { query: 'outbound parcels' })).mode, 'conflicting');
  await db.exec('ROLLBACK');
  await db.query('UPDATE pages SET deleted_at=now() WHERE id=$1', [current]);
  assert.equal((await currentProcedure()).statusCode, 404);
  assert.equal((await tool('ask_intelligence', { query: 'parcels' })).mode, 'insufficient');

  await t.test('procedure enrollment blocks legacy work while preserving the historical report', async () => {
    await db.exec(`
      ALTER TABLE users ADD COLUMN name text;
      ALTER TABLE workspace_agents ADD PRIMARY KEY (id);
      CREATE TABLE decks(id uuid PRIMARY KEY,space_id uuid,kind text);
      CREATE TABLE resource_rules(kind text,resource_id uuid,collection_id uuid);
      CREATE TABLE training_groups(user_id uuid,space_id uuid,department text);
      CREATE TABLE quiz_attempts(space_id uuid,deck_id uuid,user_id uuid,status text,
        final_score numeric,total_points numeric,started_at timestamptz);
      CREATE TABLE agent_events(space_id uuid,user_id uuid,agent uuid,action text,work_id uuid,note text);
      CREATE TABLE notifications(space_id uuid,user_id uuid,type text,payload jsonb);
      CREATE TABLE agent_alerts(space_id uuid,sponsor uuid,agent uuid,category text,summary text,reference uuid);
      CREATE TABLE h5p_activities(id uuid,space_id uuid,published_revision integer);
      UPDATE memberships SET role='owner';
    `);
    ctx.role = 'owner';
    await db.exec(sql('114_edition_assignments'));
    await db.exec(sql('139_procedure_decisions'));
    await db.exec(sql('141_procedure_repairs'));
    await db.exec(sql('142_restored_path_lessons'));
    await db.exec(sql('146_procedure_study_decks'));
    const migration = sql('132_agent_operations');
    await db.exec(migration.slice(migration.indexOf('CREATE TABLE training_rules'), migration.indexOf('CREATE TABLE agent_watches')));
    t.mock.method(pool, 'connect', async () => ({
      query: async (s: string, params?: unknown[]) => {
        const result = await db.query(s, params?.map(v => v ?? null));
        return { ...result, rowCount: result.affectedRows || result.rows.length };
      },
      release() {},
    }));
    const invoke = async (name: string, args = {}): Promise<any> =>
      trainingTools.find(a => a.name === name)!.run(args, { ...ctx, role: 'owner', personal: true });
    const legacyPath = randomUUID(), legacyEdition = randomUUID(), quiz = randomUUID();
    await db.query("INSERT INTO learning_paths VALUES ($1,$2,'Backup',$3)",
      [legacyPath, spaceId, JSON.stringify([{ pageId: note }])]);
    await db.query(`INSERT INTO path_editions(id,path_id,number,digest,snapshot,published_by)
      VALUES ($1,$2,1,repeat('b',64),'{"lessons":[{},{}]}',$3)`, [legacyEdition, legacyPath, userId]);
    const args = { requestId: randomUUID(), editionId: legacyEdition, audience: 'owner', dueDays: 7 };
    await assert.rejects(invoke('create_training_rule', { ...args, editionId: edition }), /procedure release/);
    const { ruleId, assigned } = await invoke('create_training_rule', args);
    assert.equal(assigned, 1);
    assert.equal((await invoke('create_training_rule', args)).assigned, 0);
    assert.equal((await invoke('get_my_training')).assignments.length, 1);
    const receipt = await acknowledge(ctx, legacyPath, legacyEdition, 0);
    await db.query("INSERT INTO decks VALUES ($1,$2,'quiz')", [quiz, spaceId]);
    await db.query("INSERT INTO procedure_materials VALUES ($1,'quiz',$2,'revision','retired',false)", [release, quiz]);
    await assert.rejects(invoke('create_training_rule', { ...args, requestId: randomUUID(), quizId: quiz }), /procedure release/);
    await assert.rejects(tool('get_deck', { deckId: quiz }), /Deck not found/);
    await db.query("INSERT INTO procedure_materials VALUES ($1,'path',$2,'revision','retired',false)", [release, legacyPath]);
    assert.equal((await invoke('get_my_training')).assignments.length, 0);
    assert.equal((await invoke('get_training_report', { ruleId, history: true })).total, 1);
    for (const action of ['run_training_rule', 'send_training_reminders'])
      await assert.rejects(invoke(action, { ruleId }), /procedure release/);
    await invoke('set_training_rule_enabled', { ruleId, enabled: false });
    await assert.rejects(invoke('set_training_rule_enabled', { ruleId, enabled: true }), /procedure release/);
    assert.equal((await db.query('SELECT * FROM notifications')).rows.length, 1);

    // Restore the corrected path, keeping all pre-repair editions historical.
    const target = { spaceId, releaseId: release, kind: 'path' as const, id: legacyPath };
    const review = await repair(db as unknown as PoolClient, target, userId, false, undefined);
    assert.ok('digest' in review && review.action === 'restore');
    const restore = () => repair(db as unknown as PoolClient, target, userId, true,
      { digest: review.digest, action: 'restore' });
    assert.deepEqual(await restore(), await restore());
    const history = (await readEdition(ctx, legacyPath, legacyEdition)).edition;
    assert.equal(history.procedureState, 'superseded');
    assert.equal(history.receipts.length, 1);
    assert.deepEqual(await acknowledge(ctx, legacyPath, legacyEdition, 0), receipt);
    await assert.rejects(acknowledge(ctx, legacyPath, legacyEdition, 1), { status: 404 });
    assert.equal((await editionRoster(ctx, legacyPath, legacyEdition)).assignments.length, 1);
    await assert.rejects(editionRoster(ctx, legacyPath, legacyEdition, [userId]), { status: 409 });
    await assert.rejects(invoke('set_training_rule_enabled', { ruleId, enabled: true }), /procedure release/);
    await assert.rejects(invoke('create_training_rule', { ...args, requestId: randomUUID() }), /procedure release/);
    assert.equal((await invoke('get_my_training')).assignments.length, 0);
    assert.deepEqual(await assignedEditions(spaceId, userId), []);
    const revised = randomUUID();
    await db.query(`INSERT INTO path_editions(id,path_id,number,digest,snapshot,published_by)
      VALUES ($1,$2,2,repeat('c',64),'{"lessons":[{}]}',$3)`, [revised, legacyPath, userId]);
    await editionRoster(ctx, legacyPath, revised, [userId]);
    assert.deepEqual((await assignedEditions(spaceId, userId)).map(a => a.editionId), [revised]);
    await acknowledge(ctx, legacyPath, revised, 0);
    await invoke('create_training_rule', { ...args, requestId: randomUUID(), editionId: revised });
    assert.deepEqual((await invoke('get_my_training')).assignments.map(a => a.edition), [revised]);
    await db.query("UPDATE learning_paths SET title='Unreviewed change' WHERE id=$1", [legacyPath]);
    assert.deepEqual(await assignedEditions(spaceId, userId), []);
    assert.equal((await invoke('get_my_training')).assignments.length, 0);
  });
});
