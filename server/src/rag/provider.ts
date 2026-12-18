import { models, rerank } from '../intelligence/models.js';
import { inspect, rank } from '../intelligence/evidence.js';
import { one, q } from '../db.js';
import { config } from '../config.js';
import { hybridSearch, type SearchHit } from './search.js';

/**
 * Retrieval provider abstraction.
 * - `builtin`: SET's own engine (Postgres FTS + embeddings fused with RRF).
 * - `ragflow`: route retrieval through a RAGFlow instance (deep document
 *   understanding, layout-aware chunks) when RAGFLOW_URL is configured.
 * Selection is automatic: ragflow is used for notebooks that have a RAGFlow
 * dataset bound; everything else falls back to the builtin engine.
 */
type Scope = { spaceId: string; provider: import('../llm/router.js').Provider | null };
export interface RetrievalProvider {
  name: string;
  retrieve(notebookId: string, query: string, limit: number, scope?: Scope): Promise<SearchHit[]>;
}

export const builtinProvider: RetrievalProvider = {
  name: 'builtin',
  async retrieve(notebookId, query, limit, scope) {
    const { getProvider } = await import('../llm/router.js');
    const space = scope
      ? { space_id: scope.spaceId }
      : await one<{ space_id: string }>(`SELECT space_id FROM notebooks WHERE id = $1`, [notebookId]);
    const provider = scope ? scope.provider : space ? await getProvider(space.space_id) : null;
    if (!space) return [];
    const hits = await hybridSearch(notebookId, query, provider, Math.max(limit, 20),space.space_id);
    if (!hits.length) return [];
    const m = await models(space.space_id);
    const details = await q(
      `SELECT d.id,d.updated_at,d.revision,
       (SELECT decision FROM intelligence_reviews r JOIN memberships m ON m.user_id=r.reviewer AND m.space_id=r.space_id
        WHERE r.space_id=d.space_id AND r.kind=d.kind AND r.id=d.id AND r.revision=d.revision
        AND r.authority AND m.role='owner' ORDER BY reviewed_at DESC LIMIT 1) decision
       FROM intelligence_documents d WHERE d.space_id=$1 AND kind='source' AND id=ANY($2::uuid[])`,
      [space.space_id, hits.map((h) => h.chunkId)],
    );
    const info = new Map(details.map((d) => [d.id, d]));
    const byId = new Map(hits.map((h) => [h.chunkId, h]));
    const candidates = rank(
      query,
      hits.flatMap((h) => {
        const d = info.get(h.chunkId);
        if (!d || d.decision === 'superseded') return [];
        return [
          {
            kind: 'source',
            id: h.chunkId,
            parent_id: h.sourceId,
            title: h.sourceName,
            excerpt: h.content,
            updated_at: d.updated_at,
            locator: h.pageLabel || '',
            revision: d.revision,
            verified: d.decision === 'verified',
            superseded: false,
            links: 0,
            feedback: 0,
            semantic: (m||provider?.embed_model) ? h.vectorScore : 0,
            keyword: h.keywordScore,
          },
        ];
      }),
    );

    if (m?.reranker && candidates.length) {
      const scores = await rerank(
        m,
        query,
        candidates.map((c) => c.excerpt.slice(0, 1500)),
      ).catch(() => null);
      if (scores) candidates.forEach((c, i) => (c.score += scores[i] * 0.45));
    }
    for (const c of candidates) c.score += byId.get(c.id)!.score * 4;
    const top = candidates.sort((a, b) => b.score - a.score).slice(0, limit);
    const evidence = inspect(top);
    return top.map((c) => ({ ...byId.get(c.id)!, score: c.score, evidence }));
  },
};

export const ragflowProvider: RetrievalProvider = {
  name: 'ragflow',
  async retrieve(notebookId, query, limit) {
    const nb = await one<any>(`SELECT ragflow_dataset_id FROM notebooks WHERE id = $1`, [notebookId]);
    if (!nb?.ragflow_dataset_id) {
      return builtinProvider.retrieve(notebookId, query, limit); // not bound — graceful fallback
    }
    const privacy=await one(`SELECT 1 FROM intelligence_settings s JOIN notebooks n ON n.space_id=s.space_id
      WHERE n.id=$1 AND s.choices->'selection'->>'localOnly'='true'`,[notebookId]);
    if(privacy)return builtinProvider.retrieve(notebookId,query,limit);
    const res = await fetch(`${(config.ragflowUrl ?? '').replace(/\/$/, '')}/api/v1/retrieval`, {
      method: 'POST',
      redirect: 'error',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${config.ragflowApiKey}`,
      },
      body: JSON.stringify({
        question: query,
        dataset_ids: [nb.ragflow_dataset_id],
        top_k: limit,
        page_size: limit,
      }),
      signal: AbortSignal.timeout(30000),
    });
    if (!res.ok) {
      // degrade rather than fail the chat
      return builtinProvider.retrieve(notebookId, query, limit);
    }
    const json: any = await res.json();
    const chunks: any[] = json?.data?.chunks ?? [];
    return chunks.map((c) => ({
      chunkId: String(c.chunk_id ?? c.id ?? Math.random()),
      sourceId: String(c.document_id ?? c.doc_id ?? 'ragflow'),
      sourceName: c.document_keyword ?? 'RAGFlow source',
      heading: c.highlight
        ? String(c.highlight)
            .replace(/<[^>]+>/g, '')
            .slice(0, 80)
        : '',
      content: c.content ?? c.content_with_weight ?? '',
      pageLabel: c.page ?? null,
      score: c.similarity ?? 0,
      vectorScore: c.vector_similarity ?? 0,
      keywordScore: c.term_similarity ?? 0,
    }));
  },
};

export async function retrieve(
  notebookId: string,
  query: string,
  limit = 8,
  scope?: Scope,
): Promise<SearchHit[]> {
  if (config.ragflowUrl && config.ragflowApiKey) {
    return ragflowProvider
      .retrieve(notebookId, query, limit)
      .catch(() => builtinProvider.retrieve(notebookId, query, limit, scope));
  }
  return builtinProvider.retrieve(notebookId, query, limit, scope);
}
