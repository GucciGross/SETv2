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
import { followUpProcedures } from '../src/learning/followups.js';
import { notificationFeed } from '../src/team/notifications.js';
import { practiceRoutes } from '../src/learning/practice.js';
import { validateAudience } from '../src/learning/procedures.js';
import { studyRoutes } from '../src/study/routes.js';
import { signToken } from '../src/lib/tokens.js';
import { runDelegated } from '../src/lib/delegation.js';

const first = { question: 'Exactly 24 hours?', options: ['Cart A', 'Cart B'], answerIndex: 1, explanation: 'At expiry use cart B.' };
const later = { question: 'Missing scan at noon?', options: ['Call lead', 'Move it'], answerIndex: 0, explanation: 'Never guess the time.' };
const forms = { immediate: [first], delayed: [later] };

test('a growing cohort can renew without silently dropping learners or bypassing the limit on additions', () => {
  const roster = Array.from({ length: 210 }, (_, i) => ({ id: randomUUID(), assigned: i < 109 }));
  const ids = roster.map(m => m.id);
  validateAudience(ids.slice(0, 209), roster);
  assert.throws(() => validateAudience(ids, roster), /100 new learners/);
  assert.throws(() => validateAudience([ids[0]], roster.slice(1)), /audience changed/);
});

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
    CREATE TABLE spaces(id uuid PRIMARY KEY, name text DEFAULT 'Lab');
    CREATE TABLE pages(id uuid PRIMARY KEY);
    CREATE TABLE decks(id uuid PRIMARY KEY,space_id uuid,kind text,notebook_id uuid,items jsonb,title text,created_at timestamptz,page_id uuid);
    CREATE TABLE settings(space_id uuid, data jsonb);
    CREATE TABLE memberships(space_id uuid, user_id uuid, role text, created_at timestamptz DEFAULT now(),
      custom_roles uuid[] DEFAULT '{}', overrides jsonb DEFAULT '{}');
    CREATE TABLE workspace_access(space_id uuid, roles jsonb, defaults jsonb);
    CREATE TABLE learning_paths(id uuid PRIMARY KEY);` +
    sql('005_team') +
    sql('110_path_editions') + sql('114_edition_assignments') + sql('125_mobile') +
    sql('135_member_lifecycle') + sql('137_procedure_releases') + sql('139_procedure_decisions') +
    sql('140_procedure_followups') + sql('145_procedure_lessons') + sql('146_procedure_study_decks') + sql('192_decision_drafts'));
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
    UPDATE workspace_members SET created_at=now()-interval '1 year';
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
  async function release(age: number, assess = true, onboard = false, checks = forms) {
    const id = randomUUID();
    await query(`INSERT INTO procedure_releases(id,space_id,page_id,path_id,edition_id,title,markdown,digest,
      request_id,fingerprint,approved_at,approved_by,assignees)
      VALUES($1,$2,$3,$4,$5,'North','Use cart B','test',gen_random_uuid(),'test',
        now()-$6::int*interval '1 hour',$7,ARRAY[$8::uuid])`, [id, space, page, path, edition, age, owner, learner]);
    await query(`INSERT INTO procedure_heads VALUES ($1,$2,$3,$4)
      ON CONFLICT (page_id) DO UPDATE SET release_id = excluded.release_id`, [space, page, path, id]);
    await enrollDecisions(client as unknown as PoolClient, id, [learner], assess ? checks : undefined, onboard);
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
  const edit = { stage: 'immediate', draft: { version: 0, choices: [1] } };
  const draft = { version: 1, choices: [1] };
  await request(now, edit, 404, peer);
  assert.deepEqual(await request(now, edit), { draft });
  assert.deepEqual(await request(now, edit), { draft });
  assert.deepEqual((await request(now)).task.form.draft, draft);
  assert.equal((await request(now + '/report', undefined, 200, owner)).report.checks[0].completed, 0);
  await request(now, { stage: 'immediate', draft: { version: 0, choices: [0] } }, 409);
  await request(now, { ...answer, draftVersion: 0 }, 409);
  const firstResult = await request(now, { ...answer, draftVersion: 1 });
  assert.equal((await query('SELECT 1 FROM procedure_drafts')).rows.length, 0);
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
    await db.exec(`ALTER TABLE learning_paths ADD space_id uuid, ADD items jsonb, ADD title text;
      ALTER TABLE pages ADD space_id uuid, ADD deleted_at timestamptz, ADD is_template boolean DEFAULT false, ADD title text;
      INSERT INTO pages(id) VALUES ('${old}'), ('${normal}');
      UPDATE pages SET space_id='${space}', title='Page';
      UPDATE learning_paths SET space_id='${space}',title='Test',items='${JSON.stringify([page, old, normal].map(pageId =>
        ({ pageId, recall: { question: 'Which cart?', answer: 'Cart A' } })))}';
      CREATE TABLE path_progress(path_id uuid,user_id uuid,item_index int,done boolean,updated_at timestamptz);
      INSERT INTO path_progress SELECT '${path}','${learner}',i,true,now() FROM generate_series(0,2) i;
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
  await t.test('only eligible new viewers receive an approved assignment, with their own clock', async () => {
    const [joining, promoted, paused] = Array.from({ length: 3 }, () => randomUUID());
    await release(181);
    await db.exec(`INSERT INTO users VALUES ('${joining}'), ('${promoted}'), ('${paused}');
      INSERT INTO memberships(space_id,user_id,role) VALUES ('${space}','${joining}','viewer'),
        ('${space}','${promoted}','viewer'), ('${space}','${paused}','viewer');
      UPDATE workspace_members SET suspended_at=now() WHERE user_id='${paused}';
      UPDATE workspace_members SET role='editor' WHERE user_id='${promoted}';
      INSERT INTO mobile_devices(token,user_id) VALUES ('example','${joining}'), ('sample','${learner}');`);
    const tasks = async (user: string) => (await request(base, undefined, 200, user)).tasks;
    assert.deepEqual(await tasks(joining), []); // No implicit upgrade.
    const current = await release(181, true, true);
    const releaseId = current.split('/').at(-1);
    assert.deepEqual(await tasks(peer), []); // A pre-existing, unassigned viewer.
    await query("UPDATE workspace_members SET role='editor' WHERE user_id=$1", [owner]);
    await followUpProcedures();
    assert.deepEqual(await tasks(joining), []);
    await query("UPDATE workspace_members SET role='owner' WHERE user_id=$1", [owner]);
    await query("UPDATE settings SET data='{}'");
    await followUpProcedures();
    await query(`UPDATE settings SET data='{"surfaces":{"paths":true}}'`);
    const count = async () => (await query('SELECT * FROM procedure_enrollments WHERE release_id=$1', [releaseId])).rows.length;
    assert.equal(await count(), 1);
    assert.deepEqual(await tasks(promoted), []);
    const firstVisit = await tasks(joining);
    assert.equal(firstVisit.length, 1);
    assert.equal(firstVisit[0].checks[0].state, 'open');
    assert.equal(firstVisit[0].checks[2].state, 'upcoming');
    await followUpProcedures();
    assert.deepEqual(await tasks(joining), firstVisit);
    assert.equal(await count(), 2);
    const stats = (await request(current + '/report', undefined, 200, owner)).report;
    assert.equal(stats.assigned, 2);
    assert.equal(stats.checks[2].missing, 1);
    assert.equal((await query('SELECT * FROM edition_assignments WHERE user_id=$1', [joining])).rows.length, 1);
    assert.equal((await query('SELECT * FROM notifications WHERE user_id=$1', [joining])).rows.length, 1);
    assert.equal((await notificationFeed(joining, 'all')).notifications.length, 1);
    assert.equal((await notificationFeed(joining, { spaceId: space })).notifications.length, 0);
    await request(current, ack, 200, joining);
    await query('UPDATE workspace_members SET suspended_at=now() WHERE user_id=$1', [joining]);
    await request(current, undefined, 404, joining);
    await query('UPDATE workspace_members SET suspended_at=NULL WHERE user_id=$1 OR user_id=$2', [joining, paused]);
    await followUpProcedures();
    assert.equal(await count(), 3);
    assert.equal((await tasks(joining))[0].assignedAt, firstVisit[0].assignedAt);
    assert.ok((await tasks(joining))[0].acknowledgedAt);
    await query('DELETE FROM workspace_members WHERE user_id=$1', [joining]);
    await request(base, undefined, 404, joining);
    await query("INSERT INTO memberships(space_id,user_id,role) VALUES ($1,$2,'viewer')", [space, joining]);
    assert.equal((await tasks(joining))[0].assignedAt, firstVisit[0].assignedAt);
    assert.equal((await query('SELECT * FROM notifications WHERE user_id=$1', [joining])).rows.length, 1);
  });
  await t.test('one in-app reminder per open window, suppressing completed and replaced work', async () => {
    const stages = async () => (await notificationFeed(learner, 'all')).notifications
      .map(n => (n.payload as Record<string, unknown>).procedureStage).filter(Boolean);
    for (const [age, assess, expected] of [[23, true, null], [24, false, 'ack'], [24, true, 'immediate'],
      [48, true, 'practice'], [156, true, 'delayed'], [181, true, null]] as const) {
      const current = await release(age, assess);
      await followUpProcedures();
      await query('UPDATE notifications SET read=true');
      await request(base);
      assert.deepEqual(await stages(), expected ? [expected] : []);
      assert.equal((await notificationFeed(learner, { spaceId: space })).notifications.length, 0);
      if (expected === 'ack') {
        await request(current, ack);
        assert.deepEqual(await stages(), []);
      }
    }
    assert.equal((await query('SELECT * FROM mobile_delivery')).rows.length, 0);
    await query("INSERT INTO notifications(space_id,user_id,type) VALUES ($1,$2,'comment')", [space, learner]);
    assert.equal((await query('SELECT * FROM mobile_delivery')).rows.length, 1);
  });
  await t.test('practice focuses on missed questions and repeated errors without changing evidence', async () => {
    const second = { ...first, question: 'Still in transit?' };
    const route = await release(48, true, false, { immediate: [first, second], delayed: [later] });
    const id = route.split('/').at(-1);
    await query(`INSERT INTO procedure_responses VALUES ($1,$2,'immediate',ARRAY[1,0],1,now()-interval '47 hours')`,
      [id, learner]);
    const open = (await request(route, ack)).task;
    assert.equal(open.form.focused, true);
    assert.deepEqual(open.form.items.map(i => i.question), [second.question]);
    assert.doesNotMatch(JSON.stringify(open), /answerIndex|retryOptions|explanation|Missing scan/);
    await request(route, { stage: 'practice', answers: [1, 0] }, 409);
    const review = (await request(route, { stage: 'practice', answers: [0] })).task;
    assert.deepEqual(review.feedback.items[0].retryOptions, first.options);
    await request(route, { stage: 'practice', answers: [1] }, 409);
    assert.equal((await request(route)).task.checks[0].correct, 1);
    assert.deepEqual((await request(route + '/report', undefined, 200, owner)).report.checks[0].misses, [0, 1]);
    assert.doesNotMatch(JSON.stringify(review), /answerIndex|Missing scan/);
  });
  await query("UPDATE settings SET data='{}'");
  await request(base, undefined, 403);
  await query('DELETE FROM memberships WHERE user_id=$1', [learner]);
  await request(base, undefined, 404);
});
