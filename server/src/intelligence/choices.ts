import { z } from 'zod';
import { createHash } from 'node:crypto';
import { managedUrl,getProvider, type Provider } from '../llm/router.js';
import { isCloud } from '../lib/cloud-access.js';
import { one, q } from '../db.js';

export const localUrl = 'http://intelligence-local:8080/v1';
export const localAvailable = () => !isCloud() && process.env.SET_LOCAL_INTELLIGENCE === '1';
export const localModels = { embedding: 'all-MiniLM-L6-v2', reranking: 'ms-marco-MiniLM-L-6-v2' };
const selector = z
  .object({
    provider: z.union([z.literal('local'), z.string().uuid()]),
    model: z.string().trim().min(1).max(160),
  })
  .strict();
export const choiceSchema = z
  .object({
    embedding: selector,
    reranking: selector.nullable(),
    chat: selector.nullable(),
    localOnly: z.boolean(),
    pricePerMillion: z.number().finite().min(0).max(100000).nullable().default(null),
  })
  .strict();
export type Choices = z.infer<typeof choiceSchema>;
export const defaults: Choices = {
  embedding: { provider: 'local', model: localModels.embedding },
  reranking: { provider: 'local', model: localModels.reranking },
  chat: null,
  localOnly: true,
  pricePerMillion: 0,
};
export const fingerprint = (p: Provider) =>
  createHash('sha256')
    .update(JSON.stringify([p.id, p.base_url, p.embed_model]))
    .digest('hex');
export async function resolve(space: string, c: Choices) {
  async function pick(role: 'embedding' | 'reranking' | 'chat') {
    const s = c[role];
    if (!s) return null;
    if (s.provider === 'local') {
      if (!localAvailable() || role === 'chat' || s.model !== localModels[role])
        throw Error('Unavailable local model');
      return {
        id: 'local',
        space_id: space,
        name: 'SET Local',
        base_url: localUrl,
        chat_model: null,
        embed_model: role === 'embedding' ? s.model : null,
        is_default: false,
        api_key: null,
      } satisfies Provider;
    }
    if (c.localOnly) throw Error('Local mode requires bundled models');
    const p = await getProvider(space, s.provider);
    if (!p) throw Error('Provider unavailable');
    return {
      ...p,
      chat_model: role === 'chat' ? s.model : null,
      embed_model: role === 'embedding' ? s.model : null,
    };
  }
  const [provider, rankProvider, chat] = await Promise.all([
    pick('embedding'),
    pick('reranking'),
    pick('chat'),
  ]);
  if (!provider) throw Error('Choose an embedding model');
  const stamp = fingerprint(provider);
  const signature = createHash('sha256')
    .update(JSON.stringify([c, provider.base_url, rankProvider?.base_url, chat?.base_url]))
    .digest('hex');
  return {
    provider,
    stamp,
    rankProvider,
    reranker: c.reranking?.model || '',
    chat,
    signature,
    localOnly: c.localOnly,
  };
}
export async function localInfo() {
  if (!localAvailable()) return null;
  try {
    const r = await fetch(localUrl + '/models', { redirect: 'error', signal: AbortSignal.timeout(3000) });
    if (!r.ok) return null;
    const data: any = await r.json();
    return {
      cpu: data.cpu,
      memoryMiB: data.memoryMiB,
      models: localModels,
      recommendation: data.cpu < 2 || (data.memoryMiB && data.memoryMiB < 768) ? 'embedding' : 'both',
    };
  } catch {
    return null;
  }
}
export async function catalog(space: string) {
  const providers = await q(
    'SELECT id,name,chat_model,embed_model,is_default FROM providers WHERE space_id=$1 ORDER BY is_default DESC,created_at',
    [space],
  );
  const row = await one('SELECT choices FROM intelligence_settings WHERE space_id=$1', [space]);
  const estimate = await one(
    "SELECT coalesce(sum(ceil((length(title)+length(coalesce(body,'')))*1.25/4)),0)::bigint::text tokens FROM intelligence_documents WHERE space_id=$1",
    [space],
  );
  return {
    providers,
    local: await localInfo(),
    choices: row?.choices?.selection ?? null,
    estimatedTokens: Number(estimate.tokens),
    gatewayEnabled:!!managedUrl(),
    managedEmbeddingModel: isCloud() ? process.env.GATEWAY_EMBED_MODEL || null : null,
  };
}
