import type { PoolClient } from 'pg';
import { z } from 'zod';
import { canvasTargets } from '../issues/sources.js';
import { fail, id, version } from '../operations/core.js';
import { binding, type Canvas, type Patch } from './model.js';

type Ref = z.output<typeof binding>;
type Link = Omit<Ref, 'revision' | 'releaseId'>;
type DB = Pick<PoolClient, 'query'>;
type Board = Canvas['board'];
const key = (x: Link) => x.slot + ':' + x.objectId;
const same = (x: Link | undefined, y: Link) => x?.sourceId === y.sourceId && x.kind === y.kind;

export function links(board: Board) {
  const out = new Map<string, Link>();
  const add = (link: Link) => out.set(key(link), link);
  for (const o of board.objects) {
    if (o.kind === 'page') add({ slot: 'card', objectId: o.id, kind: 'page', sourceId: o.pageId });
    if (o.resource) add({ slot: 'link', objectId: o.id, kind: o.resource.kind, sourceId: o.resource.id });
  }
  for (const f of board.frames)
    if (f.activityId) add({ slot: 'frame', objectId: f.id, kind: 'activity', sourceId: f.activityId });
  return out;
}

const identity = (x: Link) => x.kind + ':' + x.sourceId;
async function targets(db: DB, space: string, list: Link[]) {
  const mapped = new Map<string, Awaited<ReturnType<typeof canvasTargets>>[number]>();
  for (const kind of binding.shape.kind.options) {
    const ids = [...new Set(list.filter((r) => r.kind === kind).map((r) => r.sourceId))];
    for (const row of await canvasTargets(db, space, kind, ids)) mapped.set(kind + ':' + row.id, row);
  }
  return mapped;
}

export type Updates = { close: string[]; open: Ref[]; reviewed: string[] };
export async function planLinks(
  db: DB,
  space: string,
  current: Canvas,
  board: Board,
  confirmed: Patch['confirmSources'] = [],
  base = current.version,
): Promise<Updates> {
  const before = links(current.board),
    after = links(board);
  const close = new Set<string>(),
    open: Ref[] = [],
    reviewed: string[] = [];
  for (const [slot, old] of before) if (!same(after.get(slot), old)) close.add(slot);
  const checks = new Map<string, Ref>();
  for (const ref of confirmed) {
    const slot = key(ref);
    if (checks.has(slot) || !same(after.get(slot), ref))
      fail('Confirm each link once and match its object, source and link type.', 422);
    checks.set(slot, ref);
  }
  const fresh = [...after.values()].filter(
    (link) => checks.has(key(link)) || !same(before.get(key(link)), link),
  );
  const live = await targets(db, space, fresh);
  const previous = confirmed.length
    ? (
        await db.query(
          `SELECT object_id AS "objectId", slot, revision, release_id AS "releaseId", version
     FROM canvas_sources WHERE space_id=$1 AND until_version IS NULL`,
          [space],
        )
      ).rows
    : [];
  for (const link of fresh) {
    const slot = key(link),
      expected = checks.get(slot);
    const row = live.get(identity(link));
    if (!row) fail('Use a current page, shared issue or published activity in this workspace.', 422);
    const { revision, releaseId } = row;
    if (expected && (expected.revision !== revision || expected.releaseId !== releaseId))
      fail('The linked source changed. Open its current revision before confirming this link.');
    if (same(before.get(slot), link)) {
      const prior = previous.find((p) => key(p) === slot);
      if (prior && prior.revision === revision && prior.releaseId === releaseId) continue;
      if (prior && prior.version > base) fail('This link was reviewed elsewhere. Check the latest canvas.');
      close.add(slot);
      reviewed.push(link.objectId);
    }
    open.push({ ...link, revision, releaseId });
  }
  return { close: [...close], open, reviewed };
}

export async function recordLinks(db: DB, space: string, next: number, update: Updates) {
  if (update.close.length)
    await db.query(
      `UPDATE canvas_sources SET until_version=$2 WHERE space_id=$1 AND until_version IS NULL
     AND (slot||':'||object_id::text)=ANY($3::text[])`,
      [space, next, update.close],
    );
  if (update.open.length)
    await db.query(
      `INSERT INTO canvas_sources(space_id,version,object_id,slot,kind,source_id,revision,release_id)
     SELECT $1,$2,"objectId",slot,kind,"sourceId",revision,"releaseId"
     FROM jsonb_to_recordset($3::jsonb)
       AS x("objectId" uuid,slot text,kind text,"sourceId" uuid,revision text,"releaseId" uuid)`,
      [space, next, JSON.stringify(update.open)],
    );
}

export const lookup = z.strictObject({ version, kind: binding.shape.kind, objectId: id.optional() });
const pin = z.strictObject({ revision: binding.shape.revision, releaseId: id.nullable() });
export const inspected = z.strictObject({
  version,
  sources: z.array(
    binding.omit({ revision: true, releaseId: true }).extend({
      status: z.enum(['current', 'changed', 'unavailable', 'unrecorded']),
      recorded: pin
        .extend({
          version,
          userId: id.nullable(),
          agentId: id.nullable(),
          createdAt: z.string().datetime({ offset: true }),
        })
        .nullable(),
      latest: pin.extend({ title: z.string(), url: z.string() }).nullable(),
    }),
  ),
});

// A board has at most 500 cards, 500 object links and 100 frames. Inspect a
// whole kind in one call so presentation mode needs no per-object requests.
export async function inspectLinks(db: DB, space: string, input: z.output<typeof lookup>, board: Board) {
  const items = [...links(board).values()].filter(
    (r) => r.kind === input.kind && (!input.objectId || input.objectId === r.objectId),
  );
  if (!items.length) return { version: input.version, sources: [] };
  const { rows } = await db.query(
    `SELECT r.object_id AS "objectId",r.slot,r.source_id AS "sourceId",r.kind,
       r.revision,r.release_id AS "releaseId",r.version,v.user_id AS "userId",v.agent_id AS "agentId",
       v.created_at AS "createdAt"
     FROM canvas_sources r JOIN canvas_versions v USING(space_id,version)
     WHERE r.space_id=$1 AND r.version<=$2 AND (r.until_version IS NULL OR r.until_version>$2)
       AND r.kind=$3 AND ($4::uuid IS NULL OR r.object_id=$4)`,
    [space, input.version, input.kind, input.objectId],
  );
  const pins = new Map(rows.map((row) => [key(row), row]));
  const available = await targets(db, space, items);
  const sources = items.map((link) => {
    const row = pins.get(key(link));
    const recorded =
      row && same(row, link)
        ? {
            version: row.version,
            revision: row.revision,
            releaseId: row.releaseId,
            userId: row.userId,
            agentId: row.agentId,
            createdAt: row.createdAt,
          }
        : null;
    const current = available.get(identity(link));
    const latest = current
      ? {
          revision: current.revision,
          releaseId: current.releaseId,
          title: current.title,
          url: current.url,
        }
      : null;
    const status = !latest
      ? 'unavailable'
      : !recorded
        ? 'unrecorded'
        : latest.revision === recorded.revision && latest.releaseId === recorded.releaseId
          ? 'current'
          : 'changed';
    return { ...link, recorded, latest, status };
  });
  return { version: input.version, sources };
}
