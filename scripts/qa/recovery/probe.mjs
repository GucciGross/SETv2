// Copied into the compiled test runtime. Only the launcher supplies synthetic data.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { cpSync, readFileSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { crc32, deflateSync } from 'node:zlib';
import { AwsClient } from 'aws4fetch';
import Fastify from 'fastify';
import multipart from '@fastify/multipart';

if (process.env.SET_DISPOSABLE_TEST !== '1' || new URL(process.env.DATABASE_URL).hostname !== 'db' ||
    process.env.SET_ATTACHMENT_STORAGE_FILE !== '/tmp/fixture-store.json') throw Error('Disposable runner required');
const stage = process.argv[2];
const { sample, objects, accessKeyId, secretAccessKey, baselineColumns } = JSON.parse(readFileSync(0, 'utf8'));
const region = 'us-east-1';
const bucket = 'private-fixtures';
const endpoint = 'http://127.0.0.1:9000';
const root = endpoint + '/' + bucket;
const signer = new AwsClient({ accessKeyId, secretAccessKey, region, service: 's3', retries: 0 });
const sha = data => createHash('sha256').update(data).digest('hex');
const spaces = {};
for (const space of sample) {
  if (space.object) spaces[space.id] = { endpoint, bucket, region, accessKeyId, secretAccessKey, quotaBytes: 8 << 20 };
}
writeFileSync('/tmp/fixture-store.json', JSON.stringify({ default: 'local', spaces }), { mode: 0o600 });
const { pool, q, one } = await import('./dist/db.js');
const { migrate } = await import('./dist/migrate.js');
const { signToken } = await import('./dist/lib/tokens.js');
const { revokeSession, readSession, installSessionGuard } = await import('./dist/auth/session.js');
const { installAssetAccess } = await import('./dist/files/access.js');
const { installRequestScope } = await import('./dist/security/request-scope.js');
const { installHealth } = await import('./dist/ops/health.js');
const { contentRoutes } = await import('./dist/api/routes.js');
const { fileRoutes } = await import('./dist/files/routes.js');
const { groupDirectory } = stage === 'seed' ? {} : await import('./dist/learning/groups.js');
const app = Fastify();
const summary = { authorized: 0, denied: 0, inventory: {}, media: 0, rows: 0, objects: [] };
let operation = 'startup', base;
async function ready(check) {
  for (let i = 0; i < 80; i++) {
    try { if (await check()) return; } catch {}
    await sleep(400);
  }
  throw Error('Test service unavailable');
}

async function init() {
  operation = 'database readiness';
  await ready(() => one('SELECT 1'));
  operation = 'bucket readiness';
  const create = stage === 'seed' || stage === 'restore';
  await ready(async () => (await signer.fetch(root, { method: create ? 'PUT' : 'HEAD', signal: AbortSignal.timeout(2000) })).ok);
  if (stage === 'restore') {
    operation = 'restore objects';
    assert.equal(objects.length, 2);
    for (const { path, data, mime } of objects) {
      assert(/^set\/v1\/[a-f0-9-]+\/files\/[a-f0-9-]+$/.test(path));
      const response = await signer.fetch(root + '/' + path, { method: 'PUT', body: Buffer.from(data, 'base64'),
        headers: { 'content-type': mime, 'if-none-match': '*' } });
      assert(response.ok);
    }
  }
  operation = 'migration';
  if (stage === 'seed') {
    cpSync('/app/sql', '/tmp/baseline', { recursive: true, filter: path => !path.endsWith('.sql') ||
      Number(path.match(/\/(\d+)_/)?.[1]) <= 146 });
    await migrate(pool, '/tmp/baseline');
  } else await migrate();
  summary.schema = (await one('SELECT max(name) AS version FROM _migrations')).version.split('_')[0];

  operation = 'readiness';
  const health = installHealth(app);
  installSessionGuard(app);
  installRequestScope(app);
  installAssetAccess(app);
  await app.register(multipart);
  await app.register(fileRoutes, { prefix: '/api' });
  await app.register(contentRoutes, { prefix: '/api/v1' });
  if (stage !== 'seed') {
    const { skillLabRoutes } = await import('./dist/skills/lab-routes.js');
    const { spaceRoutes } = await import('./dist/spaces/routes.js');
    await app.register(skillLabRoutes, { prefix:'/api' });
    await app.register(spaceRoutes, { prefix:'/api' });
  }
  base = (await app.listen({ port: 0, host: '127.0.0.1' })) + '/api';
  health.started();
  assert.equal((await (await fetch(base + '/ready')).json()).ok, true);
}

