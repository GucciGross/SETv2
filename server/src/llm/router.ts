import { one } from '../db.js';
import { config, HASH_EMBED_DIM } from '../config.js';
import { allowedEndpoint, normalizeBaseUrl, publicProviderAgent } from './endpoint.js';
import { isCloud } from '../lib/cloud-access.js';

export interface Provider {
  id: string;
  space_id: string;
  name: string;
  base_url: string;
  api_key: string | null;
  chat_model: string | null;
  embed_model: string | null;
  is_default: boolean;
  operator_managed?: boolean;
}

export const PROVIDER_PRESETS = [
  { name: 'Ollama (local)', baseUrl: 'http://localhost:11434/v1', chatModel: 'llama3.1', embedModel: 'nomic-embed-text' },
  { name: 'LM Studio (local)', baseUrl: 'http://localhost:1234/v1', chatModel: 'local-model', embedModel: 'text-embedding-nomic-embed-text-v1.5' },
  { name: 'vLLM', baseUrl: 'http://localhost:8000/v1', chatModel: 'meta-llama/Llama-3.1-8B-Instruct', embedModel: null },
  { name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', chatModel: 'gpt-4o-mini', embedModel: 'text-embedding-3-small' },
  { name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', chatModel: 'openai/gpt-4o-mini', embedModel: 'openai/text-embedding-3-small' },
  { name: 'Groq', baseUrl: 'https://api.groq.com/openai/v1', chatModel: 'llama-3.3-70b-versatile', embedModel: null },
];

export const MANAGED = 'SET Cloud (managed)';
export const managedUrl = () => isCloud() && process.env.GATEWAY_CHAT_MODEL?.trim()
  ? config.gatewayUrl?.replace(/\/+$/, '') : undefined;
export const providerPresets = () => PROVIDER_PRESETS.filter(p => !isCloud() || p.baseUrl.startsWith('https://'));

type Target = Pick<Provider, 'space_id' | 'name' | 'base_url' | 'api_key' | 'operator_managed'>;
export function protectedProvider(p: Target) {
  return p.operator_managed || p.name === MANAGED || p.name === 'Default (env)' || !!p.api_key?.trim().startsWith('sk-set-');
}

export function customAllowed(p: Target) {
  return !protectedProvider(p) && allowedEndpoint(p.base_url, isCloud(), config.gatewayUrl);
}

// Also validate existing rows on use, including saved provider tests. Never
// forward a managed bearer credential to a user-selected URL or redirect.
export function providerHeaders(p: Target): Record<string, string> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (p.name === MANAGED && managedUrl() && p.base_url.replace(/\/+$/, '') === managedUrl()
    && /^sk-set-[a-f0-9]{48}$/.test(p.api_key ?? '')) {
    headers['x-set-space-id'] = p.space_id;
  } else if (!customAllowed(p)) {
    const bootstrap = !isCloud() && p.name === 'Default (env)' && !p.api_key?.trim().startsWith('sk-set-');
    if (!bootstrap) throw Error('Provider is not available on this deployment');
  }
  if (p.api_key) headers.authorization = 'Bearer ' + p.api_key;
  return headers;
}

export function providerRequest(p: Target, path: '/chat/completions' | '/embeddings' | '/rerank' | '/models',
  options: Pick<RequestInit, 'body' | 'signal'>) {
  return fetch(normalizeBaseUrl(p.base_url) + path, {
    method: path === '/models' ? 'GET' : 'POST',
    headers: providerHeaders(p),
    redirect: 'error',
    ...(isCloud() && p.name !== MANAGED ? { dispatcher: publicProviderAgent } : {}),
    ...options,
  });
}

export async function getProvider(spaceId: string, providerId?: string | null): Promise<Provider | null> {
  const provider = await one<Provider>(
    `SELECT * FROM providers WHERE space_id = $1 AND (($2::uuid IS NULL AND nullif(chat_model,'') IS NOT NULL) OR id = $2)
     ORDER BY is_default DESC, created_at LIMIT 1`, [spaceId, providerId ?? null]);
  if (!provider) return null;
  try { providerHeaders(provider); } catch { return null; }
  return provider;
}

/** Bootstrap provider from env (applied once per space on first use). */
export async function ensureBootstrapProvider(spaceId: string) {
  const b = config.bootstrapLlm;
  if (isCloud() || !b.baseUrl) return;
  const exists = await one(`SELECT id FROM providers WHERE space_id = $1 LIMIT 1`, [spaceId]);
  if (!exists) {
    await one(
      `INSERT INTO providers (space_id, name, base_url, api_key, chat_model, embed_model, is_default, operator_managed)
       VALUES ($1, $2, $3, $4, $5, $6, true, true)`,
      [spaceId, 'Default (env)', b.baseUrl, b.apiKey ?? null, b.chatModel ?? null, b.embedModel ?? null]
    );
  }
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: any[];
  tool_call_id?: string;
  name?: string;
}

export interface ToolDef {
  type: 'function';
  function: { name: string; description: string; parameters: any };
}

interface ChatOpts {
  messages: ChatMessage[];
  tools?: ToolDef[];
  temperature?: number;
  signal?: AbortSignal;
}

export interface ChatResult {
  content: string | null;
  tool_calls: any[];
  raw: any;
}

export async function chatCompletion(p: Provider, model: string | null, opts: ChatOpts): Promise<ChatResult> {
  const res = await providerRequest(p, '/chat/completions', {
    body: JSON.stringify({
      model: model ?? p.chat_model ?? 'gpt-4o-mini',
      messages: opts.messages,
      ...(opts.tools?.length ? { tools: opts.tools, tool_choice: 'auto' } : {}),
      temperature: opts.temperature ?? 0.4,
    }),
    signal: opts.signal,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`LLM error ${res.status}: ${text.slice(0, 400)}`);
  }
  const json: any = await res.json();
  const choice = json.choices?.[0]?.message ?? {};
  return { content: choice.content ?? null, tool_calls: choice.tool_calls ?? [], raw: json };
}

/** Streamed chat â€” yields content deltas and tool_calls. */
export async function chatCompletionStream(
  p: Provider,
  model: string | null,
  opts: ChatOpts,
  onDelta: (text: string) => void
): Promise<ChatResult> {
  const res = await providerRequest(p, '/chat/completions', {
    body: JSON.stringify({
      model: model ?? p.chat_model ?? 'gpt-4o-mini',
      messages: opts.messages,
      ...(opts.tools?.length ? { tools: opts.tools, tool_choice: 'auto' } : {}),
      temperature: opts.temperature ?? 0.4,
      stream: true,
    }),
    signal: opts.signal,
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`LLM error ${res.status}: ${text.slice(0, 400)}`);
  }
  if (!res.body) throw new Error('Empty LLM stream');
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let content = '';
  const toolCallsMap = new Map<number, { id: string; name: string; args: string }>();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      const data = trimmed.slice(5).trim();
      if (data === '[DONE]') continue;
      try {
        const json = JSON.parse(data);
        const delta = json.choices?.[0]?.delta;
        if (!delta) continue;
        if (delta.content) {
          content += delta.content;
          onDelta(delta.content);
        }
        for (const tc of delta.tool_calls ?? []) {
          const existing = toolCallsMap.get(tc.index) ?? { id: '', name: '', args: '' };
          if (tc.id) existing.id = tc.id;
          if (tc.function?.name) existing.name += tc.function.name;
          if (tc.function?.arguments) existing.args += tc.function.arguments;
          toolCallsMap.set(tc.index, existing);
        }
      } catch {
        /* skip malformed chunk */
      }
    }
  }
  const tool_calls = [...toolCallsMap.entries()]
    .sort(([a], [b]) => a - b)
    .map(([_, tc]) => ({
      id: tc.id || `call_${Math.random().toString(36).slice(2)}`,
      type: 'function',
      function: { name: tc.name, arguments: tc.args },
    }));
  return { content: content || null, tool_calls, raw: {} };
}

