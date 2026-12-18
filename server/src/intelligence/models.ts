import { fingerprint, resolve, choiceSchema } from './choices.js';
export { fingerprint } from './choices.js';
import { one, q } from '../db.js';
import { getProvider, providerHeaders, embedTexts, type Provider } from '../llm/router.js';
import { spaceActive } from '../lib/cloud-access.js';

export async function models(space: string) {
  const settings = await one('SELECT * FROM intelligence_settings WHERE space_id=$1', [space]);
  if (!settings) return null;
  if (settings.choices) {
    try {
      const result = await resolve(space, choiceSchema.parse(settings.choices.selection));
      return result.signature === settings.choices.signature && result.stamp === settings.fingerprint
        ? result
        : null;
    } catch {
      return null;
    }
  }
  const provider = await getProvider(space);
  if (!provider || settings.fingerprint !== fingerprint(provider)) return null;
  return {
    provider,
    rankProvider: provider,
    chat: null,
    localOnly: false,
    reranker: settings.reranker as string,
    stamp: settings.fingerprint as string,
  };
}
export type Models = NonNullable<Awaited<ReturnType<typeof models>>>;
export async function rerank(m: Models, query: string, documents: string[]) {
  const p = m.rankProvider;
  if (!p) throw Error('No reranker selected');
  const response = await fetch(p.base_url.replace(/\/+$/, '') + '/rerank', {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(6000),
    headers: providerHeaders(p),
    body: JSON.stringify({ model: m.reranker, query, documents, top_n: documents.length }),
  });
  if (!response.ok) throw Error('Reranker unavailable');
  const rows = ((await response.json()) as any).results;
  if (!Array.isArray(rows) || rows.length !== documents.length) throw Error('Incomplete ranking');
  rows.sort((a, b) => a.index - b.index);
  if (rows.some((r, i) => r.index !== i || !Number.isFinite(r.relevance_score)))
    throw Error('Invalid ranking');
  return rows.map((r) => Math.min(1, Math.max(0, r.relevance_score))) as number[];
}

// Fixed windows give a stable citation offset even in long transcripts without punctuation.
export function windows(body: string) {
  const parts = [];
  for (let start = 0; start < Math.max(1, body.length); start += 1200) {
    parts.push({ start, text: body.slice(start, start + 1500) });
    if (start + 1500 >= body.length) break;
  }
  return parts;
}
export async function refresh(space: string) {
  if (!(await spaceActive(space))) return;
  const m = await models(space);
  if (!m?.provider.embed_model) return;
  await q(
    `DELETE FROM intelligence_vectors v WHERE v.space_id=$1 AND
 (fingerprint<>$2 OR NOT EXISTS(SELECT 1 FROM intelligence_documents d WHERE
 d.space_id=v.space_id AND d.kind=v.kind AND d.id=v.id AND d.revision=v.revision))`,
    [space, m.stamp],
  );
  const pending = await q(
    `SELECT d.* FROM intelligence_documents d LEFT JOIN intelligence_vectors v
 ON (v.space_id,v.kind,v.id)=(d.space_id,d.kind,d.id)
 WHERE d.space_id=$1 AND v.id IS NULL ORDER BY d.updated_at DESC,d.id LIMIT 12`,
    [space],
  );
  for (const d of pending) {
    const parts = windows(d.body || '');
    const vectors = [];
    for (let i = 0; i < parts.length; i += 16) {
      if ((await models(space))?.stamp !== m.stamp) return;
      const batch = parts.slice(i, i + 16);
      const out = await embedTexts(
        m.provider,
        batch.map((w) => d.title.slice(0, 300) + '\n' + w.text),
      );
      vectors.push(...out.vectors.map((v, j) => ({ v, start: batch[j].start })));
    }
    await q(
      `INSERT INTO intelligence_vectors(space_id,kind,id,revision,fingerprint,vectors)
   SELECT d.space_id,d.kind,d.id,d.revision,s.fingerprint,$6::jsonb FROM intelligence_documents d
   JOIN intelligence_settings s ON s.space_id=d.space_id AND s.fingerprint=$5
   WHERE d.space_id=$1 AND d.kind=$2 AND d.id=$3 AND d.revision=$4
   ON CONFLICT(space_id,kind,id) DO UPDATE SET revision=excluded.revision,fingerprint=excluded.fingerprint,vectors=excluded.vectors`,
      [space, d.kind, d.id, d.revision, m.stamp, JSON.stringify(vectors)],
    );
  }
  await q(
    'UPDATE intelligence_settings SET indexed_at=now(),failed_at=NULL,completed_records=completed_records+$3 WHERE space_id=$1 AND fingerprint=$2',
    [space, m.stamp, pending.length],
  );
}
export function worker() {
  let busy = false,
    closed = false;
  const timer = setInterval(async () => {
    if (busy || closed) return;
    busy = true;
    try {
      const spaces = await q(
        "SELECT space_id FROM intelligence_settings WHERE failed_at IS NULL OR failed_at<now()-interval '1 minute' ORDER BY indexed_at NULLS FIRST",
      );
      for (const s of spaces) {
        if (closed) break;
        await refresh(s.space_id).catch(() =>
          q('UPDATE intelligence_settings SET failed_at=now() WHERE space_id=$1', [s.space_id]),
        );
      }
    } catch {
      console.warn('[intelligence] index refresh deferred');
    } finally {
      busy = false;
    }
  }, 15000);
  timer.unref();
  return () => {
    closed = true;
    clearInterval(timer);
  };
}