function api(token, path, data, method = data ? 'POST' : 'GET') {
  const json = data && !(data instanceof FormData);
  return fetch(base + path, { method, signal: AbortSignal.timeout(8000),
    headers: { ...(token && { authorization: 'Bearer ' + token }), ...(json && { 'content-type': 'application/json' }) },
    body: json ? JSON.stringify(data) : data });
}
async function call(token, path, expected = 200, data) {
  const response = await api(token, path, data);
  if (response.status !== expected) {
    operation += ' expected ' + expected + ' received ' + response.status;
    throw Error('Unexpected status');
  }
  if (stage !== 'seed' || !data) summary[expected === 200 ? 'authorized' : 'denied']++;
  if (path.startsWith('/files/') && expected === 200) return Buffer.from(await response.arrayBuffer());
  return response.json();
}

function png(index) {
  const number = value => { const bytes = Buffer.alloc(4); bytes.writeUInt32BE(value); return bytes; };
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    return Buffer.concat([number(data.length), body, number(crc32(body))]);
  };
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.from('00000001000000010802000000', 'hex')),
    chunk('IDAT', deflateSync(Buffer.from([0, 32 * index, 76, 23]))), chunk('IEND', Buffer.alloc(0))]);
}
const course = s => '/v1/spaces/' + s.id + '/courses/' + s.path;
const file = s => '/files/' + s.file;
async function seed(s, i) {
  operation = 'fixture accounts';
  for (const name of ['owner', 'learner', 'manager']) {
    const id = randomUUID(), email = id + '@example.invalid';
    await q("INSERT INTO users(id,name,email,password_hash) VALUES ($1,$2,$3,'disabled')", [id, name, email]);
    s[name] = { id, token: signToken({ id, name, email }) };
    if (name === 'owner') {
      await q("INSERT INTO spaces(id,name,owner_id) VALUES($1,'Fictional depot',$2)", [s.id, id]);
      await q('INSERT INTO settings(space_id,data) VALUES($1,$2)', [s.id, { surfaces: { paths: true } }]);
      s.revoked = signToken({ id, name, email });
      await revokeSession(readSession(s.revoked));
    }
    await q('INSERT INTO memberships(space_id,user_id,role) VALUES($1,$2,$3)', [s.id, id, name === 'owner' ? 'owner' : 'viewer']);
  }
  operation = s.object ? 'upload object' : 'upload local';
  const data = png(i);
  s.digest = sha(data);
  const form = new FormData();
  form.append('files', new Blob([data], { type: 'image/png' }), 'tray.png');
  s.file = (await call(s.owner.token, '/spaces/' + s.id + '/files', 200, form)).files[0].id;
  operation = 'retry course import';
  const url = '/v1/spaces/' + s.id;
  const body = { requestId: randomUUID(), title: 'Depot ' + i, lessons: [{ title: 'Desk', markdown: 'New desk ' + i }] };
  const path = await call(s.owner.token, url + '/courses', 200, body);
  assert.equal(path.id, (await call(s.owner.token, url + '/courses', 200, body)).id);
  assert.equal((await q('SELECT id FROM learning_paths WHERE space_id=$1', [s.id])).length, 1);
  s.path = path.id;
  s.page = path.items[0].pageId;
  operation = 'resource grant';
  s.grant = (await call(s.owner.token, url + '/grants', 200, { scopes: ['courses:read'], resourceId: s.path })).token;
  operation = 'prior receipt and current release';
  // Historical fixture rows only. No learner answer or approval submitted.
  for (const n of [1, 2]) {
    const markdown = (n === 2 ? 'New' : 'Former') + ' desk ' + i + '\n\n![Desk](/api' + file(s) + ')';
    const snapshot = { title: path.title, description: '', lessons: [{ title: 'Desk', pageId: s.page, markdown }] };
    const digest = sha(JSON.stringify(snapshot));
    const edition = (await one(`INSERT INTO path_editions(path_id,number,digest,snapshot,published_by)
      VALUES($1,$2,$3,$4,$5) RETURNING id`, [s.path, n, digest, snapshot, s.owner.id])).id;
    const release = (await one(`INSERT INTO procedure_releases(space_id,page_id,path_id,edition_id,predecessor_id,
      title,markdown,digest,request_id,fingerprint,approved_by,assignees)
      VALUES($1,$2,$3,$4,$5,'Desk',$6,$7,gen_random_uuid(),$7,$8,$9) RETURNING id`,
      [s.id, s.page, s.path, edition, s.release ?? null, markdown, digest, s.owner.id, [s.learner.id]])).id;
    await q('INSERT INTO procedure_enrollments VALUES ($1,$2,now())', [release, s.learner.id]);
    await q('INSERT INTO edition_assignments(edition_id,user_id,assigned_by) VALUES($1,$2,$3)', [edition, s.learner.id, s.owner.id]);
    if (n === 1) {
      s.prior = edition;
      await q('INSERT INTO edition_receipts(edition_id,user_id,lesson_index) VALUES($1,$2,0)', [edition, s.learner.id]);
      await q('INSERT INTO procedure_lesson_receipts VALUES($1,$2,0,now())', [release, s.learner.id]);
    }
    s.release = release;
    s.edition = edition;
  }
  await q('INSERT INTO procedure_heads(space_id,page_id,path_id,release_id) VALUES($1,$2,$3,$4)', [s.id, s.page, s.path, s.release]);
}

