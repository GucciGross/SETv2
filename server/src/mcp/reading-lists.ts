import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { config } from '../config.js';
import { one } from '../db.js';
import { getRole, requireSpace } from '../lib/http.js';
import { tx } from '../operations/core.js';
import { human } from './personal.js';
import { questionSources, resolveQuestionSources, type Ref } from './question-sources.js';

const id = z.string().uuid().toLowerCase();
const revision = z.number().int().min(0).max(2147483646);
const list = z.object({
  id, name: z.string().trim().min(1).max(64).regex(/^[^\p{Cc}]+$/u),
  refs: questionSources.transform(refs => refs.map(ref => ({ kind: ref.kind, id: ref.id.toLowerCase() }))),
}).strict();
const change = z.union([
  z.object({ revision, list }).strict(),
  z.object({ revision, remove: id }).strict(),
]);
type Lists = { revision: number; lists: z.infer<typeof list>[] };
const key = (item: Ref) => item.kind + ':' + item.id;

async function visible(space: string, saved: Lists) {
  // Resolve the whole shelf in two queries. Never return an obsolete title,
  // a superseded page ID or a shorter selection that looks complete.
  const sources = await resolveQuestionSources(space, saved.lists.flatMap(item => item.refs));
  const available = new Set(sources.flatMap(s => s ? [key(s)] : []));
  return { revision: saved.revision, lists: saved.lists.map(item => ({
    ...item, refs: item.refs.map(ref => available.has(key(ref)) ? ref : { kind: ref.kind, unavailable: true }),
  })) };
}

export function readingListRoutes(app: FastifyInstance) {
  app.route({
    method: ['GET', 'PUT'], url: '/spaces/:spaceId/mcp/reading-lists',
    handler: async (req, reply) => {
      reply.header('Cache-Control', 'private, no-store');
      const { spaceId } = req.params as { spaceId: string };
      if (!await requireSpace(req, reply, spaceId)) return;
      if (!human(req)) return reply.code(403).send({ error: 'Use your personal session.' });
      const user = req.user!.id;
      if (!(config.mcpEnabled && await getRole(user, spaceId, 'mcpUse')) && !await getRole(user, spaceId, 'aiUse'))
        return reply.code(403).send({ error: 'Agent access is unavailable.' });

      const params = [user, spaceId];
      const select = 'SELECT revision, lists FROM saved_reading_lists WHERE user_id=$1 AND space_id=$2';
      if (req.method !== 'PUT') return visible(spaceId, await one<Lists>(select, params) ?? { revision: 0, lists: [] });

      const parsed = change.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: 'Enter a list name and choose up to five different sources.' });
      const input = parsed.data;
      if ('list' in input && (await resolveQuestionSources(spaceId, input.list.refs)).some(ref => !ref))
        return reply.code(404).send({ error: 'Check the selected sources. One or more are unavailable.' });

      const result = await tx(async db => {
        await db.query('INSERT INTO saved_reading_lists (user_id, space_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', params);
        const saved = (await db.query<Lists>(select + ' FOR UPDATE', params)).rows[0];
        const target = 'list' in input ? input.list.id : input.remove;
        const before = saved.lists.find(item => item.id === target);
        // A lost reply is safe to retry, including a successful removal. An
        // old revision must never re-create or replace a different selection.
        if ('list' in input ? before?.name === input.list.name &&
          before.refs.map(key).join() === input.list.refs.map(key).join() : !before) return saved;
        if (saved.revision !== input.revision) return 'conflict';
        const lists = saved.lists.filter(item => item.id !== target);
        if ('list' in input) {
          if (lists.length >= 12) return 'full';
          if (lists.some(item => item.name.toLowerCase() === input.list.name.toLowerCase())) return 'duplicate';
          lists.unshift(input.list);
        }
        return (await db.query<Lists>(
          `UPDATE saved_reading_lists SET lists=$3, revision=revision+1
           WHERE user_id=$1 AND space_id=$2 RETURNING revision, lists`, [...params, JSON.stringify(lists)])).rows[0];
      });
      if (result === 'conflict') return reply.code(409).send({ error: 'Your lists changed on another device. Reload them.' });
      if (result === 'duplicate') return reply.code(422).send({ error: 'Choose a different list name.' });
      if (result === 'full') return reply.code(422).send({ error: 'Remove an old list before adding another.' });
      return visible(spaceId, result);
    },
  });
}
