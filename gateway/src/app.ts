import Fastify, { type FastifyRequest } from 'fastify';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream } from 'node:stream/web';
import { Denied, plan, receipt, type GatewayConfig } from './policy.js';
import type { Meter } from './meter.js';

export function createGateway(config: GatewayConfig | null, meter?: Meter, send = fetch) {
  const app = Fastify({ bodyLimit: 2 * 1024 * 1024 });
  app.get('/health', async () => ({ ok: true, name: 'set-gateway', enabled: !!config }));
  app.setErrorHandler((e, _req, reply) => {
    if (e instanceof Denied) return reply.code(e.status).send({ error: e.message, reason: e.reason });
    if ([400, 413, 415].includes(e.statusCode ?? 0)) return reply.code(e.statusCode!).send({ error: 'Invalid request' });
    console.error('[gateway] Request failed. Check database availability and outstanding reservations.');
    return reply.code(503).send({ error: 'Managed AI unavailable' });
  });
  const buckets = new Map<string, { start: number; count: number }>();
  async function authorize(req: FastifyRequest) {
    if (!config || !meter) throw new Denied(503, 'gateway_disabled');
    const spaceId = req.headers['x-set-space-id'];
    const key = req.headers.authorization?.match(/^Bearer (sk-set-[0-9a-f]{48})$/)?.[1];
    if (!key || typeof spaceId !== 'string' || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(spaceId))
      throw new Denied(401, 'invalid_gateway_credentials');
    const who = await meter.identify(spaceId, key);
    const now = Date.now();
    let bucket = buckets.get(who.spaceId);
    if (!bucket || now - bucket.start >= 60_000) {
      bucket = { start: now, count: 0 };
      buckets.set(who.spaceId, bucket);
    }
    if (++bucket.count > config.rate) throw new Denied(429, 'rate_limit');
    return { who, config, meter };
  }
  app.get('/v1/models', async req => {
    const { config } = await authorize(req);
    return { object: 'list', data: [...config.prices.keys()].map(id => ({ id, object: 'model' })) };
  });
  for (const kind of ['chat', 'embeddings'] as const) {
    const path = kind === 'chat' ? '/chat/completions' : '/embeddings';
    app.post('/v1' + path, async (req, reply) => {
      const { who, config, meter } = await authorize(req);
      const call = plan(config, kind, req.body);
      const hold = await meter.reserve(who, call);
      const response = await send(config.upstream + path, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(300_000),
        headers: { 'content-type': 'application/json', authorization: 'Bearer ' + config.key },
        body: call.body,
      });
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        if (response.status >= 400 && response.status < 500) await meter.settle(hold, null);
        throw new Denied(502, 'provider_request_failed');
      }
      if (!call.stream) {
        const json: any = await response.json();
        await meter.settle(hold, receipt(call, json?.usage));
        return json;
      }
      if (!response.body || !response.headers.get('content-type')?.startsWith('text/event-stream'))
        throw new Denied(502, 'invalid_provider_stream');
      // Pass through SSE immediately. Finalize once, including a usage line
      // split across chunks or missing a trailing newline.
      let usage: unknown;
      const decoder = new TextDecoder();
      let carry = '';
      function scan(data: string) {
        const lines = (carry + data).split('\n');
        carry = lines.pop()!;
        if (carry.length > 1_048_576) throw Error('Oversized stream line');
        for (const line of lines) {
          if (!line.startsWith('data:')) continue;
          const value = line.slice(5).trim();
          if (!value || value === '[DONE]') continue;
          const chunk = JSON.parse(value);
          if (chunk.usage) usage = chunk.usage;
        }
      }
      const scanner = new Transform({
        transform(chunk, _enc, done) {
          try {
            scan(decoder.decode(chunk, { stream: true }));
            done(null, chunk);
          } catch { done(Error('Invalid SSE')); }
        },
        flush(done) {
          try {
            scan(decoder.decode() + '\n');
            meter.settle(hold, receipt(call, usage)).then(() => done(), done);
          } catch { done(Error('Incomplete SSE')); }
        },
      });
      reply.hijack();
      reply.raw.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
      try {
        await pipeline(Readable.fromWeb(response.body as ReadableStream), scanner, reply.raw);
      } catch {
        console.error('[gateway] Stream interrupted. Check outstanding reservations.');
      }
    });
  }
  return app;
}
