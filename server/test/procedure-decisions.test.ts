import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import Fastify from 'fastify';
import type { PoolClient } from 'pg';
import { pool } from '../src/db.js';
import { publishActivity } from '../src/h5p/service.js';
import { decisionRoutes, decisionSchema, enrollDecisions } from '../src/learning/decisions.js';
import { practiceRoutes } from '../src/learning/practice.js';
import { studyRoutes } from '../src/study/routes.js';
import { signToken } from '../src/lib/tokens.js';
import { runDelegated } from '../src/lib/delegation.js';

const first = { question: 'Exactly 24 hours?', options: ['Cart A', 'Cart B'], answerIndex: 1, explanation: 'At expiry use cart B.' };
const later = { question: 'Missing scan at noon?', options: ['Call lead', 'Move it'], answerIndex: 0, explanation: 'Never guess the time.' };
const forms = { immediate: [first], delayed: [later] };

test('decisions require distinct scenarios with valid keys', () => {
  assert.deepEqual(decisionSchema.parse(forms), forms);
  for (const delayed of [[], [first], [{ ...later, answerIndex: 2 }], [{ ...later, options: ['Act', ' act'] }]]) {
    assert.equal(decisionSchema.safeParse({ ...forms, delayed }).success, false);
  }
});

test('a human learner commits one decision per release and window, including on rollback', async t => {
  const db = new PGlite();
  const app = Fastify();
  t.after(async () => { await app.close(); await db.close(); });
  await app.register(decisionRoutes);
  await app.register(practiceRoutes);
  await app.register(studyRoutes);
  const sql = (name: string) => readFileSync('sql/' + name + '.sql', 'utf8');
  await db.exec(`
    CREATE TABLE users(id uuid PRIMARY KEY);
    CREATE TABLE spaces(id uuid PRIMARY KEY);
    CREATE TABLE pages(id uuid PRIMARY KEY);
    CREATE TABLE settings(space_id uuid, data jsonb);
    CREATE TABLE memberships(space_id uuid, user_id uuid, role text);
    CREATE TABLE learning_paths(id uuid PRIMARY KEY);` +
    sql('110_path_editions') + sql('137_procedure_releases') + sql('139_procedure_decisions'));
  const query = (text: string, args?: unknown[]) => db.query(text, args);
  const client = { query, release() {} };
  t.mock.method(pool, 'query', query);
  t.mock.method(pool, 'connect', async () => client);
  const [space, page, path, edition, learner, peer, owner] = Array.from({ length: 7 }, () => randomUUID());
  await db.exec(`INSERT INTO spaces VALUES ('${space}');
    INSERT INTO users VALUES ('${learner}'),('${owner}'),('${peer}');
    INSERT INTO pages VALUES ('${page}');
    INSERT INTO learning_paths VALUES ('${path}');
    INSERT INTO memberships VALUES ('${space}','${learner}','viewer'),('${space}','${peer}','viewer'),('${space}','${owner}','owner');
    INSERT INTO settings VALUES ('${space}','{"surfaces":{"paths":true}}');
    INSERT INTO path_editions(id,path_id,number,digest,snapshot,published_by)
      VALUES ('${edition}','${path}',1,repeat('a',64),'{"lessons":[{}]}','${owner}');`);

  const base = '/spaces/' + space + '/procedure-tasks';
  const person = (id: string) => ({ id, name: 'Member', email: 'member@example.invalid' });
  const request = async (url: string, payload?: object, code = 200, id = learner) => {
    const res = await app.inject({ url, method: payload ? 'PUT' : 'GET', payload,
      headers: { authorization: 'Bearer ' + signToken(person(id)) } });
    assert.equal(res.statusCode, code, res.body);
    if (url.includes('/procedure-tasks')) assert.match(String(res.headers['cache-control']), /no-store/);
    return res.json();
  };
  async function release(age: number, assess = true) {
    const id = randomUUID();
    await query(`INSERT INTO procedure_releases(id,space_id,page_id,path_id,edition_id,title,markdown,digest,
      request_id,fingerprint,approved_at,approved_by,assignees)
      VALUES($1,$2,$3,$4,$5,'North','Use cart B','test',gen_random_uuid(),'test',
        now()-$6::int*interval '1 hour',$7,ARRAY[$8::uuid])`, [id, space, page, path, edition, age, owner, learner]);
    await query(`INSERT INTO procedure_heads VALUES ($1,$2,$3,$4)
      ON CONFLICT (page_id) DO UPDATE SET release_id = excluded.release_id`, [space, page, path, id]);
    await enrollDecisions(client as unknown as PoolClient, id, [learner], assess ? forms : undefined);
    return base + '/' + id;
  }
  const now = await release(0);
  const ack = { stage: 'ack' };
  const answer = { stage: 'immediate', answers: [0] };
  const delayed = { stage: 'delayed', answers: [0] };
  assert.equal((await app.inject(base)).statusCode, 401);
  await request(now, ack, 404, peer);
  await request(now.replace(space, randomUUID()), undefined, 404);
  await request(now + '/report', undefined, 403);
  await runDelegated({ user: person(learner), spaceId: space, method: 'PUT',
    route: '/spaces/:spaceId/procedure-tasks/:releaseId' }, () => request(now, ack, 403));
  await request(now, { ...ack, userId: peer }, 400);
  await request(now, answer, 409);
  assert.equal((await request(now)).task.form, undefined);
  const started = await request(now, ack);
  assert.deepEqual(await request(now, ack), started);
  assert.equal(started.task.form.items[0].question, first.question);
  assert.doesNotMatch(JSON.stringify(started), /markdown|answerIndex|explanation|Missing scan/);
  await request(now, delayed, 409);
  await request(now, { ...answer, answers: [2] }, 409);
  const firstResult = await request(now, answer);
  assert.equal(firstResult.task.checks[0].correct, 0);
  assert.equal(firstResult.task.feedback.items[0].action, 'Cart B');
  assert.deepEqual(await request(now, answer), firstResult);
  await request(now, { ...answer, answers: [1] }, 409);
  const stats = (await request(now + '/report', undefined, 200, owner)).report;
  assert.deepEqual(stats.checks[0], { stage: 'immediate', completed: 1, missing: 0, correct: 0, total: 1, misses: [1] });
  assert.doesNotMatch(JSON.stringify(stats), /answerIndex|Cart|learner|explanation|Missing scan/);
  await assert.rejects(() => query('UPDATE procedure_responses SET submitted_at=now()'), /cannot be edited/);
  const receipts = () => query('SELECT * FROM edition_receipts');
  const original = await receipts();
  const practice = await release(48);
  assert.equal((await request(now)).task.markdown, undefined);
  assert.equal((await request(practice)).task.acknowledgedAt, undefined);
  assert.equal((await request(practice, ack)).task.form.stage, 'practice');
  await request(practice, answer, 409);
  await request(practice, delayed, 409);
  assert.equal((await request(practice, { stage: 'practice', answers: [1] })).task.feedback.items[0].correct, true);
  const seventh = await release(168);
  assert.equal((await request(seventh, ack)).task.form.items[0].question, later.question);
  await request(seventh, { stage: 'practice', answers: [1] }, 409);
  assert.equal((await request(seventh, delayed)).task.checks[2].correct, 1);
  const late = await release(181);
  assert.equal((await request(late, ack)).task.checks[2].state, 'missed');
  await request(late, delayed, 409);
  assert.equal((await request(late + '/report', undefined, 200, owner)).report.checks[2].missing, 1);
  const obsolete = await release(0);
  const readOnly = await release(0, false);
  await request(obsolete, ack, 409);
  assert.deepEqual((await request(readOnly, ack)).task.checks, []);
  await request(readOnly, answer, 409);
  assert.deepEqual((await receipts()).rows, original.rows);
  const list = await request(base);
  assert.equal(list.tasks.filter(t => t.active).length, 1);
  assert.doesNotMatch(JSON.stringify(list), /Cart|options|explanation|Missing scan/);
  await t.test('scheduled recall, quiz and game delivery respect withheld materials without deleting attempts', async () => {
    const [old, normal, deck, activity] = Array.from({ length: 4 }, () => randomUUID());
    const releaseId = readOnly.split('/').at(-1);
    await db.exec(`ALTER TABLE memberships ADD access_rules jsonb DEFAULT '{}';
      ALTER TABLE memberships ADD custom_roles uuid[] DEFAULT '{}', ADD overrides jsonb DEFAULT '{}';
      CREATE TABLE workspace_access(space_id uuid, roles jsonb, defaults jsonb);
      ALTER TABLE learning_paths ADD space_id uuid, ADD items jsonb, ADD title text;
      ALTER TABLE pages ADD space_id uuid, ADD deleted_at timestamptz, ADD is_template boolean DEFAULT false, ADD title text;
      INSERT INTO pages(id) VALUES ('${old}'), ('${normal}');
      UPDATE pages SET space_id='${space}', title='Page';
      UPDATE learning_paths SET space_id='${space}',title='Test',items='${JSON.stringify([page, old, normal].map(pageId =>
        ({ pageId, recall: { question: 'Which cart?', answer: 'Cart A' } })))}';
      CREATE TABLE path_progress(path_id uuid,user_id uuid,item_index int,done boolean,updated_at timestamptz);
      INSERT INTO path_progress SELECT '${path}','${learner}',i,true,now() FROM generate_series(0,2) i;
      CREATE TABLE decks(id uuid PRIMARY KEY,space_id uuid,kind text,notebook_id uuid,items jsonb,title text,created_at timestamptz);
      CREATE TABLE h5p_activities(id uuid,space_id uuid,draft_revision int,archived boolean);
      INSERT INTO h5p_activities VALUES ('${activity}','${space}',1,false);` +
      sql('023_quiz_integrity') + sql('103_lesson_practice') + sql('108_adaptive_practice'));
    await query("INSERT INTO decks(id,space_id,kind,items,title) VALUES($1,$2,'quiz',$3,'Test')",
      [deck, space, JSON.stringify([first])]);
    const queue = '/spaces/' + space + '/practice';
    const cards = (await request(queue)).cards;
    assert.deepEqual(cards.map(c => c.pageId).sort(), [old, normal].sort());
    const quiz = '/decks/' + deck;
    const submit = async (url: string, payload: object, expected = 200) => {
      const response = await app.inject({ url, method: 'POST', payload,
        headers: { authorization: 'Bearer ' + signToken(person(learner)) } });
      assert.equal(response.statusCode, expected, response.body);
      return response.json();
    };
    const prior = '/attempts/' + (await submit(quiz + '/attempts', {})).attempt.id;
    await submit(prior + '/submit', { answers: { '0': 1 } });
    const pending = '/attempts/' + (await submit(quiz + '/attempts', {})).attempt.id;
    await query(`INSERT INTO procedure_materials VALUES
      ($1,'page',$2,'x','copy',false),($1,'quiz',$3,'y','test',false),($1,'activity',$4,'1:abc','game',false)`,
      [releaseId, old, deck, activity]);
    assert.deepEqual((await request(queue)).cards.map(c => c.pageId), [normal]);
    assert.equal((await request(queue + '/plan')).total, 1);
    const oldCard = cards.find(c => c.pageId === old);
    await submit('/paths/' + path + '/practice',
      { index: 1, pageId: old, version: oldCard.version, rating: 'good' }, 409);
    await submit(quiz + '/attempts', {}, 409);
    await submit(pending + '/submit', { answers: { '0': 1 } }, 409);
    await request(quiz, undefined, 404);
    await request(quiz + '/h5p', undefined, 404);
    await request(pending, undefined, 409);
    assert.equal((await request(prior)).attempt.historical, true);
    await assert.rejects(publishActivity(activity, person(owner), 1), /save a new revision/);
  });
  await query("UPDATE settings SET data='{}'");
  await request(base, undefined, 403);
  await query('DELETE FROM memberships WHERE user_id=$1', [learner]);
  await request(base, undefined, 404);
});