async function controls(s, foreign) {
  const own = course(s);
  if (stage !== 'seed') {
    operation = 'retire old content grant';
    if (stage === 'migrate') {
      s.legacy = s.grant;
      const fresh = await api(s.owner.token, '/v1/spaces/' + s.id + '/grants', { scopes:['courses:read'], resourceId:s.path });
      assert.equal(fresh.status, 200);
      const result = await fresh.json();
      assert(result.installationId && result.token);
      s.grant = result.token;
    }
    assert.equal((await api(s.legacy, own + '/procedure')).status, 401);
  }
  operation = 'current procedure';
  const guidance = (await call(s.grant, own + '/procedure')).procedure;
  assert.equal(guidance.releaseId, s.release);
  assert.equal(guidance.editionId, s.edition);
  assert(guidance.markdown.includes(file(s)));
  operation = 'history';
  const current = await call(s.learner.token, own + '/editions/' + s.edition);
  assert.equal(current.currentAssignment.releaseId, s.release);
  assert.equal(current.edition.procedureState, 'current');
  assert.deepEqual(current.edition.receipts, []);
  const prior = await call(s.learner.token, own + '/editions/' + s.prior);
  assert.equal(prior.edition.procedureState, 'superseded');
  assert.equal(prior.edition.receipts.length, 1);
  assert.equal((await call(s.owner.token, own + '/editions/' + s.prior)).edition.receipts.length, 0);
  operation = 'tenant and grant boundaries';
  await call(s.owner.token, '/v1/spaces/' + s.id + '/documents/' + s.page);
  await call(s.owner.token, '/v1/spaces/' + s.id + '/documents/' + foreign.page, 404);
  await call(s.owner.token, course(foreign) + '/procedure', 404);
  await call(s.learner.token, course(foreign) + '/editions/' + foreign.prior, 404);
  await call(s.grant, course(foreign) + '/procedure', 403);
  await call(s.grant, '/v1/spaces/' + s.id + '/documents/' + s.page, 403);
  await call(s.revoked, own + '/procedure', 401);
  operation = 'media controls';
  const bytes = await call(s.learner.token, file(s));
  assert.equal(sha(bytes), s.digest);
  await call(s.owner.token, file(foreign), 404);
  await call(s.revoked, file(s), 401);
  await call(null, file(s), 401);
  const location = await one('SELECT path,object_store,sha256,mime FROM files WHERE id=$1 AND space_id=$2', [s.file, s.id]);
  assert.equal(location.sha256, s.digest);
  assert.equal(!!location.object_store, s.object);
  if (s.object) {
    const response = await signer.fetch(root + '/' + location.path);
    assert(response.ok);
    const raw = Buffer.from(await response.arrayBuffer());
    assert.deepEqual(raw, bytes);
    summary.objects.push({ path: location.path, data: raw.toString('base64'), mime: location.mime });
  } else assert.deepEqual(readFileSync(location.path), bytes);
  summary.media++;
}