/**
 * Deterministic hashed bag-of-words embedding â€” lets semantic search work with
 * zero LLM configured. Replaced by real provider embeddings when available.
 */
export function hashEmbed(text: string, dim = HASH_EMBED_DIM): number[] {
  const vec = new Array(dim).fill(0);
  const words = text.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean);
  for (const w of words) {
    let h = 2166136261;
    for (let i = 0; i < w.length; i++) {
      h ^= w.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    const idx = Math.abs(h) % dim;
    vec[idx] += 1;
    // bigram-ish smoothing
    const idx2 = Math.abs(Math.imul(h, 31)) % dim;
    vec[idx2] += 0.5;
  }
  const norm = Math.sqrt(vec.reduce((s, v) => s + v * v, 0)) || 1;
  return vec.map((v) => v / norm);
}

export async function embedTexts(p: Provider | null, texts: string[]): Promise<{ vectors: number[][]; dim: number; model: string }> {
  if (!p?.embed_model) {
    return { vectors: texts.map((t) => hashEmbed(t)), dim: HASH_EMBED_DIM, model: 'builtin-hash' };
  }
  const res = await providerRequest(p, '/embeddings', {
    signal: AbortSignal.timeout(20000),
    body: JSON.stringify({ model: p.embed_model, input: texts }),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Embedding error ${res.status}: ${text.slice(0, 300)}`);
  }
  const json: any = await res.json();
  const data = json.data;
  if (!Array.isArray(data) || data.length !== texts.length) throw Error('Incomplete embeddings');
  if (data.some(d => d.index !== undefined)) {
    data.sort((a,b) => a.index-b.index);
    if (data.some((d,i) => d.index !== i)) throw Error('Invalid embedding order');
  }
  const vectors: number[][] = data.map(d => d.embedding);
  if (vectors.some(v => !Array.isArray(v) || !v.length || v.length > 16000 || v.length !== vectors[0].length ||
    !v.every(Number.isFinite) || !v.some(Boolean))) throw Error('Invalid embedding dimensions');
  return { vectors, dim: vectors[0]?.length ?? HASH_EMBED_DIM, model: p.embed_model };
}


type Probe = { ok: boolean; detail: string };
type Connection = Target & Pick<Provider, 'chat_model' | 'embed_model'>;

// Only send synthetic input. Never echo a provider's response body, which
// could contain the bearer credential, into the settings page.
async function probe(p: Target, kind: 'Chat' | 'Embedding' | 'Model list', model?: string): Promise<Probe> {
  const path = kind === 'Chat' ? '/chat/completions' : kind === 'Embedding' ? '/embeddings' : '/models';
  const body = kind === 'Chat' ? { model, messages: [{ role: 'user', content: 'Reply with only the word OK.' }] }
    : kind === 'Embedding' ? { model, input: ['Connection test'] } : undefined;
  const failed = (reason: string) => ({ ok: false, detail: kind + ' test failed. ' + reason });
  try {
    const res = await providerRequest(p, path, { body: JSON.stringify(body), signal: AbortSignal.timeout(20000) });
    if (!res.ok) {
      await res.body?.cancel();
      const hint = [401, 403].includes(res.status) ? 'Check the API key and model access.'
        : res.status === 429 ? 'Check your quota or try again later.'
        : kind === 'Model list' ? 'Enter a chat or embedding model to test it directly.'
        : 'Check the base URL and model ID.';
      return failed(`HTTP ${res.status}. ${hint}`);
    }
    const json = await res.json().catch(() => null) as any;
    if (kind === 'Chat') {
      const content = json?.choices?.[0]?.message?.content;
      if (typeof content !== 'string' || !content.trim()) return failed('Expected a chat reply from /chat/completions. Check the base URL and model ID.');
      return { ok: true, detail: 'Chat verified.' };
    }
    if (kind === 'Embedding') {
      const vector = json?.data?.[0]?.embedding;
      if (json?.data?.length !== 1 || !Array.isArray(vector) || vector.length > 16000 ||
        !vector.every(Number.isFinite) || !vector.some(Boolean)) return failed('Expected a valid vector from /embeddings.');
      return { ok: true, detail: `Embeddings verified (${vector.length} dimensions).` };
    }
    return Array.isArray(json?.data) && json.data.some((m: any) => typeof m?.id === 'string' && m.id)
      ? { ok: true, detail: 'Model list verified. Select and test a model in Intelligence.' }
      : failed('Enter a chat or embedding model to test it directly.');
  } catch (error) {
    return failed(error instanceof Error && error.name === 'TimeoutError'
      ? 'No response within 20 seconds. Try again.'
      : 'SET could not connect. Check the base URL and server access.');
  }
}

export function testProvider(p: Target, model: string | null) {
  return probe(p, 'Chat', model ?? 'gpt-4o-mini');
}

export async function testConnection(p: Connection): Promise<Probe> {
  const chat = p.chat_model ? await testProvider(p, p.chat_model) : null;
  if (chat && !chat.ok) return chat;
  if (!p.embed_model) return chat ?? probe(p, 'Model list');
  const embedding = await probe(p, 'Embedding', p.embed_model);
  const hint = embedding.ok ? '' : ' Use an embedding model or leave that field blank for chat only.';
  return { ok: embedding.ok, detail: (chat ? chat.detail + ' ' : '') + embedding.detail + hint };
}
