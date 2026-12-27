import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import Fastify from 'fastify';
import { pool } from '../src/db.js';
import { signToken } from '../src/lib/tokens.js';
import { activityRoutes } from '../src/team/activity.js';

test('workspace activity uses UTC days for counts and streaks in a non-UTC database', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    SET TIME ZONE INTERVAL '-06:00' HOUR TO MINUTE;
    CREATE TABLE memberships (space_id uuid, user_id uuid, role text);
    CREATE TABLE activities (space_id uuid, type text, created_at timestamptz);
  `);
  t.mock.method(pool, 'query', (sql: string, args: unknown[]) => db.query(sql, args));
  const app = Fastify();
  t.after(() => app.close());
  await app.register(activityRoutes);
  const space = randomUUID(), user = randomUUID();
  const headers = { authorization: 'Bearer ' + signToken({ id: user, name: 'Sam', email: 'sam@example.test' }) };
  const midnight = new Date().setUTCHours(0, 0, 0, 0);
  const before = new Date(midnight - 1000).toISOString(), after = new Date(midnight).toISOString();
  await db.query("INSERT INTO memberships VALUES ($1, $2, 'viewer')", [space, user]);
  await db.query(`INSERT INTO activities VALUES
    ($1, 'page_created', $2), ($1, 'page_updated', $3), ($1, 'procedure_assigned', $3)`,
    [space, before, after]);
  const read = async () => (await app.inject({ url: `/spaces/${space}/activity/heatmap`, headers })).json();
  const day = (timestamp: string, events: number) => ({ date: timestamp.slice(0, 10), events });
  assert.deepEqual(await read(), {
    days: [day(before, 1), day(after, 1)], currentStreak: 2, longestStreak: 2,
  });
  await db.query("UPDATE memberships SET role = 'owner' WHERE user_id = $1", [user]);
  assert.deepEqual((await read()).days, [day(before, 1), day(after, 2)]);
});

test('activity exports respect both the event filter and membership visibility', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    CREATE TABLE memberships (space_id uuid, user_id uuid, role text);
    CREATE TABLE activities (space_id uuid, user_id uuid, type text, payload jsonb, created_at timestamptz DEFAULT now());
    CREATE TABLE users (id uuid PRIMARY KEY, name text, email text);
  `);
  t.mock.method(pool, 'query', (sql: string, args: unknown[]) => db.query(sql, args));
  const app = Fastify();
  t.after(() => app.close());
  await app.register(activityRoutes);
  const space = randomUUID(), user = randomUUID();
  const headers = { authorization: 'Bearer ' + signToken({ id: user, name: 'Sam', email: 'sam@example.test' }) };
  await db.query("INSERT INTO memberships VALUES ($1, $2, 'viewer')", [space, user]);
  await db.query("INSERT INTO users VALUES ($1, 'Sam', 'sam@example.test')", [user]);
  await db.query(`INSERT INTO activities (space_id, user_id, type) VALUES
    ($1, $2, 'comment'), ($1, $2, 'page_created'), ($1, $2, 'procedure_assigned')`, [space, user]);
  const events = async (filter = '') => {
    const res = await app.inject({ url: `/spaces/${space}/activity.csv${filter}`, headers });
    assert.equal(res.statusCode, 200);
    return res.body.split('\n').slice(1).map(row => row.split(',')[3]).sort();
  };
  assert.deepEqual(await events(), ['comment', 'page_created']);
  assert.deepEqual(await events('?type=comment'), ['comment']);
  assert.deepEqual(await events('?type=procedure_assigned'), []);
  await db.query("UPDATE memberships SET role = 'owner' WHERE user_id = $1", [user]);
  assert.deepEqual(await events('?type=procedure_assigned'), ['procedure_assigned']);
});
