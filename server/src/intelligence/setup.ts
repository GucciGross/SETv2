import { z } from 'zod';
import { q } from '../db.js';
import { embedTexts, testProvider } from '../llm/router.js';
import { defaults, choiceSchema, resolve, localInfo } from './choices.js';
import { rerank } from './models.js';
import { ContentError } from '../learning/editions.js';

export const setupInput = z.union([z.object({ preset: z.literal('local') }).strict(), choiceSchema]);
export async function configure(space: string, raw: unknown, save: boolean) {
  const values = setupInput.parse(raw);
  const c = 'preset' in values ? { ...defaults } : values;
  if ('preset' in values) {
    const hardware = await localInfo();
    if (!hardware)
      throw new ContentError(
        503,
        'SET Local is starting or unavailable. Check the intelligence-local Docker service.',
      );
    if (hardware.recommendation === 'embedding') c.reranking = null;
  }
  const m = await resolve(space, c).catch(() => {
    throw new ContentError(
      400,
      'Select valid models in this workspace. Local-only mode requires bundled models.',
    );
  });
  let dimensions = 0;
  try {
    const out = await embedTexts(m.provider, ['Test workspace search', 'Test another phrase']);
    dimensions = out.dim;
  } catch {
    throw new ContentError(422, 'Embedding test failed. Check the embedding model and provider endpoint.');
  }
  if (m.reranker)
    try {
      await rerank(m, 'safety training', ['Safety training is required', 'Lunch menu']);
    } catch {
      throw new ContentError(422, 'Reranking test failed. Check the model and /rerank support.');
    }
  if (m.chat) {
    const check = await testProvider(m.chat, m.chat.chat_model);
    if (!check.ok) throw new ContentError(422, 'Chat model test failed. Check the selected model.');
  }
  if (save) {
    await q(
      `INSERT INTO intelligence_settings(space_id,fingerprint,reranker,choices)
 VALUES($1,$2,$3,$4) ON CONFLICT(space_id) DO UPDATE SET fingerprint=$2,reranker=$3,choices=$4,
 failed_at=NULL,started_at=now(),indexed_at=NULL,completed_records=0`,
      [space, m.stamp, m.reranker, JSON.stringify({ selection: c, signature: m.signature })],
    );
  }
  return {
    saved: save,
    dimensions,
    embedding: c.embedding.model,
    reranker: m.reranker || null,
    chat: m.chat?.chat_model || null,
    localOnly: c.localOnly,
  };
}
