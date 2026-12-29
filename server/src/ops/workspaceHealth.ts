import { statfs } from 'node:fs/promises';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { config } from '../config.js';
import { one } from '../db.js';
import { previewEnabled } from '../auth/preview.js';
import { presentedSession } from '../auth/session.js';
import { delegatedUser } from '../lib/delegation.js';
import { requireSpace } from '../lib/http.js';
import { bus } from '../lib/events.js';
import { isCloud } from '../lib/cloud-access.js';
import { getProvider } from '../llm/router.js';
import { runtimeReady } from '../h5p/runtime.js';
import { storageCapabilities } from '../files/attachments.js';

type Online = (spaceId: string) => Promise<boolean>;

// Workspace owners can share one host. Leave precise usage and paths to the
// local operator. In particular, don't expose a byte counter across tenants.
export function freeSpaceBand(available: bigint) {
  const gib = available / 1073741824n;
  return gib < 1n ? 0 : gib < 5n ? 1 : gib < 20n ? 5 : gib < 100n ? 20 : 100;
}

// A broken probe must not hide the other services or expose database errors,
// connection addresses or file paths. No external models, emails or relay calls.
async function probe<T>(run: () => Promise<T>): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([run(), new Promise<null>(resolve => {
      timer = setTimeout(() => resolve(null), 2500);
      timer.unref();
    })]);
  } catch { return null; }
  finally { if (timer) clearTimeout(timer); }
}

export function workspaceHealthRoutes(app: FastifyInstance, hostedOnline?: Online) {
  app.get('/spaces/:spaceId/system-health', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const id = z.string().uuid().safeParse((req.params as any).spaceId);
    if (!id.success) return reply.code(400).send({ error: 'Invalid workspace' });
    const spaceId = id.data;
    const session = presentedSession(req);
    if (!session || delegatedUser(req) || !req.headers.authorization?.startsWith('Bearer ')) {
      return reply.code(401).send({ error: 'Sign in directly to view system health.' });
    }
    if (!await requireSpace(req, reply, spaceId, 'owner')) return;

    const cloud = isCloud();
    const [events, studio, provider, sources, calls, relay, freeGiB, attachments] = await Promise.all([
      probe(async () => !config.redisUrl ? 'local' : await bus.ready() ? 'connected' : 'offline'),
      probe(runtimeReady),
      probe(async () => !!await getProvider(spaceId)),
      probe(() => one<{ ready: number; processing: number; errors: number }>(
        `SELECT count(*) FILTER (WHERE s.status='ready')::int AS ready,
                count(*) FILTER (WHERE s.status NOT IN ('ready','error'))::int AS processing,
                count(*) FILTER (WHERE s.status='error')::int AS errors
           FROM sources s JOIN notebooks n ON n.id=s.notebook_id WHERE n.space_id=$1`, [spaceId])),
      probe(() => one<{ total: number; failed: number }>(
        `SELECT count(*)::int AS total, count(*) FILTER (WHERE NOT ok)::int AS failed
           FROM mcp_calls WHERE space_id=$1 AND created_at>now()-interval '24 hours'`, [spaceId])),
      probe(async () => {
        if (cloud) return 'managed';
        const paired = await one('SELECT 1 FROM relay_settings WHERE space_id=$1', [spaceId]);
        if (!paired) return 'unpaired';
        return hostedOnline ? await hostedOnline(spaceId) ? 'online' : 'offline' : null;
      }),
      cloud ? undefined : probe(async () => {
        const fs = await statfs(config.dataDir, { bigint: true });
        return freeSpaceBand(fs.bavail * fs.bsize);
      }),
      // Reuse the upload destination check, including the persisted bucket
      // binding. Do not contact the provider or disclose operator settings.
      cloud ? undefined : probe(async () => (await storageCapabilities(spaceId)).provider),
    ]);
    return {
      checkedAt: new Date().toISOString(), cloud, events, studio, provider, relay, freeGiB, attachments,
      sources: sources && { ready: sources.ready, processing: sources.processing, errors: sources.errors },
      mcp: { enabled: config.mcpEnabled, calls: calls && { total: calls.total, failed: calls.failed } },
      registration: config.registrationOpen && !previewEnabled(),
      recoveryEmail: !!(config.smtp.host || config.forwardEmail.apiKey),
    };
  });
}
