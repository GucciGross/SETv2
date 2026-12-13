export const gameModels = [
  { id: 'gemma4:e2b', name: 'Gemma 4 E2B', size: '4.6–7.5 GB' },
  { id: 'inkling-2-mini:26b-a5b', name: 'Inkling 2 Mini', size: '19–20 GB' },
  { id: 'qwen4:35b-a3b', name: 'Qwen 4', size: '36–37 GB' },
] as const;

export type GameModel = typeof gameModels[number]['id'];
type Progress = (value: number | null) => void;
type JsonObject = Record<string, unknown>;
export interface GameOllama {
  installed(signal: AbortSignal): Promise<GameModel[]>;
  pull(model: GameModel, signal: AbortSignal, onPercent: Progress): Promise<void>;
  test(model: GameModel, signal: AbortSignal): Promise<void>;
  ask(model: GameModel, signal: AbortSignal, system: string, source: string, schema: JsonObject): Promise<string>;
}

const hosts = {
  compose: 'http://ollama:11434',
  host: 'http://host.docker.internal:11434',
  loopback: 'http://127.0.0.1:11434',
} as const;

// Pull progress can stream for hours. Limit both the stream and each individual line.
const byteLimits = { tags: 1024 * 1024, pull: 64 * 1024 * 1024, chat: 128 * 1024 };
const failure = {
  tags: 'Could not list local models. Check that Ollama is running at the selected location.',
  pull: 'The model download did not finish. Check disk space and the connection to the model registry.',
  chat: 'Ollama could not finish the response. Check available memory and your Ollama version.',
};

function isObject(value: unknown): value is JsonObject {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function isRemote(value: JsonObject) {
  return value.remote_host || value.remote_model || value.cloud || value.remote ||
    (isObject(value.details) && value.details.format === 'cloud');
}

function checkModel(model: GameModel) {
  if (!gameModels.some(m => m.id === model)) throw new Error('Choose a supported local model.');
}

// Ollama reports progress per layer, then verifies the files and writes the manifest.
// A complete layer or a clean EOF alone does not mean installation succeeded.
function pullProgress(report: Progress) {
  let last: number | null | undefined;
  let success = false;
  function line(text: string) {
    if (text.length > 8192) throw new Error(failure.pull);
    if (!text.trim()) return;
    const event: unknown = JSON.parse(text);
    if (success || !isObject(event) || 'error' in event || typeof event.status !== 'string') throw new Error(failure.pull);
    if (event.status === 'success') { success = true; return; }
    const { completed, total } = event;
    const percent = typeof total === 'number' && total > 0 && Number.isSafeInteger(total) &&
      typeof completed === 'number' && completed >= 0 && Number.isSafeInteger(completed)
      ? Math.min(99, Math.floor(100 * completed / total)) : null;
    if (last !== percent) { last = percent; report(percent); }
  }
  return {
    line,
    finish() {
      if (!success) throw new Error(failure.pull);
      report(100);
    },
  };
}

export function gameOllama(host: keyof typeof hosts): GameOllama {
  if (typeof host !== 'string' || !Object.hasOwn(hosts, host)) throw new Error('Choose a local Ollama location.');
  const base = hosts[host];

  async function request(endpoint: keyof typeof byteLimits, signal: AbortSignal, payload?: JsonObject, report?: Progress): Promise<JsonObject> {
    const limit = byteLimits[endpoint];
    try {
      signal.throwIfAborted();
      const body = payload && JSON.stringify(payload);
      if (body && Buffer.byteLength(body) > 128 * 1024) throw new Error(failure[endpoint]);
      const response = await fetch(`${base}/api/${endpoint}`, {
        method: body ? 'POST' : 'GET', headers: body ? { 'content-type': 'application/json' } : {}, body,
        redirect: 'error', signal,
      });
      if (!response.body) throw new Error(failure[endpoint]);
      const reader = response.body.getReader();
      const cancel = () => { void reader.cancel().catch(() => {}); };
      signal.addEventListener('abort', cancel, { once: true });
      try {
        if (!response.ok || response.redirected || Number(response.headers.get('content-length')) > limit) {
          throw new Error(failure[endpoint]);
        }
        const decoder = new TextDecoder('utf-8', { fatal: true });
        const progress = report && pullProgress(report);
        let text = '', received = 0;
        while (true) {
          signal.throwIfAborted();
          const { value, done } = await reader.read();
          signal.throwIfAborted();
          if (done) break;
          received += value.byteLength;
          if (received > limit) throw new Error(failure[endpoint]);
          text += decoder.decode(value, { stream: true });
          if (progress) {
            let end;
            while ((end = text.indexOf('\n')) !== -1) {
              progress.line(text.slice(0, end));
              text = text.slice(end + 1);
            }
            if (text.length > 8192) throw new Error(failure.pull);
          }
        }
        text += decoder.decode();
        if (progress) {
          progress.line(text);
          progress.finish();
          return {};
        }
        const data: unknown = JSON.parse(text);
        if (!isObject(data) || 'error' in data) throw new Error(failure[endpoint]);
        return data;
      } finally {
        signal.removeEventListener('abort', cancel);
        cancel();
      }
    } catch {
      // Never echo provider errors, model output, private prompts or abort reasons.
      if (signal.aborted) throw new DOMException('The Ollama request stopped.', 'AbortError');
      throw new Error(failure[endpoint]);
    }
  }

  async function installed(signal: AbortSignal): Promise<GameModel[]> {
    const { models } = await request('tags', signal);
    if (!Array.isArray(models)) throw new Error(failure.tags);
    return gameModels.map(m => m.id).filter(id => models.some(tag => isObject(tag) &&
      (tag.name ?? tag.model) === id && (tag.model ?? tag.name) === id && !isRemote(tag)));
  }

  async function chat(model: GameModel, signal: AbortSignal, system: string, source: string, format: JsonObject, tokens: number) {
    checkModel(model);
    if (!(await installed(signal)).includes(model)) throw new Error('Install this model locally in Ollama first.');
    // Pin local execution even if a tag is replaced after the inventory check.
    const local = model + ':local';
    const data = await request('chat', signal, {
      model: local, stream: false, think: false, format,
      messages: [{ role: 'system', content: system }, { role: 'user', content: source }],
      options: { temperature: 0, seed: 1, num_ctx: 8192, num_predict: tokens },
    });
    const { message } = data;
    if (isRemote(data) || (data.model !== model && data.model !== local) || data.done !== true ||
        (data.done_reason && data.done_reason !== 'stop') || !isObject(message) ||
        message.role !== 'assistant' || typeof message.content !== 'string' || !message.content.trim()) {
      throw new Error(failure.chat);
    }
    return message.content;
  }

  return {
    installed,
    async pull(model, signal, onPercent) {
      checkModel(model);
      await request('pull', signal, { model, stream: true }, onPercent);
    },
    async test(model, signal) {
      const content = await chat(model, signal, 'Reply with JSON only.', 'Return {"ok":true}.', {
        type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'], additionalProperties: false,
      }, 32);
      let result: unknown;
      try { result = JSON.parse(content); } catch { throw new Error(failure.chat); }
      if (!isObject(result) || result.ok !== true || Object.keys(result).length !== 1) {
        throw new Error('The local model did not return the expected test answer.');
      }
    },
    ask: (model, signal, system, source, schema) => chat(model, signal, system, source, schema, 1500),
  };
}
