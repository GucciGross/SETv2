import type { FastifyInstance } from 'fastify';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { one, pool, q } from '../db.js';
import { requireResourceSpace, requireSpace, rid } from '../lib/http.js';
import { embedTexts,customAllowed, MANAGED, managedUrl, protectedProvider, providerPresets, testProvider, type Provider } from './router.js';
import { isCloud } from '../lib/cloud-access.js';
import { gameBuilderRoutes } from './gameBuilder.js';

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

  // SET Cloud (PLAN.md Phase 5): enable the managed provider — issues a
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
    const month = /^\d{4}-\d{2}$/.test(qm) ? qm : new Date().toISOString().slice(0, 7);
    const totals = await q(
      `SELECT kind, model, count(*)::int AS requests,
              COALESCE(SUM(prompt_tokens), 0)::int AS prompt_tokens,
              COALESCE(SUM(completion_tokens), 0)::int AS completion_tokens,
              COALESCE(SUM(total_tokens), 0)::int AS total_tokens,
              COALESCE(SUM(cost_usd), 0) AS cost_usd
       FROM usage_events
       WHERE space_id = $1 AND created_at >= ($2 || '-01')::timestamptz
         AND created_at < ($2 || '-01')::timestamptz + interval '1 month'
       GROUP BY kind, model ORDER BY total_tokens DESC`,
      [spaceId, month]
    );
    const daily = await q(
      `SELECT to_char(date_trunc('day', created_at), 'YYYY-MM-DD') AS day,
              COALESCE(SUM(total_tokens), 0)::int AS total_tokens,
              COALESCE(SUM(cost_usd), 0) AS cost_usd
       FROM usage_events
       WHERE space_id = $1 AND created_at >= ($2 || '-01')::timestamptz
         AND created_at < ($2 || '-01')::timestamptz + interval '1 month'
       GROUP BY 1 ORDER BY 1`,
      [spaceId, month]
    );
    const settings = await one<{ data: any }>(`SELECT data FROM settings WHERE space_id = $1`, [spaceId]);
    return { month, totals, daily, billing: settings?.data?.billing ?? {} };
  });

  app.post('/spaces/:spaceId/providers', async (req, reply) => {
    const spaceId = (req.params as any).spaceId;
    if (!(await requireSpace(req, reply, spaceId, 'editor', 'providers'))) return;
    const body = z
      .object({
        name: z.string().min(1),
        baseUrl: z.string().url(),
        apiKey: z.string().optional().nullable(),
        chatModel: z.string().optional().nullable(),
        embedModel: z.string().optional().nullable(),
        isDefault: z.boolean().optional(),
      })
      .parse(req.body);
    if (!customAllowed({ space_id: spaceId, name: body.name, base_url: body.baseUrl, api_key: body.apiKey ?? null }))
      return reply.code(400).send({ error: 'Use an allowed provider URL, name and personal API key' });
    if (body.isDefault) await q(`UPDATE providers SET is_default = false WHERE space_id = $1`, [spaceId]);
    const provider = await one<any>(
      `INSERT INTO providers (space_id, name, base_url, api_key, chat_model, embed_model, is_default)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id, name, base_url, chat_model, embed_model, is_default`,
      [spaceId, body.name, body.baseUrl, body.apiKey ?? null, body.chatModel ?? null, body.embedModel ?? null, body.isDefault ?? false]
    );
    return { provider };
  });

  app.patch('/providers/:id', async (req, reply) => {
    const id = rid((req.params as any).id);
    const ctx = await requireResourceSpace(req, reply, 'providers', id, 'editor', 'providers');
    if (!ctx) return;
    const body = z
      .object({
        name: z.string().optional(),
        baseUrl: z.string().url().optional(),
        apiKey: z.string().nullable().optional(),
        chatModel: z.string().nullable().optional(),
        embedModel: z.string().nullable().optional(),
        isDefault: z.boolean().optional(),
      })
      .parse(req.body);
    const p = await one<Provider>('SELECT * FROM providers WHERE id = $1 AND space_id = $2', [id, ctx.spaceId]);
    if (!p) return reply.code(404).send({ error: 'Provider not found' });
    if (protectedProvider(p)) {
      if (ctx.role !== 'owner' || body.name !== undefined || body.baseUrl !== undefined || body.apiKey !== undefined)
        return reply.code(403).send({ error: 'Managed provider credentials and endpoints are fixed by the server' });
    } else {
      if (body.baseUrl && body.baseUrl !== p.base_url && p.api_key && body.apiKey === undefined)
        return reply.code(400).send({ error: 'Supply a new key or clear it when changing the provider URL' });
      if (!customAllowed({ ...p, name: body.name ?? p.name, base_url: body.baseUrl ?? p.base_url,
        api_key: body.apiKey === undefined ? p.api_key : body.apiKey }))
        return reply.code(400).send({ error: 'Use an allowed provider URL, name and personal API key' });
    }
    if (body.isDefault) await q(`UPDATE providers SET is_default = false WHERE space_id = $1`, [ctx.spaceId]);
    const sets: string[] = [];
    const vals: any[] = [id];
    const map: Record<string, string> = {
      name: 'name', baseUrl: 'base_url', apiKey: 'api_key', chatModel: 'chat_model', embedModel: 'embed_model', isDefault: 'is_default',
    };
    for (const [k, col] of Object.entries(map)) {
      if ((body as any)[k] !== undefined) {
        vals.push((body as any)[k]);
        sets.push(`${col} = $${vals.length}`);
      }
    }
    if (sets.length) await q(`UPDATE providers SET ${sets.join(', ')} WHERE id = $1`, vals);
    return { ok: true };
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
    if(!p.chat_model&&p.embed_model){
      try{const result=await embedTexts(p,['Connection test']);return {ok:true,detail:'Embeddings ready · '+result.dim+' dimensions'}}
      catch{return {ok:false,detail:'Embedding test failed. Check the model ID and endpoint.'}}
    }
    if(!p.chat_model)return {ok:false,detail:'Choose and test this model in Settings → Intelligence.'};
    return testProvider(p, p.chat_model);
  });

  app.post('/spaces/:spaceId/providers/test', async (req, reply) => {
    const spaceId = (req.params as any).spaceId;
    if (!(await requireSpace(req, reply, spaceId, 'editor', 'providers'))) return;
    const body = z.object({ baseUrl: z.string().url(), apiKey: z.string().optional().nullable(), model: z.string().optional().nullable() }).parse(req.body);
    const target = { space_id: spaceId, name: '', base_url: body.baseUrl, api_key: body.apiKey ?? null };
    if (!customAllowed(target)) return reply.code(400).send({ error: 'Use an allowed provider URL and personal API key' });
    return testProvider(target, body.model ?? null);
  });
}
