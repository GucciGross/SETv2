import { one, q } from '../db.js';
import { defaults, localAvailable, localModels, localUrl, resolve } from '../intelligence/choices.js';
import { embedTexts } from '../llm/router.js';
import { conflict, writeTransaction } from '../pages/history.js';
import { library, ownerWhere, params, type Owner } from './service.js';

// This index cannot use workspace providers, fallback embeddings, a managed
// model or the shared corpus. A new model or chunk format requires new consent.
const model = localModels.embedding + '/720-80/1';
const settings = `memory_links l JOIN memberships m ON m.space_id=l.space_id AND m.user_id=l.user_id
  JOIN private_note_indexes k ON k.link_id=l.id`;
const active = `${ownerWhere} AND k.id=$3 AND k.model=$4 AND k.enabled`;
const live = `NOT (n.note_details->>'archived')::boolean`;
type State = { id: string; enabled: boolean; model: string };
const status = (row?: State | null) => ({
  available: localAvailable(),
  id: row?.id ?? null,
  enabled: !!row?.enabled && row.model === model,
  stored: !!row?.enabled,
});
export async function indexStatus(owner: Owner) {
  return status(await one<State>(`SELECT k.* FROM ${settings} WHERE ${ownerWhere}`, params(owner)));
}

export async function setIndex(owner: Owner, expected: string | null, enabled: boolean) {
  if (enabled && !localAvailable()) conflict('SET Local is unavailable. Search by text instead.', 409);
  return writeTransaction(async (db) => {
    const link = await library(db, owner);
    const {
      rows: [current],
    } = await db.query<State>('SELECT * FROM private_note_indexes WHERE link_id=$1 FOR UPDATE', [link]);
    if (current?.enabled === enabled && (!enabled || current.model === model)) return status(current);
    if ((current?.id ?? null) !== expected)
      conflict('Search settings changed. Reopen Notes and check the current setting.');
    // Keep a new generation even when disabled so a delayed request with an
    // old key cannot opt the person back in or refill a cleared index.
    if (current) await db.query('DELETE FROM private_note_indexes WHERE link_id=$1', [link]);
    const {
      rows: [created],
    } = await db.query<State>(
      `INSERT INTO private_note_indexes(link_id,model,enabled)
      VALUES ($1,$2,$3) RETURNING *`,
      [link, model, enabled],
    );
    return status(created);
  });
}

async function embed(space: string, inputs: string[]) {
  try {
    const local = await resolve(space, defaults);
    if (
      !local.localOnly ||
      local.provider.id !== 'local' ||
      local.provider.base_url !== localUrl ||
      local.provider.api_key
    )
      throw Error('Invalid local model');
    const { vectors, dim } = await embedTexts(local.provider, inputs);
    if (dim !== 384) throw Error('Unexpected vector size');
    return vectors;
  } catch {
    conflict('SET Local is unavailable. Your text search still works.', 503);
  }
}

async function assertIndex(owner: Owner, id: string) {
  if (
    !localAvailable() ||
    !(await one(`SELECT 1 FROM ${settings} WHERE ${active}`, [...params(owner), id, model]))
  )
    conflict('Local meaning search is off. Check your Notes search settings.', 409);
}

type Chunk = { source_key: string; revision: string; part: number; body: string };
const groups = new Map<string, Promise<{ more: boolean }>>();
export async function advance(owner: Owner, id: string) {
  await assertIndex(owner, id);
  const key = [owner.spaceId, owner.userId, id].join(':');
  const current = groups.get(key);
  if (current) return current;
  const work = batch(owner, id).finally(() => groups.delete(key));
  groups.set(key, work);
  return work;
}

async function batch(owner: Owner, id: string) {
  const args = [...params(owner), id, model];
  const chunks = await q<Chunk>(
    `SELECT n.source_key,n.history_id AS revision,p.part,
      left(n.title,140)||E'\n'||substr(n.markdown,p.part*720+1,800) AS body
    FROM ${settings} JOIN memory_link_pages n ON n.link_id=l.id
    CROSS JOIN LATERAL generate_series(0,greatest(0,(length(n.markdown)-1)/720)) AS p(part)
    WHERE ${active} AND ${live} AND NOT EXISTS
      (SELECT 1 FROM private_note_vectors v WHERE v.link_id=l.id AND v.source_key=n.source_key
        AND v.index_id=k.id AND v.revision=n.history_id AND v.part=p.part)
    ORDER BY p.part,n.updated_at DESC,n.page_id LIMIT 25`,
    args,
  );
  if (!chunks.length) return { more: false };
  const next = chunks.slice(0, 24);
  const vectors = await embed(
    owner.spaceId,
    next.map((c) => c.body),
  );
  // Recheck both consent and each source revision after inference, including
  // the race with trash, membership loss, edits and a concurrent opt-out.
  const values = next.map(({ source_key, revision, part }, i) => ({
    source_key,
    revision,
    part,
    embedding: vectors[i],
  }));
  await q(
    `WITH verified AS (
      SELECT l.id,k.id AS generation,n.source_key,n.history_id,v.part,v.embedding
      FROM ${settings} JOIN memory_link_pages n ON n.link_id=l.id
      JOIN jsonb_to_recordset($5::jsonb) AS v(source_key text,revision uuid,part int,embedding real[])
        ON v.source_key=n.source_key AND v.revision=n.history_id
      WHERE ${active} AND ${live} FOR SHARE OF k,n
    ) INSERT INTO private_note_vectors(link_id,index_id,source_key,revision,part,embedding)
      SELECT * FROM verified ON CONFLICT DO NOTHING`,
    [...args, JSON.stringify(values)],
  );
  await assertIndex(owner, id);
  return { more: chunks.length > next.length };
}

export async function meaning(owner: Owner, id: string, query: string) {
  await assertIndex(owner, id);
  const [vector] = await embed(owner.spaceId, [query]);
  const matches = await q(
    `WITH scored AS MATERIALIZED (
      SELECT n.page_id AS id,n.history_id AS revision,v.part,
        intelligence_cosine(to_jsonb(v.embedding),$5::jsonb) AS score
      FROM ${settings} JOIN memory_link_pages n ON n.link_id=l.id
      JOIN private_note_vectors v ON v.link_id=l.id AND v.index_id=k.id
        AND v.source_key=n.source_key AND v.revision=n.history_id
      WHERE ${active} AND ${live}
    ), ranked AS (
      SELECT DISTINCT ON (id) * FROM scored WHERE score>=0.32 ORDER BY id,score DESC,part
    )
    SELECT r.id,r.revision,r.part,substr(n.markdown,r.part*720+1,210) AS excerpt
      FROM ranked r JOIN memory_link_pages n ON n.page_id=r.id AND n.history_id=r.revision
      ORDER BY r.score DESC,r.id LIMIT 30`,
    [...params(owner), id, model, JSON.stringify(vector)],
  );
  return { matches };
}
