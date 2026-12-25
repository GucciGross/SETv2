export type Call = <T>(path: string, body?: unknown) => Promise<T>;
export type Source = {
  id: string;
  marker: number;
  title: string;
  kind: string;
  revision: string;
  excerpt: string;
  locator: string;
  updatedAt: string;
  verified: boolean;
  superseded?: boolean;
  releaseId?: string | null;
  reasons: string[];
};
type Flag = { left: number; right: number; type: string; reason: string };
type Evidence = {
  confidence: string;
  confidencePercentage: number;
  confidenceBasis: string;
  flags: Flag[];
  distinctRelevantSources?: number;
};
type Common = { semantic: boolean; reranked: boolean; degraded: boolean };
export type Answer = Common &
  Evidence & {
    answer: string;
    mode: string;
    latencyMs: number;
    indexingPercentage: number;
    sources: Source[];
  };
export type Search = Common & {
  hits: (Omit<Source, 'updatedAt'> & { updated_at: string })[];
  ms: number;
  evidence: Evidence;
};
export type IndexInfo = {
  owner: boolean;
  enabled: boolean;
  fullAccess: boolean;
  verifySources?: boolean;
  state: {
    status: string;
    total: number;
    indexed: number;
    remaining: number;
    indexingPercentage: number;
    estimatedSecondsRemaining: number | null;
    lastIndexedAt: string | null;
    localOnly: boolean;
    embeddingModel: string | null;
    rerankingModel: string | null;
    chatModel: string | null;
    estimatedIndexCostUsd: number | null;
    estimatedTokens: number;
    stale: number;
    failed: boolean;
  };
  metrics?: { searches: number; gaps: number; conflicts: number; latency: number; reranked: number };
};
export type Finding = {
  id: string;
  title: string;
  compare?: string;
  compare_title?: string;
  reason: string;
  updated_at: string;
  revision: string;
};
export type Queue = { findings: Finding[]; more: boolean; guidance: string };
export type PickModel = { provider: string; model: string };
export type Role = 'embedding' | 'reranking' | 'chat';
export type Choices = {
  embedding: PickModel;
  reranking: PickModel | null;
  chat: PickModel | null;
  localOnly: boolean;
  pricePerMillion: number | null;
};
export type Catalog = {
  providers: { name: string; id: string; embed_model?: string; chat_model?: string }[];
  choices: Choices | null;
  estimatedTokens: number;
  local: null | {
    cpu: number;
    memoryMiB: number | null;
    models: { embedding: string; reranking: string };
    recommendation: string;
  };
  gatewayEnabled: boolean;
  managedEmbeddingModel?: string;
};
export const empty: Choices = {
  embedding: { provider: '', model: '' },
  reranking: null,
  chat: null,
  localOnly: false,
  pricePerMillion: null,
};
export function defaults(c: Catalog): Choices {
  if (c.local)
    return {
      ...empty,
      localOnly: true,
      pricePerMillion: 0,
      embedding: { provider: 'local', model: c.local.models.embedding },
      reranking:
        c.local.recommendation === 'both' ? { provider: 'local', model: c.local.models.reranking } : null,
    };
  const provider = c.providers.find((p) => p.embed_model);
  return provider ? { ...empty, embedding: { provider: provider.id, model: provider.embed_model! } } : empty;
}
export function choose(c: Catalog, config: Choices, role: Role, id: string): Choices {
  const p = c.providers.find((v) => v.id === id);
  const model =
    id === 'local' && role !== 'chat'
      ? c.local?.models[role]
      : role === 'embedding'
        ? p?.embed_model || (p?.name === 'SET Cloud (managed)' ? c.managedEmbeddingModel : '')
        : role === 'chat'
          ? p?.chat_model
          : '';
  if (config.localOnly && id && id !== 'local')
    throw Error('Turn off local-only mode to use another provider.');
  if (id === 'local' && role === 'chat') throw Error('Local answers quote the source.');
  return {
    ...config,
    [role]: id || role === 'embedding' ? { provider: id, model: model || '' } : null,
    ...(role === 'embedding' ? { pricePerMillion: id === 'local' ? 0 : null } : {}),
  };
}
export async function lookup(call: Call, mode: 'Ask' | 'Search', value: string) {
  const query = value.trim();
  if (query.length < 2 || query.length > 500) throw Error('Enter 2 to 500 characters.');
  if (mode === 'Ask') return call<Answer>('/intelligence/ask', { query, limit: 12 });
  const r = await call<Search>('/intelligence', { query, limit: 12 });
  return {
    ...r,
    ...r.evidence,
    answer: '',
    mode: 'search',
    latencyMs: r.ms,
    indexingPercentage: undefined,
    sources: r.hits.map((h) => ({ ...h, updatedAt: h.updated_at })),
  };
}
export type Result = Awaited<ReturnType<typeof lookup>>;
export function revisionLabel(source: Source) {
  if (source.superseded) return 'Superseded revision';
  if (source.releaseId) return 'Approved procedure';
  return source.verified ? 'Verified revision' : '';
}

export async function citedPage(call: Call, hit: Source): Promise<string> {
  if (hit.kind !== 'page' || hit.superseded) throw Error('Search again for the current source.');
  const { id, revision, releaseId = null } = hit;
  const { source } = await call<{
    source: { id: string; revision: string; releaseId: string | null; markdown: string };
  }>('/intelligence/source', { id, revision, releaseId });
  if (!source || source.id !== id || source.revision !== revision || source.releaseId !== releaseId ||
      typeof source.markdown !== 'string') throw Error('Couldn’t confirm this revision. Search again.');
  return source.markdown;
}

export function reviewBody(source: Source, decision: string) {
  const { kind, id, revision } = source;
  return { kind, id, revision, decision };
}
export function issue(e: unknown) {
  const code = (e as { status?: number })?.status;
  if (code === 409) return 'This revision changed. Search again to review the latest version.';
  if (code === 401) return 'Sign in again or pair this device again.';
  if (code === 403)
    return 'Access denied. Check your workspace role and Full Intelligence under Connect iPhone.';
  if (code === 404) return 'Unavailable. Check the server version and your workspace access.';
  if (e instanceof TypeError) return 'Unable to reach SET. Check the connection and try again.';
  if (e instanceof Error && e.name === 'AbortError') return 'Request timed out. Refresh to check the result.';
  return e instanceof Error ? e.message : 'Could not load Intelligence.';
}
