import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { pool } from '../src/db.js';
import { config } from '../src/config.js';
import { sealSecret } from '../src/spaces/memorySecrets.js';
import { digest } from '../src/spaces/memorySync.js';
import { runCloudSync } from '../src/spaces/memoryCloudSync.js';

test('Dropbox adapter keeps a legacy note ID across a rename, retries, conflicts and a missing source',async t=>{
  const db = new PGlite();
  const before = {appUrl:config.appUrl,jwtSecret:config.jwtSecret};
  const old = process.env.SET_DROPBOX_APP_KEY;
  t.after(async()=>{
    Object.assign(config,before);
    if (old===undefined) delete process.env.SET_DROPBOX_APP_KEY;
    else process.env.SET_DROPBOX_APP_KEY=old;
    await db.close();
  });
  config.appUrl='https://example.test';
  config.jwtSecret=randomUUID();
  process.env.SET_DROPBOX_APP_KEY='test';
  const sql = (name:string)=>readFileSync('sql/'+name+'.sql','utf8');
  await db.exec(`CREATE TABLE users(id uuid primary key, session_version integer);
    CREATE TABLE memberships(user_id uuid,space_id uuid, role text,primary key(user_id,space_id));` +
    sql('118_memory_links') + sql('119_personal_memory') + sql('120_memory_addons') + sql('121_memory_cloud') +
    'ALTER TABLE memory_links ADD COLUMN synced_at timestamptz;');
  const query = async (sql:string,args?:unknown[])=>{
    const r=await db.query<any>(sql,args);
    return {rows:r.rows,rowCount:r.affectedRows||r.rows.length};
  };
  t.mock.method(pool,'query',query);
  t.mock.method(pool,'connect',async()=>({query,release(){}}));
  const [space,user,link,note] = Array.from({length:4},()=>randomUUID());
  const folder={id:'id:folder', name:'Box', writable:true, path_lower:'/box','.tag':'folder'};
  const access={token:'fixture',client:'test',account:'fixture',expires:Date.now()+600000};
  const secret=sealSecret('memory-cloud',link,{folder,access});
  const root=digest('directory');
  await query('INSERT INTO users VALUES($1,0)',[user]);
  await query("INSERT INTO memberships VALUES($1,$2,'owner')",[user,space]);
  await query(`INSERT INTO memory_links(id,user_id,space_id,session_version,provider,name,key_hash,source_hash,mode,secret)
    VALUES($1,$2,$3,0,'markdown','Fixture','generation',$4,'dropbox',$5)`,[link,user,space,root,secret]);
  await query(`INSERT INTO memory_link_pages(link_id,source_key,page_id,base_hash,title,markdown,revision)
    VALUES($1,$2,$3,$4,'Desk','Blue',$4)`,[link,digest('Desk.md'),note,digest('Blue')]);
  const file={id:'id:desk',path_lower:'/box/desk.md',path_display:'/Box/Desk.md',rev:'1','.tag':'file'};
  let present=true, downloads=0, writes=0, text='Blue';
  async function cycle() {
    await query('UPDATE memory_links SET next_check=now()');
    await runCloudSync(async url=>{
      const path=String(url).split('/').pop();
      if(path==='get_metadata')return Response.json(folder);
      if(path==='list_folder')return Response.json({entries:present?[file]:[],has_more:false});
      if(path==='download'){
        downloads++;
        return new Response(text,{headers:{'Dropbox-API-Result':JSON.stringify(file)}});
      }
      writes++;
      throw Error('Unexpected remote write');
    });
    const {rows}=await query('SELECT * FROM memory_link_pages p JOIN memory_links l ON l.id=p.link_id');
    assert.equal(rows.length,1);
    assert.equal(rows[0].page_id,note);
    assert.equal(rows[0].failed,false);
    assert.equal(rows[0].agents,false);
    return rows[0];
  }
  const baseline=await cycle();
  assert.notEqual(baseline.source_key,digest('Desk.md'));
  Object.assign(file,{path_lower:'/box/locker.md',path_display:'/Box/Locker.md'});
  const renamed=await cycle();
  assert.equal(renamed.title,'Locker');
  assert.equal(renamed.source_key,baseline.source_key);
  const repeated=await cycle();
  assert.equal(downloads,2);
  await query("UPDATE memory_link_pages SET markdown='Green',revision=$1",[digest('Green')]);
  text='Red'; file.rev='2';
  const conflict=await cycle();
  assert.equal(conflict.markdown,'Green');
  assert.equal(conflict.issues[0].reason,'conflict');
  assert.deepEqual(conflict.synced_at,repeated.synced_at);
  present=false;
  const missing=await cycle();
  assert.equal(missing.issues[0].reason,'missing');
  assert.equal(missing.markdown,'Green');
  assert.equal(writes,0);
});
