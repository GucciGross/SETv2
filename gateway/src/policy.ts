export class Denied extends Error {
  constructor(readonly status: number, readonly reason: string) {
    super(reason.replaceAll('_', ' '));
  }
}

type Price = [bigint, bigint];
type Kind = 'chat' | 'embeddings';
export interface GatewayConfig {
  databaseUrl: string;
  upstream: string;
  key: string;
  prices: Map<string, Price>;
  rate: number;
}

const object = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

// USD per million tokens, with at most six decimal places. Never round
// a debit or balance via floating point or to a whole cent.
function rateUnits(n: unknown): bigint {
  if (typeof n !== 'number' || !/^\d{1,5}(\.\d{1,6})?$/.test(String(n))) throw Error('Invalid price');
  const [whole, fraction = ''] = String(n).split('.');
  return BigInt(whole + fraction.padEnd(6, '0'));
}

export function configure(env: NodeJS.ProcessEnv): GatewayConfig | null {
  if (env.GATEWAY_ENABLED !== '1') return null;
  try {
    const databaseUrl = env.DATABASE_URL?.trim();
    const upstream = new URL(env.GATEWAY_UPSTREAM_URL || '');
    const key = env.GATEWAY_UPSTREAM_KEY?.trim();
    const rate = Number(env.GATEWAY_RATE_LIMIT_PER_MIN || 120);
    if (!databaseUrl || !/^postgres(ql)?:\/\//.test(databaseUrl) || !key || /\s/.test(key)
      || upstream.protocol !== 'https:' || upstream.username || upstream.password || upstream.search || upstream.hash
      || !Number.isSafeInteger(rate) || rate <= 0) throw Error();
    const input: unknown = JSON.parse(env.GATEWAY_PRICES || '{}');
    if (!object(input)) throw Error();
    const prices = new Map<string, Price>();
    for (const [name, pair] of Object.entries(input)) {
      if (!/^[\w./:-]{1,200}$/.test(name) || !Array.isArray(pair) || pair.length !== 2) throw Error();
      const prompt = rateUnits(pair[0]), completion = rateUnits(pair[1]);
      if (!prompt) throw Error();
      prices.set(name, [prompt, completion]);
    }
    if (!prices.size) throw Error();
    return { databaseUrl, upstream: upstream.href.replace(/\/+$/, ''), key, prices, rate };
  } catch {
    throw Error('Invalid managed gateway configuration. Check DATABASE_URL, HTTPS upstream, key, rate and exact model prices.');
  }
}

export interface Usage { prompt: number; completion: number; micros: number }
export interface Plan {
  kind: Kind;
  model: string;
  price: Price;
  body: string;
  stream: boolean;
  limit: Usage;
}

function usage(price: Price, prompt: number, completion: number): Usage {
  const units = BigInt(prompt) * price[0] + BigInt(completion) * price[1];
  return { prompt, completion, micros: Number((units + 999_999n) / 1_000_000n) };
}

const chatFields = ['model', 'messages', 'tools', 'tool_choice', 'temperature', 'stream', 'max_tokens', 'max_completion_tokens'];
const messageFields = ['role', 'name', 'content', 'tool_calls', 'tool_call_id'];
function textMessage(m: unknown) {
  return object(m) && Object.keys(m).every(k => messageFields.includes(k))
    && ['system', 'assistant', 'tool', 'user'].includes(String(m.role))
    && (typeof m.content === 'string' || m.content === null)
    && (m.tool_calls === undefined || (Array.isArray(m.tool_calls)
      && m.tool_calls.every(call => object(call) && call.type === 'function')));
}

// Only forward the text and local function-calling subset used by SET.
// Bound both input (serialized UTF-8 plus framing) and provider output.
export function plan(config: GatewayConfig, kind: Kind, raw: unknown): Plan {
  const invalid = new Denied(400, 'unsupported_request');
  if (!object(raw) || typeof raw.model !== 'string') throw invalid;
  const model = raw.model;
  const price = config.prices.get(model);
  if (!price || (kind === 'chat' && !price[1])) throw new Denied(400, 'unpriced_model');
  const request = { ...raw };
  let max = 0;
  let entries: number;
  if (kind === 'chat') {
    if (Object.keys(raw).some(k => !chatFields.includes(k))
      || !Array.isArray(raw.messages) || !raw.messages.length || !raw.messages.every(textMessage)
      || (raw.tools !== undefined && (!Array.isArray(raw.tools) || !raw.tools.every(t => object(t) && t.type === 'function')))
      || (raw.tool_choice !== undefined && raw.tool_choice !== 'auto')
      || (raw.temperature !== undefined && typeof raw.temperature !== 'number')
      || (raw.stream !== undefined && typeof raw.stream !== 'boolean')
      || ('max_tokens' in raw && 'max_completion_tokens' in raw)) throw invalid;
    const field = 'max_completion_tokens' in raw ? 'max_completion_tokens' : 'max_tokens';
    const bound = raw[field] === undefined ? 2048 : raw[field];
    if (typeof bound !== 'number' || !Number.isSafeInteger(bound) || bound < 1 || bound > 8192) throw invalid;
    max = bound;
    request[field] = bound;
    if (raw.stream) request.stream_options = { include_usage: true };
    entries = raw.messages.length + (Array.isArray(raw.tools) ? raw.tools.length : 0);
  } else {
    const inputs = Array.isArray(raw.input) ? raw.input : [raw.input];
    if (Object.keys(raw).some(k => !['model', 'input'].includes(k))
      || !inputs.length || !inputs.every(v => typeof v === 'string' && v.length)) throw invalid;
    entries = inputs.length;
  }
  const body = JSON.stringify(request);
  const limit = usage(price, Buffer.byteLength(body) + 64 + entries * 16, max);
  if (limit.micros >= 1e12) throw invalid; // numeric(12,6) in usage_events
  return { kind, model, price, body, stream: raw.stream === true, limit };
}

// An untrustworthy or incomplete provider receipt cannot release a hold.
export function receipt(call: Plan, value: unknown): Usage {
  const invalid = new Denied(502, 'invalid_provider_receipt');
  if (!object(value)) throw invalid;
  const prompt = value.prompt_tokens ?? (call.kind === 'embeddings' ? value.total_tokens : undefined);
  const completion = call.kind === 'embeddings' ? (value.completion_tokens ?? 0) : value.completion_tokens;
  if (typeof prompt !== 'number' || !Number.isSafeInteger(prompt) || prompt <= 0 || prompt > call.limit.prompt
    || typeof completion !== 'number' || !Number.isSafeInteger(completion) || completion < 0 || completion > call.limit.completion
    || (value.total_tokens !== undefined && value.total_tokens !== prompt + completion)) throw invalid;
  return usage(call.price, prompt, completion);
}
