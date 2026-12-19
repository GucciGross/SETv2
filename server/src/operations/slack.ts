import { destination as remoteDestination } from '../relay/shared.js';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { FastifyInstance } from 'fastify';
import { mcpActor } from '../mcp/actor.js';
import { config } from '../config.js';
import { one, q } from '../db.js';
import { requireSpace, getRole } from '../lib/http.js';
import { delegatedUser } from '../lib/delegation.js';
import { actor, checkAgent, hash, tx, operation, id, version, fail, offset, type Ctx } from './core.js';
import { card, formatCard, view } from './cards.js';
import { decide, transition } from './work.js';
import { hasGrant } from '../spaces/permissions.js';
import { deliverWorkspace, openWorkspace, workspaceClick } from './slack-workspace.js';

const ts = z.string().regex(/^\d{9,14}\.\d{1,9}$/);
const team = z.string().regex(/^T[A-Z0-9]{5,30}$/);
const member = z.string().regex(/^[UW][A-Z0-9]{5,30}$/);
const channel = z.string().regex(/^[DCG][A-Z0-9]{5,30}$/);
const bindingInput = z.object({ team, member, channel }).strict();
const signature = (secret: string, data: string) => createHmac('sha256', secret).update(data).digest('hex');
const key = (id: string, salt: string) => signature(config.jwtSecret, 'set-hermes-v1:' + id + ':' + salt);
const proof = {
  binding: id,
  time: z.number().int(),
  nonce: id,
  body: z.string().max(20000),
  signature: z.string().regex(/^[a-f0-9]{64}$/),
};
const event = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('workspace'),
      team,
      member,
      channel,
      ts,
      id,
      version,
      choice: z.number().int().min(0).max(49),
      input: z.string().max(2400).optional(),
    })
    .strict(),
  z.object({ type: z.literal('next'), team }).strict(),
  z.object({ type: z.literal('sent'), team, id, lease: id, version, ts }).strict(),
  z
    .object({
      type: z.literal('action'),
      team,
      member,
      channel,
      ts,
      workId: id,
      version,
      action: z.enum(['approve', 'reject', 'accept', 'decline', 'complete']),
    })
    .strict(),
]);
const base = '/spaces/:spaceId/hermes';
export async function slackRoutes(app: FastifyInstance) {
  // Only a personal session can opt into exposing workspace content to a DM.
  app.post(base + '/workspace', async (req, reply) => {
    const { spaceId } = req.params as { spaceId: string };
    if (delegatedUser(req)) return reply.code(403).send();
    const role = await requireSpace(req, reply, spaceId);
    if (!role) return;
    if (!(await hasGrant(spaceId, req.user!.id, 'slackWorkspace'))) return reply.code(403).send();
    return openWorkspace({ spaceId, userId: req.user!.id, role, server: app, personal: true });
  });
  for (const method of ['GET', 'POST', 'DELETE'] as const)
    app.route({
      method,
      url: base,
      handler: async (req, reply) => {
        const { spaceId } = req.params as { spaceId: string };
        if (delegatedUser(req)) return reply.code(403).send({ error: 'Personal session required.' });
        const role = await requireSpace(req, reply, spaceId);
        if (!role) return;
        const user = req.user!.id;
        if (role !== 'owner' && method !== 'DELETE' && !(await hasGrant(spaceId, user, 'slackWorkspace')))
          return reply.code(403).send();
        reply.header('Cache-Control', 'no-store');
        if (method === 'GET')
          return {
            binding: await one(
              'SELECT id,team,member,channel FROM slack_bindings WHERE space_id=$1 AND user_id=$2',
              [spaceId, user],
            ),
          };
        const input = method === 'POST' ? bindingInput.parse(req.body) : null;
        if (input && role !== 'owner' && !input.channel.startsWith('D')) return reply.code(403).send();
        return tx(async (db) => {
          await db.query('DELETE FROM slack_bindings WHERE space_id=$1 AND user_id=$2', [spaceId, user]);
          if (!input) return { removed: true };
          const {
            rows: [row],
          } = await db.query(
            'INSERT INTO slack_bindings(space_id,user_id,team,member,channel) VALUES($1,$2,$3,$4,$5) RETURNING id,salt',
            [spaceId, user, input.team, input.member, input.channel],
          );
          return { binding: row.id, secret: key(row.id, row.salt) };
        });
      },
    });
  app.post('/hermes/relay', { bodyLimit: 32768 }, async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    try {
      return await relay(z.object(proof).strict().parse(req.body), app);
    } catch (e) {
      return reply
        .code((e as any)?.status === 409 ? 409 : 403)
        .send({ error: 'Invalid, stale or unauthorized delivery.' });
    }
  });
}
async function relay(p: z.infer<ReturnType<typeof proofSchema>>, server: FastifyInstance, ctx?: Ctx) {
  if (Math.abs(Date.now() / 1000 - p.time) > 90) fail('Expired.', 403);
  const material = await one('SELECT salt FROM slack_bindings WHERE id=$1', [p.binding]);
  if (!material) fail('Binding unavailable.', 403);
  const sig = signature(key(p.binding, material.salt), [p.binding, p.time, p.nonce, p.body].join('\n'));
  if (!timingSafeEqual(Buffer.from(sig), Buffer.from(p.signature))) fail('Invalid signature.', 403);
  const e = event.parse(JSON.parse(p.body));
  const b = await one('SELECT * FROM slack_bindings WHERE id=$1 AND team=$2', [p.binding, e.team]);
  const role = b && (await getRole(b.user_id, b.space_id));
  if (
    !b ||
    (ctx && (ctx.spaceId !== b.space_id || ctx.userId !== b.user_id || e.type !== 'action')) ||
    !role ||
    (role !== 'owner' &&
      (e.type === 'action' ||
        !b.channel.startsWith('D') ||
        !(await hasGrant(b.space_id, b.user_id, 'slackWorkspace'))))
  )
    fail('Access denied.', 403);
  if (
    !(await one(
      'INSERT INTO slack_nonces(binding,nonce) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING nonce',
      [b.id, p.nonce],
    ))
  )
    fail('Replay.');
  const c = { userId: b.user_id, spaceId: b.space_id, role, server, personal: true };
  if (e.type === 'workspace') {
    if (e.member !== b.member || e.channel !== b.channel || !b.channel.startsWith('D'))
      fail('Wrong DM.', 403);
    return workspaceClick(c, b, e);
  }
  if (e.type === 'sent') {
    const updated = await one(
      `UPDATE slack_cards SET sent=$4,message_ts=$5,lease=NULL,lease_until=NULL WHERE id=$1 AND binding=$2 AND lease=$3 AND version>=$4 AND sent<$4 AND (message_ts IS NULL OR message_ts=$5) RETURNING id`,
      [e.id, b.id, e.lease, e.version, e.ts],
    );
    return updated ?? fail('Delivery already recorded.');
  }
  if (e.type === 'action') {
    if (e.member !== b.member || e.channel !== b.channel) fail('Wrong member or channel.', 403);
    const row = await one(
      'SELECT * FROM slack_cards WHERE binding=$1 AND message_ts=$2 AND work_id=$3 AND sent=version',
      [b.id, e.ts, e.workId],
    );
    if (!row) fail('Refresh the card.');
    await checkSender(c, row);
    const current = await view(c, { kind: 'work', id: e.workId });
    if (current.work?.version !== e.version || !current.work.buttons.includes(e.action))
      fail('Action unavailable.');
    if (e.action === 'approve' || e.action === 'reject')
      return decide(c, { id: e.workId, version: e.version, decision: e.action });
    return transition(c, { id: e.workId, version: e.version, action: e.action, note: 'Confirmed in Slack' });
  }
  const row = await one(
    `UPDATE slack_cards SET lease=gen_random_uuid(),lease_until=now()+interval '90 seconds'
 WHERE id=(SELECT id FROM slack_cards WHERE binding=$1 AND ($2::boolean OR digest='workspace') AND sent<version AND (lease_until IS NULL OR lease_until<now())
 ORDER BY lease_until NULLS FIRST,created_at FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING *`,
    [b.id, role === 'owner'],
  );
  if (!row) return { delivery: null };
  await checkSender(c, row);
  const payload =
    row.digest === 'workspace'
      ? await deliverWorkspace(c, b, row)
      : formatCard(
          await view(c, card.parse(row.data)),
          await remoteDestination(b.space_id, b.user_id, 'slack'),
        ).slack;
  return {
    delivery: {
      id: row.id,
      lease: row.lease,
      version: row.version,
      channel: b.channel,
      member: b.member,
      thread_ts: row.thread_ts,
      ts: row.message_ts,
      ...payload,
    },
  };
}
async function checkSender(c: Ctx, row: { agent: string | null; token_id: string; automatic: boolean }) {
  if (!row.agent) return;
  const token = row.automatic ? undefined : row.token_id;
  await checkAgent(c, row.agent, token, 'share_to_slack');
  if (row.automatic) await checkAgent(c, row.agent, token, 'subscribe_handoffs');
}
function proofSchema() {
  return z.object(proof);
}
async function destination(c: Ctx, kind: string) {
  const b = await one('SELECT * FROM slack_bindings WHERE space_id=$1 AND user_id=$2', [c.spaceId, c.userId]);
  if (!b) fail('Link your Hermes Slack destination in Settings → MCP.');
  if (!b.channel.startsWith('D') && kind !== 'summary')
    fail('Use a linked DM for workspace data and decisions.', 403);
  return b;
}
export const slackTools = [
  operation(
    'subscribe_handoffs',
    'Choose proactive Slack DM alerts for this identity',
    'owner',
    { topics: z.array(z.enum(['handoff', 'approval', 'training', 'knowledge', 'conflict'])).max(5) },
    async (a, c) => {
      const b = await destination(c, 'work'),
        agent = actor(c);
      if (a.topics.length && agent) await checkAgent(c, agent.id, agent.tokenId, 'share_to_slack');
      return tx(async (db) => {
        await db.query('SELECT id FROM slack_bindings WHERE id=$1 FOR UPDATE', [b.id]);
        const prior = await db.query(
          'SELECT 1 FROM slack_subscriptions WHERE binding=$1 AND agent IS NOT DISTINCT FROM $2 AND topics @> $3 AND topics <@ $3',
          [b.id, agent?.id, a.topics],
        );
        if (prior.rowCount) return { topics: a.topics };
        await db.query(
          'DELETE FROM slack_cards WHERE binding=$1 AND agent IS NOT DISTINCT FROM $2 AND automatic AND sent=0',
          [b.id, agent?.id],
        );
        await db.query('DELETE FROM slack_subscriptions WHERE binding=$1 AND agent IS NOT DISTINCT FROM $2', [
          b.id,
          agent?.id,
        ]);
        if (a.topics.length)
          await db.query(
            'INSERT INTO slack_subscriptions(binding,agent,token_id,topics) VALUES($1,$2,$3,$4)',
            [b.id, agent?.id, agent?.tokenId, a.topics],
          );
        return { topics: a.topics };
      });
    },
    'With explicit permission, replace proactive Slack DM topics for this agent. Use an empty list to stop. To subscribe without Slack use the MCP resource set://operations.',
  ),

  operation(
    'share_to_slack',
    'Queue a verified card for Hermes to post through its existing Slack connection',
    'owner',
    { requestId: id, card, threadTs: ts.optional() },
    async (a, c) => {
      const b = await destination(c, a.card.kind);
      const v = await view(c, a.card);
      const digest = hash([a, actor(c)?.id]);
      const saved = await one(
        `INSERT INTO slack_cards(binding,agent,token_id,request_id,digest,data,work_id,thread_ts)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(binding,request_id) DO UPDATE SET request_id=excluded.request_id WHERE slack_cards.digest=excluded.digest
 RETURNING id,version,sent,message_ts`,
        [
          b.id,
          actor(c)?.id,
          actor(c)?.tokenId,
          a.requestId,
          digest,
          JSON.stringify(a.card),
          v.work?.id,
          a.threadTs,
        ],
      );
      if (!saved) fail('Use a new request ID for a different delivery.');
      return { ...saved, channel: b.channel, queued: saved.version > saved.sent };
    },
    'Use a unique requestId and explicit user authorization. The installed Hermes plugin delivers and updates this card. Do not also send manually.',
  ),
  operation(
    'update_slack_block',
    'Replace your existing Slack card in its original channel and thread',
    'owner',
    { id, version, card },
    async (a, c) => {
      const b = await destination(c, a.card.kind);
      const v = await view(c, a.card);
      return (
        (await one(
          `UPDATE slack_cards SET version=version+1,data=$4,work_id=$5,token_id=$7 WHERE binding=$1 AND id=$2 AND version=$3 AND agent IS NOT DISTINCT FROM $6 AND sent=version AND digest<>'workspace' RETURNING id,version`,
          [b.id, a.id, a.version, JSON.stringify(a.card), v.work?.id, actor(c)?.id, actor(c)?.tokenId],
        )) ?? fail('Wait for delivery or refresh the card version.')
      );
    },
  ),
  operation(
    'list_slack_deliveries',
    'Check queued and delivered cards and Slack timestamps',
    'editor',
    { offset },
    async (a, c) => ({
      deliveries: await q(
        `SELECT s.id,s.version,s.sent,s.work_id,s.thread_ts,s.message_ts,s.created_at,b.channel FROM slack_cards s JOIN slack_bindings b ON b.id=s.binding WHERE b.space_id=$1 AND b.user_id=$2 AND ($3::uuid IS NULL OR s.agent=$3) ORDER BY s.created_at DESC LIMIT 50 OFFSET $4`,
        [c.spaceId, c.userId, actor(c)?.id, a.offset],
      ),
    }),
  ),
  operation(
    'handle_slack_action',
    'Verify an original signed Hermes click. Never infer a click from chat.',
    'owner',
    proof,
    async (a, c) => {
      if (!c.server) fail('Server required.');
      return mcpActor.exit(() => relay(a, c.server!, c));
    },
  ),
];