async function currentFixtures(s) {
  operation = 'closed copilot receipt';
  const run = (await one("INSERT INTO agent_runs(space_id,user_id,status) VALUES ($1,$2,'rejected') RETURNING id",
    [s.id, s.owner.id])).id;
  await q(`INSERT INTO copilot_approvals(run_id,call_id,space_id,user_id,thread_id,tool,proposal_hash,
    status,execution,expires_at,decided_at,finished_at)
    VALUES($1,'fixture',$2,$3,'depot','create_page',$4,'rejected','stopped',now(),now(),now())`,
    [run,s.id,s.owner.id,sha('No change requested')]);
  operation = 'identity mapping';
  await q(`INSERT INTO oidc_identities(issuer,subject,user_id,email)
    SELECT 'https://issuer.example.invalid',id::text,id,email FROM users WHERE id=$1`, [s.owner.id]);
  const book = (await one("INSERT INTO notebooks(space_id,title) VALUES ($1,'Dispatch trial') RETURNING id",[s.id])).id;
  operation = 'evidence and research checkpoints';
  const research = (await one(`INSERT INTO research_runs(space_id,user_id,notebook_id,question,status,report_md)
    VALUES ($1,$2,$3,'Which cart?', 'finished','Use cart A [S1].') RETURNING id`, [s.id,s.owner.id,book])).id;
  const source = (await one(`INSERT INTO sources(notebook_id,kind,name,uri,text_content,status)
    VALUES ($1,'web','Returns','https://guide.example.invalid','Use cart A.','ready') RETURNING id`, [book])).id;
  await q(`INSERT INTO research_origins(run_id,ordinal,source_id,uri,title,retrieved_at,digest)
    SELECT $1,1,id,uri,name,now(),sha256(convert_to(text_content,'UTF8')) FROM sources WHERE id=$2`,[research,source]);
  await q("INSERT INTO research_reviews(run_id,revision,claims) VALUES ($1,$2,$3)",
    [research,sha('Use cart A [S1].'),JSON.stringify([{text:'Use cart A.',sources:[1]}])]);
  const checkpoint = (await one(`INSERT INTO research_runs(space_id,user_id,notebook_id,question,status)
    VALUES ($1,$2,$3,'What is next?', 'error') RETURNING id`, [s.id,s.owner.id,book])).id;
  await q("INSERT INTO research_jobs(run_id,page_limit,deadline) VALUES ($1,3,now())",[checkpoint]);
  await q(`INSERT INTO research_captures(run_id,ordinal,uri,title,body)
    VALUES ($1,1,'https://example.invalid','Follow-up','Save a copy of the label.')`, [checkpoint]);

  operation = 'demonstration evidence';
  const response = await api(s.owner.token, '/spaces/' + s.id + '/skill-drafts/demonstrations', {
    consent:true, requestId:randomUUID(), notebookId:book, name:'label-preview', goal:'Check the draft label.',
    recording:{ app:'Label editor',version:'1.0',context:'Synthetic',durationMs:1200,gaps:[],suggested:'',unobserved:'',
      frames:[{id:randomUUID(),atMs:500,width:2,height:1,rgb:'AAAAZDIy',masks:[{x:0,y:0,width:1,height:1}],
        action:'Choose a cart.',result:'The preview shows cart A.',transcript:''}] },
  });
  assert.equal(response.status,201);
}

