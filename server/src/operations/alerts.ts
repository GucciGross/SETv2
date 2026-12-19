import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { one, q } from '../db.js';
import { getRole } from '../lib/http.js';
import { rank, inspect } from '../intelligence/evidence.js';
import { actor, hash, operation, checkAgent, tx, id, type Ctx } from './core.js';
import { scheduledRules } from './training.js';
import { followUpProcedures } from '../learning/followups.js';
import { inbox } from './work.js';
export const opsUri = 'set://operations';
export async function opsStamp(space: string, user: string, agent: string) {
  const row = await one(
    `SELECT
 (SELECT max(updated_at) FROM agent_work WHERE space_id=$1 AND ((recipient=$2 AND agent=$3) OR (sponsor=$2 AND creator=$3))) modified,
 (SELECT max(id) FROM agent_alerts WHERE space_id=$1 AND sponsor=$2 AND agent=$3 AND seen IS NULL) alert,
 (SELECT count(*) FROM agent_work WHERE space_id=$1 AND recipient=$2 AND agent=$3 AND due_at<now() AND state IN ('pending','running','accepted')) overdue`,
    [space, user, agent],
  );
  return hash(row);
}
const params = (c: Ctx) => [c.spaceId, c.userId, actor(c)?.id ?? null];
const mine = 'space_id=$1 AND sponsor=$2 AND agent IS NOT DISTINCT FROM $3::uuid';
async function runWatch(w: any) {
  const rows = await q(
    `SELECT kind,id,parent_id,title,left(body,1600) excerpt,revision,updated_at,locator,false verified,false superseded,
 0 links,0 feedback,0 semantic,1 keyword FROM intelligence_documents WHERE space_id=$1 AND kind='page'
 AND to_tsvector('english',left(title||' '||body,50000)) @@ plainto_tsquery('english',$2) ORDER BY updated_at DESC,id LIMIT 25`,
    [w.space_id, w.query],
  );
  const hits = rank(w.query, rows).map((r, i) => ({ ...r, marker: i + 1 }));
  const fingerprint = hash(rows.map((r) => [r.id, r.revision]));
  if (w.fingerprint === fingerprint) return;
  const conflict = inspect(hits).confidence === 'conflicting';
  await tx(async (db) => {
    const changed = await db.query('UPDATE agent_watches SET fingerprint=$2 WHERE id=$1 AND fingerprint=$3', [
      w.id,
      fingerprint,
      w.fingerprint,
    ]);
    if (changed.rowCount)
      await db.query(
        `INSERT INTO agent_alerts(space_id,sponsor,agent,category,summary,reference) VALUES($1,$2,$3,$4,$5,$6)`,
        [
          w.space_id,
          w.sponsor,
          w.agent,
          conflict ? 'conflict' : 'knowledge',
          (conflict ? 'Possible conflict · ' : 'Knowledge check · ') +
            w.query +
            ' · ' +
            rows.length +
            ' matches',
          w.id,
        ],
      );
  });
}
export async function tick() {
  await q("DELETE FROM slack_nonces WHERE created_at<now()-interval '5 minutes'");
  await q(
    "UPDATE agent_work SET state='expired',updated_at=now(),version=version+1 WHERE kind='approval' AND state='pending' AND due_at<=now()",
  );
  await followUpProcedures().catch(() => console.warn('Procedure follow-up deferred'));
  await scheduledRules();
  for (const w of await q('SELECT * FROM agent_watches')) {
    try {
      const role = await getRole(w.sponsor, w.space_id);
      if (!role || role === 'viewer') continue;
      if (w.agent)
        await checkAgent(
          { role, spaceId: w.space_id, userId: w.sponsor },
          w.agent,
          undefined,
          'watch_knowledge',
        );
      await runWatch(w);
    } catch (e) {
      if (!(e as any)?.status) console.warn('Watch deferred', w.id);
    }
  }
}
export function schedule(app: FastifyInstance) {
  let timer: ReturnType<typeof setInterval> | undefined,
    busy = false;
  app.addHook('onListen', async () => {
    timer = setInterval(async () => {
      if (busy) return;
      busy = true;
      try {
        await tick();
      } catch {
        app.log.warn('Agent maintenance deferred');
      } finally {
        busy = false;
      }
    }, 60000);
    timer.unref();
  });
  app.addHook('onClose', async () => clearInterval(timer));
}
export const alertTools = [
  operation(
    'watch_knowledge',
    'Monitor changes and possible conflicts in shared pages every minute',
    'write',
    { query: z.string().trim().min(2).max(150) },
    async (a, c) => {
      const r = await one(
        `INSERT INTO agent_watches(space_id,sponsor,agent,query) VALUES($1,$2,$3,$4)
 ON CONFLICT(space_id,sponsor,agent,query) DO UPDATE SET query=excluded.query RETURNING *`,
        [...params(c), a.query],
      );
      await runWatch(r);
      return { id: r.id };
    },
  ),
  operation('unwatch_knowledge', 'Stop monitoring a query', 'write', { id }, async (a, c) => ({
    removed: !!(await one('DELETE FROM agent_watches WHERE ' + mine + ' AND id=$4 RETURNING id', [
      ...params(c),
      a.id,
    ])),
  })),
  operation(
    'get_agent_updates',
    'Read pending training and knowledge alerts, active watches and work',
    'read',
    {},
    async (_, c) => ({
      inbox: await inbox(c),
      watches: await q('SELECT id,query FROM agent_watches WHERE ' + mine, params(c)),
      alerts: await q(
        'SELECT id,category,summary,reference,created_at FROM agent_alerts WHERE ' +
          mine +
          ' AND seen IS NULL ORDER BY id LIMIT 100',
        params(c),
      ),
    }),
  ),
  operation(
    'acknowledge_agent_alerts',
    'Mark delivered alerts read by exact ID',
    'write',
    {
      ids: z
        .array(z.string().regex(/^[0-9]{1,18}$/))
        .min(1)
        .max(100),
    },
    async (a, c) => ({
      count: (
        await q(
          'UPDATE agent_alerts SET seen=now() WHERE ' +
            mine +
            ' AND id=ANY($4::bigint[]) AND seen IS NULL RETURNING id',
          [...params(c), a.ids],
        )
      ).length,
    }),
  ),
];
