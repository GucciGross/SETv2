import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { config } from '../config.js';
import { one } from '../db.js';
import { getRole, requireSpace, rid } from '../lib/http.js';
import { human } from '../mcp/personal.js';
import { pushTarget } from './agent-delivery.js';

const status = z.object({ endpoint: z.string().max(2048).url() }).strict();
const choice = z.object({
  device: z.string().uuid(),
  mode: z.enum(['off', 'watches', 'all']),
  revision: z.number().int().nonnegative().max(2147483646),
}).strict();
type Setting = z.infer<typeof choice>;

async function member(req: FastifyRequest, reply: FastifyReply) {
  reply.header('Cache-Control', 'private, no-store');
  const space = rid((req.params as { spaceId?: string }).spaceId);
  if (!await requireSpace(req, reply, space)) return;
  if (!human(req)) {
    reply.code(403).send({ error: 'Sign in to manage this device.' });
    return;
  }
  const user = req.user!.id;
  const role = config.mcpEnabled && await getRole(user, space, 'mcpUse');
  return { user, space, allowed: role === 'editor' || role === 'owner' };
}

export function agentAlertRoutes(app: FastifyInstance) {
  const path = '/spaces/:spaceId/push/agent-alerts';
  // Only the browser holding this endpoint can find its own subscription.
  // The endpoint never appears in a URL, a response or the settings table.
  app.post(path, async (req, reply) => {
    const access = await member(req, reply);
    if (!access) return;
    const input = status.safeParse(req.body);
    if (!input.success) return reply.code(400).send({ error: 'Check the device subscription.' });
    const { user, space, allowed } = access;
    const current = await one<Setting>(
      `SELECT s.id AS device, coalesce(d.mode,'off') AS mode, coalesce(d.revision,0) AS revision
       FROM push_subscriptions s LEFT JOIN agent_device_alerts d
         ON d.subscription_id=s.id AND d.user_id=s.user_id AND d.space_id=$2
       WHERE s.user_id=$1 AND s.endpoint=$3`, [user, space, input.data.endpoint]);
    return { allowed: allowed && !!pushTarget(input.data.endpoint), current };
  });

  app.put(path, async (req, reply) => {
    const access = await member(req, reply);
    if (!access) return;
    const input = choice.safeParse(req.body);
    if (!input.success) return reply.code(400).send({ error: 'Choose an alert setting for this device.' });
    const { space, user, allowed } = access;
    const { device, mode, revision } = input.data;
    const sub = await one<{ endpoint: string }>(
      'SELECT endpoint FROM push_subscriptions WHERE id=$1 AND user_id=$2', [device, user]);
    if (!sub) return reply.code(404).send({ error: 'Sync this device first.' });
    if (mode !== 'off' && (!allowed || !pushTarget(sub.endpoint)))
      return reply.code(403).send({ error: 'Agent alerts are unavailable.' });

    const values = [device, user, space, mode];
    const saved = revision
      ? await one<Setting>(
        `UPDATE agent_device_alerts SET mode=$4,revision=revision+1,updated_at=now()
         WHERE subscription_id=$1 AND user_id=$2 AND space_id=$3 AND revision=$5
         RETURNING subscription_id AS device, mode, revision`, [...values, revision])
      : await one<Setting>(
        `INSERT INTO agent_device_alerts(subscription_id,user_id,space_id,mode)
         SELECT id,user_id,$3,$4 FROM push_subscriptions WHERE id=$1 AND user_id=$2
         ON CONFLICT DO NOTHING RETURNING subscription_id AS device, mode, revision`, values);
    // A lost response can be retried. A later change in another tab wins.
    if (saved) return saved;
    const latest = await one<Setting>(
      `SELECT subscription_id AS device,mode,revision FROM agent_device_alerts
       WHERE subscription_id=$1 AND user_id=$2 AND space_id=$3`, values.slice(0, 3));
    if (latest?.revision === revision + 1 && latest.mode === mode) return latest;
    return reply.code(409).send({ error: 'This device changed. Refresh its settings.' });
  });
}
