import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { setWriter } from '../src/pages/writer.js';

const migration = (name: string) => readFileSync('sql/' + name + '.sql', 'utf8');

test('ledger retains unknown legacy evidence, isolates private sync, and rolls back failed or deleted parents', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  const [space,user,item,link,note,key] = Array.from({length:6}, () => randomUUID());
  const q = async (sql: string, args: any[] = []) => (await db.query<any>(sql,args)).rows;
  const history = (id: string) => q('SELECT * FROM knowledge_revisions WHERE resource_id=$1 ORDER BY seq',[id]);
  await db.exec(`CREATE TABLE spaces(id uuid PRIMARY KEY);
    CREATE TABLE users(id uuid PRIMARY KEY);
    CREATE TABLE mcp_tokens(id uuid PRIMARY KEY);
    CREATE TABLE pages(id uuid PRIMARY KEY,space_id uuid REFERENCES spaces ON DELETE CASCADE,
      title text,markdown text,content jsonb,updated_at timestamptz);
    CREATE TABLE files(id uuid PRIMARY KEY,space_id uuid,name text,mime text,size_bytes int,
      sha256 text,pending_until timestamptz,created_at timestamptz);
    CREATE TABLE memory_links(id uuid PRIMARY KEY,space_id uuid,user_id uuid);
    CREATE TABLE memory_link_pages(page_id uuid PRIMARY KEY, link_id uuid REFERENCES memory_links ON DELETE CASCADE,
      source_key text,markdown text,revision text,title text,updated_at timestamptz);`
    + migration('021_page_versions') + migration('124_collections') +
    'ALTER TABLE page_versions ADD COLUMN agent_id uuid, ADD COLUMN agent_name text, ADD COLUMN agent_tool text, ADD COLUMN result_markdown text;');
  await q('INSERT INTO spaces VALUES($1)',[space]);
  await q('INSERT INTO users VALUES($1)',[user]);
  await q("INSERT INTO pages VALUES($1,$2,'Desk','Today')",[item,space]);
  await q("INSERT INTO page_versions(page_id,space_id,title,markdown) VALUES($1,$2,'Desk','Previously')",[item,space]);
  await db.exec(migration('152_knowledge_revisions'));
  await db.exec(`CREATE TABLE workspace_agents(id uuid PRIMARY KEY);
    ALTER TABLE pages ADD COLUMN deleted_at timestamptz, ADD COLUMN is_template boolean DEFAULT false;
    ALTER TABLE memory_links ADD COLUMN checked_at timestamptz, ADD COLUMN failed boolean DEFAULT false,
      ADD COLUMN issues jsonb DEFAULT '[]';` + migration('155_connector_replay'));
  const [legacy] = await history(item);
  assert.equal(legacy.source,'unknown');
  assert.equal(legacy.actor_id,null);
  assert.equal(legacy.result_snapshot,null);
  assert.deepEqual(legacy.base_snapshot,{title:'Desk',markdown:'Previously'});
  await db.exec('BEGIN');
  await q("UPDATE pages SET title='Failed write' WHERE id=$1",[item]);
  await assert.rejects(q('INSERT INTO users VALUES($1)',[user]));
  await db.exec('ROLLBACK');
  assert.deepEqual(await history(item),[legacy]);
  assert.deepEqual(await q('SELECT kind,operation,tick::int FROM connector_events'),[{kind:'page',operation:'create',tick:1}]);
  await q('UPDATE pages SET updated_at=now() WHERE id=$1',[item]);
  await q('INSERT INTO pages(id,space_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[item,space]);
  assert.deepEqual(await history(item),[legacy]);
  await q('INSERT INTO memory_links VALUES($1,$2,$3)',[link,space,user]);
  await db.exec('BEGIN');
  await setWriter({query: q} as any, {key,source:'sync',user,tool:'browser'});
  await q("INSERT INTO memory_link_pages VALUES($1,$2,'entry','private','v1','Inbox')",[note,link]);
  await db.exec('COMMIT');
  const [sync] = await history(note);
  assert.deepEqual([sync.kind,sync.source,sync.sponsor_id,sync.actor_id,sync.retry_key],['memory','sync',user,user,key]);
  assert.equal(sync.result_snapshot.markdown,'private');
  assert.equal((await q("SELECT count(*)::int n FROM pages WHERE markdown='private'"))[0].n,0);
  await q('DELETE FROM memory_links WHERE id=$1',[link]);
  assert.deepEqual((await history(note))[0],sync);
  await q('DELETE FROM pages WHERE id=$1',[item]);
  const entries = await history(item);
  assert.equal(entries.length,2);
  assert.equal(entries[1].base_snapshot.markdown,'Today');
  assert.equal(entries[1].result_snapshot,null);
  assert.equal(entries[1].sponsor_id,null);
  assert.equal((await q('SELECT * FROM page_versions WHERE page_id=$1',[item])).length,1);
  const changes = await q('SELECT * FROM connector_events ORDER BY tick');
  assert.deepEqual(changes.map(row=>row.operation),['create','create','delete']);
  assert.equal(changes[2].resource_id,item);
  assert.equal(Object.hasOwn(changes[1],'markdown'),false);
  await assert.rejects(q("UPDATE knowledge_revisions SET source='edited'"),/append only/);
  await assert.rejects(q('DELETE FROM knowledge_revisions'),/append only/);
  await q('DELETE FROM spaces WHERE id=$1',[space]);
  assert.equal((await q('SELECT * FROM connector_events')).length,0);
  assert.equal((await history(item)).length,0);
});