async function checkWorkspaceBots(s) {
  operation = 'workspace bot recovery';
  const look = { name: 'Pip ' + s.id.slice(0, 8), species: 'fox', eyes: 'happy', accessory: 'sprout',
    bodyColor: '#ff9944', accentColor: '#ffffcc' };
  const profile = { ...look, looks: [look], assistant: { tone: 'coach', length: 'short', teaching: 'steps' } };
  const save = (member, revision, value) => api(member.token, '/spaces/' + s.id + '/my-bot',
    { revision, profile: value }, 'PUT');
  if (stage === 'inventory') {
    assert.equal((await save(s.learner, 0, profile)).status, 200);
    assert.equal((await save(s.manager, 0, look)).status, 200);
    assert.equal((await save(s.manager, 1, null)).status, 200);
  }
  // A device retrying a pre-reset edit must not resurrect the discarded copy.
  assert.equal((await save(s.manager, 1, look)).status, 409);
  for (const [member, expected] of [[s.learner, { revision: 1, profile }],
    [s.manager, { revision: 2, profile: null }], [s.owner, undefined]]) {
    const { spaces } = await call(member.token, '/spaces');
    assert.deepEqual(spaces.map(row => row.id), [s.id]);
    assert.deepEqual(spaces[0].personalBot, expected);
  }
}

async function inventory() {
  operation = 'bucket inventory';
  const listing = await (await signer.fetch(root + '?list-type=2')).text();
  assert(listing.includes('<IsTruncated>false</IsTruncated>'));
  assert.deepEqual([...listing.matchAll(/<Key>([^<]+)<\/Key>/g)].map(m => m[1]).sort(), summary.objects.map(o => o.path).sort());
  const tables = ['spaces', 'users', 'workspace_members', 'revoked_sessions', 'settings', 'pages', 'files',
    'attachment_stores', 'learning_paths', 'training_imports', 'path_editions', 'edition_receipts', 'edition_assignments',
    'procedure_releases', 'procedure_heads', 'procedure_enrollments', 'procedure_sources', 'procedure_lesson_receipts'];
  if (!['seed', 'migrate'].includes(stage)) {
    tables.push('_migrations', 'procedure_groups', 'procedure_group_members', 'knowledge_revisions', 'file_heads',
      'connector_events', 'connector_heads', 'workspace_agents', 'agent_runs', 'copilot_approvals', 'notebooks',
      'research_runs', 'sources', 'research_origins', 'research_reviews', 'research_jobs', 'research_captures',
      'oidc_identities', 'skill_demonstrations', 'skill_drafts', 'workspace_bots');
    for (const s of sample) {
      operation = 'current manager grant';
      // The source cut is after migration, including new scoped grants.
      if (stage === 'inventory') {
        const id = randomUUID();
        await q("INSERT INTO procedure_groups(space_id,id,name) VALUES ($1,$2,'Dispatch')", [s.id, id]);
        await q(`INSERT INTO procedure_group_members
          SELECT space_id,$2,user_id,membership_version,user_id=$3,user_id=$4,false
          FROM memberships WHERE space_id=$1 AND user_id IN ($3,$4)`, [s.id, id, s.learner.id, s.manager.id]);
        await currentFixtures(s);
      }
      await checkWorkspaceBots(s);
      operation = 'private demonstration restoration';
      const { id } = await one('SELECT id FROM skill_drafts WHERE space_id=$1',[s.id]);
      const url = '/spaces/' + s.id + '/skill-drafts/' + id + '/demonstration';
      const evidence = await call(s.owner.token,url);
      assert.equal(evidence.recording.frames[0].rgb, 'AAAAZDIy');
      await call(s.learner.token,url,404);
      await call(sample.find(f => f.id !== s.id).owner.token,url,404);
      operation = 'manager grant checks';
      const { groups } = await groupDirectory(pool, s.id);
      assert.equal(groups.length, 1);
      assert.equal(groups[0].members.length, 2);
      assert.deepEqual(groups[0].members.find(m => m.report), { userId: s.manager.id, learner: false, report: true, assign: false });
    }
  }
  if (stage === 'seed') summary.columns = {};
  if (stage === 'migrate') {
    assert.equal((await one('SELECT count(*)::int n FROM files WHERE private_notes IS NOT NULL')).n, 0);
    assert.equal((await one('SELECT count(*)::int n FROM pages WHERE cardinality(tags) <> 0')).n, 0);
  }
  for (const table of tables) {
    operation = 'inventory ' + table;
    // The baseline supplies its own column names. A removed column must
    // fail the trial. All post-upgrade cuts compare the full current row.
    const added = [];
    if (stage === 'seed' || stage === 'migrate') {
      const fields = (await q(`SELECT column_name FROM information_schema.columns
        WHERE table_schema='public' AND table_name=$1 ORDER BY ordinal_position`,[table])).map(f=>f.column_name);
      assert(fields.length);
      if (stage === 'seed') summary.columns[table] = fields;
      else {
        assert(baselineColumns[table].every(name=>fields.includes(name)));
        added.push(...fields.filter(name=>!baselineColumns[table].includes(name)));
      }
    }
    const { count, data } = await one(`SELECT count(*)::int AS count,
      jsonb_agg(value ORDER BY value::text)::text AS data
      FROM (SELECT to_jsonb(t)-$1::text[] AS value FROM ${table} t) rows`,[added]);
    assert(count > 0);
    summary.rows += count;
    summary.inventory[table] = sha(data);
  }
}

