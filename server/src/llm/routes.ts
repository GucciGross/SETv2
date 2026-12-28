import type { FastifyInstance } from 'fastify';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { one, pool, q } from '../db.js';
import { requireResourceSpace, requireSpace, rid } from '../lib/http.js';
import { normalizeBaseUrl } from './endpoint.js';
import { customAllowed, MANAGED, managedUrl, protectedProvider, providerPresets, testConnection, type Provider } from './router.js';
import { isCloud } from '../lib/cloud-access.js';
import { gameBuilderRoutes } from './gameBuilder.js';

const optionalValue = z.string().trim().nullish().transform(value => value || null);
const providerForm = z.object({
  name: z.string().trim().min(1),
  baseUrl: z.string().trim().url().transform(normalizeBaseUrl),
  apiKey: optionalValue,
  chatModel: optionalValue,
  embedModel: optionalValue,
  isDefault: z.boolean().optional(),
});

function invalidProvider() {
  return { error: isCloud()
    ? 'Use a public HTTPS base URL without credentials, query or fragment. Use your own provider name and API key.'
    : 'Use an HTTP or HTTPS base URL without credentials, query or fragment. Use your own provider name and API key.' };
}

type Settings = Omit<Provider, 'id'>;

// Probe before starting the transaction. Keep the previous default intact
// on network or database failure and reject edits to a stale connection.
async function saveProvider(p: Settings, previous?: { id: string; version: string }) {
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    await db.query('SELECT id FROM spaces WHERE id=$1 FOR UPDATE', [p.space_id]);
    const args = [p.space_id, p.name, p.base_url, p.api_key, p.chat_model, p.embed_model, p.is_default];
    if (p.is_default) await db.query(
      'UPDATE providers SET is_default=false WHERE space_id=$1 AND id IS DISTINCT FROM $2::uuid AND is_default',
      [p.space_id, previous?.id ?? null]);
    const returning = ' RETURNING id, name, base_url, chat_model, embed_model, is_default';
    const result = previous ? await db.query(
      `UPDATE providers SET name=$2, base_url=$3, api_key=$4, chat_model=$5, embed_model=$6, is_default=$7
       WHERE space_id=$1 AND id=$8 AND xmin::text=$9` + returning, [...args, previous.id, previous.version])
      : await db.query(
        `INSERT INTO providers (space_id, name, base_url, api_key, chat_model, embed_model, is_default)
         VALUES ($1, $2, $3, $4, $5, $6, $7)` + returning, args);
    if (!result.rowCount) {
      await db.query('ROLLBACK');
      return null;
    }
    await db.query('COMMIT');
    return result.rows[0];
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally {
    db.release();
  }
}

