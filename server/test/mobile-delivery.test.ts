import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { pool } from '../src/db.js';
import { deliver } from '../src/team/mobile.js';

test('mobile delivery rechecks access on retry and retires only the rejected device', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  t.mock.method(pool, 'query', (sql, args) => db.query(sql, args));
  const sql = (file: string) => readFileSync('sql/' + file + '.sql', 'utf8');
  const team = sql('005_team');
  const procedures = sql('140_procedure_followups');
  await db.exec(`
    CREATE TABLE spaces(id uuid PRIMARY KEY);
    CREATE TABLE users(id uuid PRIMARY KEY);
    CREATE TABLE memberships(space_id uuid, user_id uuid, role text, custom_roles uuid[], overrides jsonb);
    CREATE TABLE workspace_access(space_id uuid, defaults jsonb, roles jsonb);
    ${team.slice(team.indexOf('CREATE TABLE IF NOT EXISTS notifications'), team.indexOf('CREATE TABLE IF NOT EXISTS comments'))}
    ${sql('125_mobile')}
    ${sql('135_member_lifecycle')}
    ${procedures.slice(procedures.indexOf('CREATE OR REPLACE FUNCTION queue_mobile_notice'))}
  `);
  const space = randomUUID(), user = randomUUID();
  await db.query('INSERT INTO spaces VALUES($1)', [space]);
  await db.query('INSERT INTO users VALUES($1)', [user]);
  await db.query("INSERT INTO memberships(space_id,user_id,role) VALUES($1,$2,'viewer')", [space, user]);
  await db.query("INSERT INTO mobile_devices(token,user_id) VALUES('old',$1),('current',$1)", [user]);
  await db.query(`INSERT INTO notifications(user_id,space_id,type,payload) VALUES
    ($1,$2,'assigned','{"title":"Unpublished draft"}'),
    ($1,$2,'assigned','{"releaseId":"private"}'),
    ($1,$2,'procedure_review','{}')`, [user, space]);
  const pending = async () => (await db.query('SELECT token,attempts FROM mobile_delivery ORDER BY token')).rows;
  const calls: string[][] = [];
  const send: typeof fetch = async (_, init) => {
    const body = JSON.parse(String(init?.body));
    const tokens = body.map(row => row.to);
    assert.deepEqual(body, tokens.map(to => ({ to, title: 'SET', body: 'You have a new workspace notification.' })));
    calls.push(tokens.sort());
    if (calls.length === 1) return new Response(null, { status: 503 });
    return Response.json({ data: body.map(row => row.to === 'old'
      ? { status: 'error', details: { error: 'DeviceNotRegistered' } }
      : { status: 'ok' }) });
  };
  await deliver(send);
  assert.deepEqual(await pending(), [{ token: 'current', attempts: 1 }, { token: 'old', attempts: 1 }]);
  await deliver(send);
  await db.exec('UPDATE mobile_delivery SET retry_at=now(); UPDATE workspace_members SET suspended_at=now()');
  await deliver(send);
  assert.deepEqual(calls, [['current', 'old']]);
  await db.exec('UPDATE workspace_members SET suspended_at=NULL');
  await deliver(send);
  assert.deepEqual(calls, [['current', 'old'], ['current', 'old']]);
  assert.deepEqual(await pending(), []);
  assert.deepEqual((await db.query('SELECT token FROM mobile_devices')).rows, [{ token: 'current' }]);
});