async function load() {
  operation = 'concurrent requests';
  const latencies = [];
  let refusals = 0, unexpected = 0;
  await Promise.all(Array.from({ length: 12 }, async (_, client) => {
    const s = sample[client % sample.length], other = sample[(client + 1) % sample.length];
    const checks = [
      [s.learner.token, file(s), async r => sha(Buffer.from(await r.arrayBuffer())) === s.digest],
      [s.grant, course(s) + '/procedure', async r => (await r.json()).procedure.releaseId === s.release],
      [s.learner.token, course(s) + '/editions/' + s.prior, async r => (await r.json()).edition.receipts.length === 1],
      [s.owner.token, course(s) + '/editions/' + s.edition, async r => (await r.json()).edition.procedureState === 'current'],
      [s.owner.token, file(other), async r => { await r.arrayBuffer(); return true; }, 404],
    ];
    for (let i = 0; i < 50; i++) {
      const [token, route, test, status = 200] = checks[(client + i) % checks.length];
      const begin = performance.now();
      try {
        const response = await api(token, route);
        if (response.status !== status || !(await test(response))) unexpected++;
        else if (status === 404) refusals++;
      } catch { unexpected++; }
      latencies.push(performance.now() - begin);
    }
  }));
  latencies.sort((a,b) => a-b);
  summary.load = { calls: latencies.length, p95: +latencies[Math.ceil(latencies.length * .95) - 1].toFixed(2), unexpected, refusals };
}
try {
  await init();
  if (stage === 'seed') {
    for (const [i, space] of sample.entries()) await seed(space, i);
    summary.sample = sample;
  }
  if (stage === 'migrate') summary.sample = sample;
  if (stage === 'load') await load();
  for (const [i, space] of sample.entries()) await controls(space, sample[(i + 1) % sample.length]);
  await inventory();
  console.log('RESULT ' + JSON.stringify(summary));
} catch (error) {
  const code = /^[a-z0-9_]{1,50}$/i.test(error.code) ? error.code : 'failed';
  const line = (error.stack ?? '').match(/restore-probe\.mjs:(\d+)/)?.[1] ?? 'unknown';
  console.error('PROBE ' + operation + ' ' + code + ' line ' + line);
  process.exitCode = 1;
} finally {
  await app.close();
  await pool.end();
}