export async function llmRoutes(app: FastifyInstance) {
  await gameBuilderRoutes(app);
  app.get('/providers/presets', async () => ({ presets: providerPresets() }));

  // Zero-config brain: probe the usual suspects for LLM servers running on
  // the host machine or alongside the compose stack. Ollama speaks /api/tags,
  // LM Studio speaks OpenAI's /v1/models. First responder per kind wins.
  const LOCAL_CANDIDATES: { kind: 'ollama' | 'lmstudio'; base: string }[] = [
    { kind: 'ollama', base: 'http://ollama:11434' }, // compose --profile ollama
    { kind: 'ollama', base: 'http://host.docker.internal:11434' },
    { kind: 'ollama', base: 'http://172.17.0.1:11434' }, // docker0 gateway (Linux)
    { kind: 'ollama', base: 'http://localhost:11434' }, // bare-metal server
    { kind: 'lmstudio', base: 'http://host.docker.internal:1234' },
    { kind: 'lmstudio', base: 'http://172.17.0.1:1234' },
    { kind: 'lmstudio', base: 'http://localhost:1234' },
  ];

  async function probeLocal(kind: 'ollama' | 'lmstudio', base: string): Promise<{ kind: string; baseUrl: string; models: string[] } | null> {
    try {
      const url = kind === 'ollama' ? `${base}/api/tags` : `${base}/v1/models`;
      const res = await fetch(url, { redirect:'error',signal: AbortSignal.timeout(1500) });
      if (!res.ok) return null;
      const j: any = await res.json();
      const models: string[] = (kind === 'ollama' ? j?.models?.map((m: any) => m?.name) : j?.data?.map((m: any) => m?.id)) ?? [];
      if (!models.length) return null;
      return { kind, baseUrl: base, models: models.slice(0, 24) };
    } catch {
      return null;
    }
  }

  app.get('/spaces/:spaceId/ai/detect-local', async (req, reply) => {
    const spaceId = (req.params as any).spaceId;
    if (!(await requireSpace(req, reply, spaceId, 'editor', 'providers'))) return;
    if (isCloud()) return { servers: [] };
    const found = await Promise.all(LOCAL_CANDIDATES.map((c) => probeLocal(c.kind, c.base)));
    const servers: { kind: string; baseUrl: string; models: string[] }[] = [];
    for (const s of found) {
      if (s && !servers.some((x) => x.kind === s.kind)) servers.push(s);
    }
    return { servers };
  });

  app.get('/spaces/:spaceId/providers', async (req, reply) => {
    const spaceId = (req.params as any).spaceId;
    if (!(await requireSpace(req, reply, spaceId))) return;
    const rows = await q(
      `SELECT id, name, base_url, chat_model, embed_model, is_default, created_at FROM providers WHERE space_id = $1 ORDER BY created_at`,
      [spaceId]
    );
    // gatewayEnabled tells the UI whether the managed SET Cloud card can be offered
    return { providers: rows, gatewayEnabled: !!managedUrl() };
  });

  // SET Cloud (PLAN.md Phase 5): enable the managed provider â€” issues a
  // gateway key and stores an ordinary provider row pointing at the LLM
  // gateway, so chat/embeddings routing, default selection and the test
  // button all work through the existing machinery. Metered per space;
  // caps live in settings.billing and are enforced by the gateway.
  app.post('/spaces/:spaceId/providers/platform', async (req, reply) => {
    const spaceId = (req.params as any).spaceId;
    if (!(await requireSpace(req, reply, spaceId, 'owner'))) return;
    const gateway = managedUrl();
    if (!gateway) return reply.code(400).send({ error: 'Managed AI is disabled on this server' });
    const body = z.object({ isDefault: z.boolean().optional(), chatModel: z.string().max(200).optional() }).parse(req.body ?? {});
    const db = await pool.connect();
    try {
      await db.query('BEGIN');
      await db.query('SELECT id FROM spaces WHERE id = $1 FOR UPDATE', [spaceId]);
      if ((await db.query('SELECT id FROM providers WHERE space_id = $1 AND name = $2', [spaceId, MANAGED])).rowCount) {
        await db.query('ROLLBACK');
        return reply.code(409).send({ error: 'SET Cloud is already enabled for this workspace' });
      }
      const key = `sk-set-${randomBytes(24).toString('hex')}`;
      await db.query(`INSERT INTO gateway_keys (space_id, name, key) VALUES ($1, 'set-cloud', $2)`, [spaceId, key]);
      if (body.isDefault !== false) await db.query('UPDATE providers SET is_default = false WHERE space_id = $1', [spaceId]);
      const result = await db.query(
        `INSERT INTO providers (space_id, name, base_url, api_key, chat_model, is_default, operator_managed)
         VALUES ($1, $2, $3, $4, $5, $6, true)
         RETURNING id, name, base_url, chat_model, is_default`,
        [spaceId, MANAGED, gateway, key, body.chatModel ?? process.env.GATEWAY_CHAT_MODEL?.trim(), body.isDefault !== false]);
      await db.query('COMMIT');
      return { provider: result.rows[0] };
    } catch (error) {
      await db.query('ROLLBACK');
      throw error;
    } finally {
      db.release();
    }
  });

  // usage summary for the Settings dashboard: per-model totals + daily series
  // + the caps the gateway enforces. month = YYYY-MM (default: current).
  app.get('/spaces/:spaceId/usage', async (req, reply) => {
    const spaceId = (req.params as any).spaceId;
    if (!(await requireSpace(req, reply, spaceId))) return;
    const qm = String((req.query as any)?.month ?? '');
    const month = /^20\d\d-(0[1-9]|1[0-2])$/.test(qm) ? qm : new Date().toISOString().slice(0, 7);
    const start = new Date(month + '-01T00:00:00Z');
    const end = new Date(start);
    end.setUTCMonth(end.getUTCMonth() + 1);
    const window = [spaceId, start, end];
    const totals = await q(
      `SELECT kind, model, count(*)::int AS requests,
              COALESCE(SUM(prompt_tokens), 0)::float8 AS prompt_tokens,
              COALESCE(SUM(completion_tokens), 0)::float8 AS completion_tokens,
              COALESCE(SUM(total_tokens), 0)::float8 AS total_tokens,
              COALESCE(SUM(cost_usd), 0) AS cost_usd
       FROM usage_events
       WHERE space_id = $1 AND created_at >= $2 AND created_at < $3 AND (enterprise_id IS NULL OR NOT estimated)
       GROUP BY kind, model ORDER BY total_tokens DESC`,
      window
    );
    const daily = await q(
      `SELECT to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day,
              COALESCE(SUM(total_tokens), 0)::float8 AS total_tokens,
              COALESCE(SUM(cost_usd), 0) AS cost_usd
       FROM usage_events
       WHERE space_id = $1 AND created_at >= $2 AND created_at < $3 AND (enterprise_id IS NULL OR NOT estimated)
       GROUP BY 1 ORDER BY 1`,
      window
    );
    const settings = await one<{ data: any }>(`SELECT data FROM settings WHERE space_id = $1`, [spaceId]);
    const pending = isCloud() ? await one(`SELECT count(*)::int AS n FROM usage_events WHERE space_id=$1
      AND created_at >= $2 AND created_at < $3 AND enterprise_id IS NOT NULL AND estimated`, window) : null;
    return { month, totals, daily, pending: pending?.n ?? 0, billing: settings?.data?.billing ?? {} };
  });

  app.post('/spaces/:spaceId/providers', async (req, reply) => {
    const spaceId = (req.params as any).spaceId;
    if (!(await requireSpace(req, reply, spaceId, 'editor', 'providers'))) return;
    const body = providerForm.parse(req.body);
    const candidate = {
      space_id: spaceId, name: body.name, base_url: body.baseUrl, api_key: body.apiKey,
      chat_model: body.chatModel, embed_model: body.embedModel, is_default: !!body.chatModel && !!body.isDefault,
    };
    if (!customAllowed(candidate)) return reply.code(400).send(invalidProvider());
    const test = await testConnection(candidate);
    if (!test.ok) return reply.code(422).send({ error: test.detail });
    return { provider: await saveProvider(candidate), test };
  });

  app.patch('/providers/:id', async (req, reply) => {
    const id = rid((req.params as any).id);
    const ctx = await requireResourceSpace(req, reply, 'providers', id, 'editor', 'providers');
    if (!ctx) return;
    const body = providerForm.partial().parse(req.body);
    const p = await one<Provider & { version: string }>(
      'SELECT *, xmin::text AS version FROM providers WHERE id=$1 AND space_id=$2', [id, ctx.spaceId]);
    if (!p) return reply.code(404).send({ error: 'Provider not found' });
    const managed = protectedProvider(p);
    if (managed && (ctx.role !== 'owner' || body.name !== undefined || body.baseUrl !== undefined || body.apiKey !== undefined))
      return reply.code(403).send({ error: 'Managed provider credentials and endpoints are fixed by the server' });
    if (body.baseUrl && body.baseUrl !== p.base_url && p.api_key && body.apiKey === undefined)
      return reply.code(400).send({ error: 'Supply a new key or clear it when changing the provider URL' });
    const candidate = {
      ...p, name: body.name ?? p.name, base_url: body.baseUrl ?? p.base_url,
      api_key: body.apiKey === undefined ? p.api_key : body.apiKey,
      chat_model: body.chatModel === undefined ? p.chat_model : body.chatModel,
      embed_model: body.embedModel === undefined ? p.embed_model : body.embedModel,
      is_default: body.isDefault ?? p.is_default,
    };
    if (!candidate.chat_model) candidate.is_default = false;
    if (!managed && !customAllowed(candidate)) return reply.code(400).send(invalidProvider());
    const changed = body.baseUrl !== undefined || body.apiKey !== undefined ||
      body.chatModel !== undefined || body.embedModel !== undefined;
    const test = changed || (body.isDefault && !managed) ? await testConnection(candidate) : undefined;
    if (test && !test.ok) return reply.code(422).send({ error: test.detail });
    if (!await saveProvider(candidate, p))
      return reply.code(409).send({ error: 'The provider changed during the test. Refresh and retry.' });
    return { ok: true, test };
  });

  app.delete('/providers/:id', async (req, reply) => {
    const id = rid((req.params as any).id);
    const ctx = await requireResourceSpace(req, reply, 'providers', id, 'editor', 'providers');
    if (!ctx) return;
    const p = await one<Provider>('SELECT * FROM providers WHERE id = $1 AND space_id = $2', [id, ctx.spaceId]);
    if (!p) return reply.code(404).send({ error: 'Provider not found' });
    if (protectedProvider(p) && ctx.role !== 'owner') return reply.code(403).send({ error: 'Owner access required' });
    await q(`WITH removed AS (DELETE FROM providers WHERE id = $1 AND space_id = $2 RETURNING api_key)
      UPDATE gateway_keys SET revoked_at = now() WHERE space_id = $2 AND key IN (SELECT api_key FROM removed)`,
      [id, ctx.spaceId]);
    return { ok: true };
  });

  app.post('/providers/:id/test', async (req, reply) => {
    const id = rid((req.params as any).id);
    const ctx = await requireResourceSpace(req, reply, 'providers', id, 'editor', 'providers');
    if (!ctx) return;
    const p = await one<Provider>('SELECT * FROM providers WHERE id = $1 AND space_id = $2', [id, ctx.spaceId]);
    if (!p) return reply.code(404).send({ error: 'Provider not found' });
    return testConnection(p);
  });

  app.post('/spaces/:spaceId/providers/test', async (req, reply) => {
    const spaceId = (req.params as any).spaceId;
    if (!(await requireSpace(req, reply, spaceId, 'editor', 'providers'))) return;
    const body = providerForm.omit({ name: true, isDefault: true }).extend({ model: optionalValue }).parse(req.body);
    const target = { space_id: spaceId, name: '', base_url: body.baseUrl, api_key: body.apiKey,
      chat_model: body.chatModel ?? body.model, embed_model: body.embedModel };
    if (!customAllowed(target)) return reply.code(400).send(invalidProvider());
    return testConnection(target);
  });
}
