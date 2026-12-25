import { hasGrant } from '../spaces/permissions.js';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { one, q } from '../db.js';
import { requireSpace } from '../lib/http.js';
import { delegatedUser, hasPhoneIntelligence } from '../lib/delegation.js';
import { getProvider } from '../llm/router.js';
import { fingerprint, models, worker } from './models.js';
import { maintenance } from './maintenance.js';
import { progress, answer } from './answers.js';
import { catalog } from './choices.js';
import { configure } from './setup.js';
import { ContentError } from '../learning/editions.js';
import { intelligence } from './engine.js';

function restricted(req: import('fastify').FastifyRequest) {
  return !!delegatedUser(req) && !hasPhoneIntelligence(req);
}

export function intelligenceRoutes(app: FastifyInstance) {
  const path = '/spaces/:spaceId/intelligence';
  let stop: ReturnType<typeof worker> | undefined;
  app.addHook('onListen', async () => {
    stop = worker();
  });
  app.addHook('onClose', async () => {
    stop?.();
  });
  app.get(path + '/models', async (req, reply) => {
    const { spaceId } = req.params as { spaceId: string };
    if (!(await requireSpace(req, reply, spaceId, 'owner', 'models'))) return;
    if (restricted(req)) return reply.code(403).send({ error: 'Owner session required' });
    reply.header('Cache-Control', 'no-store');
    return catalog(spaceId);
  });
  for (const action of ['test', 'configure']) {
    app.post(path + '/' + action, async (req, reply) => {
      const { spaceId } = req.params as { spaceId: string };
      if (!(await requireSpace(req, reply, spaceId, 'owner', 'models'))) return;
      if (restricted(req)) return reply.code(403).send({ error: 'Owner session required' });
      try {
        return await configure(spaceId, req.body, action === 'configure');
      } catch (e) {
        if (e instanceof ContentError) return reply.code(e.status).send({ error: e.message });
        throw e;
      }
    });
  }
  // A search citation refers to published guidance, which may differ from
  // the editable page. A later release can reuse exactly the same text.
  app.post(path + '/source', async (req, reply) => {
    const { spaceId } = req.params as { spaceId: string };
    if (!(await requireSpace(req, reply, spaceId, 'viewer', 'aiUse'))) return;
    const { id, revision, releaseId } = z.object({
      id: z.string().uuid(),
      revision: z.string().regex(/^[a-f0-9]{32}$/),
      releaseId: z.string().uuid().nullable(),
    }).strict().parse(req.body);
    reply.header('Cache-Control', 'no-store');
    const source = await one(
      `SELECT id, revision, release_id AS "releaseId", markdown
       FROM guidance_pages
       WHERE space_id=$1 AND id=$2 AND NOT is_template AND NOT superseded
         AND revision=$3 AND release_id IS NOT DISTINCT FROM $4::uuid`,
      [spaceId, id, revision, releaseId],
    );
    if (!source) return reply.code(409).send({ error: 'This source changed or is unavailable. Search again.' });
    return { source };
  });
  app.post(path + '/ask', async (req, reply) => {
    const { spaceId } = req.params as { spaceId: string };
    if (!(await requireSpace(req, reply, spaceId, 'viewer', 'aiUse'))) return;
    reply.header('Cache-Control', 'no-store');
    return answer(req.body, { spaceId, userId: req.user!.id });
  });
  app.post(path, async (req, reply) => {
    const { spaceId } = req.params as { spaceId: string };
    if (!(await requireSpace(req, reply, spaceId))) return;
    reply.header('Cache-Control', 'no-store');
    const audience = restricted(req) ? 'paired' : 'web';
    return intelligence(req.body, { spaceId, userId: req.user!.id }, audience);
  });
  app.get(path, async (req, reply) => {
    const { spaceId } = req.params as { spaceId: string };
    const role = await requireSpace(req, reply, spaceId);
    if (!role) return;
    reply.header('Cache-Control', 'no-store');
    const owner = role === 'owner';
    const m = await models(spaceId);
    const state = await progress(spaceId, m);
    const metrics = owner
      ? await one(
          `SELECT sum(searches)::int searches,sum(empty_results)::int gaps,
   sum(conflicts)::int conflicts,round(sum(elapsed_ms)/nullif(sum(searches),0))::int latency,sum(reranked)::int reranked
   FROM intelligence_metrics WHERE space_id=$1 AND day>current_date-30`,
          [spaceId],
        )
      : undefined;
    return {
      owner,
      manageModels: owner || (!restricted(req) && await hasGrant(spaceId, req.user!.id, 'models')),
      verifySources: owner || (!restricted(req) && await hasGrant(spaceId, req.user!.id, 'verifySources')),
      fullAccess: !restricted(req),
      state,
      metrics,
      model: m?.provider.embed_model,
      provider: owner ? m?.provider.name : undefined,
      enabled: !!m,
      reranker: m?.reranker,
    };
  });
  app.get(path + '/maintenance', async (req, reply) => {
    const { spaceId } = req.params as { spaceId: string };
    if (!(await requireSpace(req, reply, spaceId))) return;
    const { offset } = z.object({ offset: z.coerce.number().int().min(0).default(0) }).parse(req.query);
    const rows = await maintenance(spaceId, offset);
    reply.header('Cache-Control', 'no-store');
    return {
      findings: rows.slice(0, 50),
      more: rows.length > 50,
      guidance:
        'Compare the originals. For duplicate pages use propose_page_merge with a reviewed draft. Never discard a version based only on age.',
    };
  });
  app.post(path + '/settings', async (req, reply) => {
    const { spaceId } = req.params as { spaceId: string };
    if (!(await requireSpace(req, reply, spaceId, 'owner', 'models'))) return;
    if (restricted(req)) return reply.code(403).send({ error: 'Owner session required' });
    const settings = z
      .object({ enabled: z.boolean(), reranker: z.string().trim().max(160).default('') })
      .strict()
      .parse(req.body);
    if (delegatedUser(req) && settings.enabled)
      return reply.code(403).send({ error: 'Use tested configuration.' });
    if (!settings.enabled) {
      await q('DELETE FROM intelligence_settings WHERE space_id=$1', [spaceId]);
      return { ok: true };
    }
    const p = await getProvider(spaceId);
    if (!p?.embed_model)
      return reply
        .code(400)
        .send({ error: 'Set an embedding model on the default workspace provider first.' });
    await q(
      `INSERT INTO intelligence_settings(space_id,fingerprint,reranker) VALUES($1,$2,$3)
  ON CONFLICT(space_id) DO UPDATE SET fingerprint=$2,reranker=$3,failed_at=NULL,indexed_at=NULL,choices=NULL,started_at=now(),completed_records=0`,
      [spaceId, fingerprint(p), settings.reranker],
    );
    return { ok: true };
  });
  app.post(path + '/review', async (req, reply) => {
    const { spaceId } = req.params as { spaceId: string };
    const role = await requireSpace(req, reply, spaceId);
    if (!role) return;
    const body = z
      .object({
        kind: z.string().max(24),
        id: z.string().uuid(),
        revision: z.string().regex(/^[a-f0-9]{32}$/),
        decision: z.enum(['verified', 'superseded', 'useful', 'irrelevant']),
      })
      .strict()
      .parse(req.body);
    if (restricted(req) || (['verified', 'superseded'].includes(body.decision) && role !== 'owner' &&
      !await hasGrant(spaceId, req.user!.id, 'verifySources')))
      return reply.code(403).send({ error: 'Owner session required' });
    const row = await one(
      `INSERT INTO intelligence_reviews(space_id,kind,id,revision,reviewer,decision,authority)
   SELECT space_id,kind,id,revision,$5,$6,$6 IN ('verified','superseded') FROM intelligence_documents WHERE space_id=$1 AND kind=$2 AND id=$3 AND revision=$4
   ON CONFLICT(space_id,kind,id,revision,reviewer,authority) DO UPDATE SET decision=$6,reviewed_at=now() RETURNING decision`,
      [spaceId, body.kind, body.id, body.revision, req.user!.id, body.decision],
    );
    if (!row) return reply.code(409).send({ error: 'The source changed. Search again.' });
    return row;
  });
}
