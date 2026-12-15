import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { one, pool, q } from '../db.js';
import { activeSpaceSql } from '../lib/cloud-access.js';

const kind = z.enum(['course.published', 'lesson.completed']);
const target = z.object({
  spaceId: z.string().uuid(), url: z.string().url().max(2048),
  types: z.array(kind).min(1).max(2), secret: z.string().regex(/^[0-9a-f]{64}$/),
}).strict();

// The operator's private config is the allowlist. No URL is taken from an
// event, workspace setting, public request or database row.
export function destination(raw: unknown, disposable = false) {
  const config = target.parse(raw);
  const url = new URL(config.url);
  const fixture = disposable && /^http:\/\/127\.0\.0\.1:\d+\//.test(config.url)
    && url.hostname === '127.0.0.1';
  if ((!fixture && url.protocol !== 'https:') || url.username || url.password || url.hash || url.search ||
    /[\s\\]/.test(config.url) || new Set(config.types).size !== config.types.length) {
    throw new Error('Expected an exact approved HTTPS destination and unique event types.');
  }
  const binding = createHmac('sha256', config.secret).update(JSON.stringify([
    config.spaceId, url.href, config.types.sort(),
  ])).digest('hex');
  return { ...config, url: url.href, binding };
}
type Target = ReturnType<typeof destination>;

export function signature(secret: string, timestamp: string, body: string) {
  return 'v1=' + createHmac('sha256', secret).update(timestamp + '.' + body).digest('hex');
}

// Receiver example. Validate the raw bytes before parsing, then accept only
// this configured workspace and types. Persist event.id to deduplicate.
export function verify(t: Target, timestamp: string, provided: string, body: string) {
  if (!/^\d{10}$/.test(timestamp) || Math.abs(Date.now() / 1000 - Number(timestamp)) > 300 ||
    !/^v1=[0-9a-f]{64}$/.test(provided) ||
    !timingSafeEqual(Buffer.from(provided), Buffer.from(signature(t.secret, timestamp, body)))) {
    throw new Error('Invalid signature or timestamp');
  }
  const event = JSON.parse(body);
  if (event.version !== 1 || event.spaceId !== t.spaceId || !t.types.includes(event.type) ||
      !z.string().uuid().safeParse(event.id).success) throw new Error('Unexpected event');
  return event;
}

export async function enroll(t: Target) {
  const inserted = await one(`INSERT INTO edition_event_subscriptions (space_id, binding, types)
    VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING enrolled_at`, [t.spaceId, t.binding, t.types]);
  if (!inserted) throw new Error('Workspace already enrolled');
  return inserted;
}
export async function remove(t: Target) {
  return one('DELETE FROM edition_event_subscriptions WHERE space_id = $1 AND binding = $2 RETURNING space_id',
    [t.spaceId, t.binding]);
}

export async function history(t: Target) {
  return q(`SELECT id, event_type, state, attempts, due_at, replayed_at, history FROM edition_events
    WHERE space_id = $1 AND binding = $2 ORDER BY occurred_at DESC LIMIT 100`, [t.spaceId, t.binding]);
}

export async function replay(t: Target, id: string) {
  return one(`UPDATE edition_events SET state = 'pending', due_at = now(), replayed_at = now()
    WHERE space_id = $1 AND binding = $2 AND id = $3 AND state = 'dead' AND replayed_at IS NULL
    RETURNING id`, [t.spaceId, t.binding, z.string().uuid().parse(id)]);
}

// A short transaction locks only a single outbox row during the bounded
// request. A crash after arrival can redeliver the same stable event ID.
async function sendNext(t: Target) {
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    const { rows: [row] } = await db.query(`SELECT id, event_type, edition_id, path_id, edition_number, occurred_at, attempts
      FROM edition_events WHERE space_id = $1 AND binding = $2 AND event_type = ANY($3)
        AND state = 'pending' AND due_at <= now() AND ${activeSpaceSql('space_id')}
      ORDER BY due_at, id LIMIT 1 FOR UPDATE SKIP LOCKED`, [t.spaceId, t.binding, t.types]);
    if (!row) {
      await db.query('COMMIT');
      return null;
    }
    const body = JSON.stringify({
      version: 1, id: row.id, type: row.event_type, occurredAt: row.occurred_at, spaceId: t.spaceId,
      pathId: row.path_id, editionId: row.edition_id, editionNumber: row.edition_number,
    });
    const timestamp = String(Math.floor(Date.now() / 1000));
    let status = 0;
    try {
      const response = await fetch(t.url, {
        method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(5000), body,
        headers: { 'content-type': 'application/json', 'x-set-timestamp': timestamp,
          'x-set-signature': signature(t.secret, timestamp, body), 'idempotency-key': row.id },
      });
      status = response.status;
      void response.body?.cancel().catch(() => {});
    } catch { /* Store only status 0. Network errors may contain sensitive URLs. */ }
    const attempt = row.attempts + 1;
    const state = status >= 200 && status < 300 ? 'sent' : attempt % 4 === 0 ? 'dead' : 'pending';
    const delay = 60 * 2 ** (row.attempts % 4);
    await db.query(`UPDATE edition_events SET state = $2, attempts = attempts + 1,
        due_at = now() + $3 * interval '1 second',
        history = history || jsonb_build_array(jsonb_build_object('at', clock_timestamp(), 'status', $4::int))
      WHERE id = $1`, [row.id, state, delay, status]);
    await db.query('COMMIT');
    return { id: row.id, status, state };
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally { db.release(); }
}

export async function drain(t: Target) {
  const active = await one('SELECT 1 FROM edition_event_subscriptions WHERE space_id = $1 AND binding = $2',
    [t.spaceId, t.binding]);
  if (!active) throw new Error('No matching enrollment');
  const batch = [];
  for (let i = 0; i < 20; i++) {
    const result = await sendNext(t);
    if (!result) break;
    batch.push(result);
  }
  return batch;
}
