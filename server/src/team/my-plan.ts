import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { one } from '../db.js';
import { getRole, requireSpace } from '../lib/http.js';
import { human } from '../mcp/personal.js';
import { hasGrant } from '../spaces/permissions.js';
import { getSurfaces } from '../surfaces.js';

const names = ['learning', 'inbox', 'agents', 'tasks', 'recent', 'review'] as const;
const plan = z.object({
  revision: z.number().int().min(0).max(2147483646),
  sections: z.array(z.enum(names)).max(names.length)
    .refine(keys => new Set(keys).size === keys.length),
}).strict();
type Plan = z.infer<typeof plan>;

export async function myPlan(user: string, space: string): Promise<Plan> {
  return await one<Plan>(
    'SELECT revision, sections FROM workspace_plans WHERE user_id=$1 AND space_id=$2',
    [user, space]) ?? { revision: 0, sections: [] };
}

export function planRoutes(app: FastifyInstance) {
  app.route({
    method: ['GET', 'PUT'], url: '/spaces/:spaceId/my-plan',
    handler: async (req, reply) => {
      reply.header('Cache-Control', 'private, no-store');
      const { spaceId } = req.params as { spaceId: string };
      const role = await requireSpace(req, reply, spaceId);
      if (!role) return;
      if (!human(req)) return reply.code(403).send({ error: 'Use your personal session.' });
      const user = req.user!.id;
      if (req.method !== 'PUT') return myPlan(user, spaceId);

      const parsed = plan.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: 'Check your plan sources.' });
      const { revision, sections } = parsed.data;
      if (sections.includes('review') && role === 'viewer' && !await hasGrant(spaceId, user, 'pages'))
        return reply.code(403).send({ error: 'Knowledge health needs page editing access.' });
      if (sections.includes('agents') && (role === 'viewer' || !await getRole(user, spaceId, 'mcpUse')))
        return reply.code(403).send({ error: 'Agent work is unavailable.' });
      if (sections.includes('learning') && !(await getSurfaces(spaceId)).paths)
        return reply.code(403).send({ error: 'Learning Paths is off.' });

      // An empty selection removes the pin but keeps the revision. A retry
      // may confirm the same selection, never replace a different one.
      const saved = await one<Plan>(
        `INSERT INTO workspace_plans AS p (user_id, space_id, sections)
         SELECT m.user_id, m.space_id, $3 FROM memberships m
         WHERE m.user_id=$1 AND m.space_id=$2 AND ($4::integer=0 OR EXISTS (
           SELECT 1 FROM workspace_plans WHERE user_id=$1 AND space_id=$2))
         ON CONFLICT (user_id,space_id) DO UPDATE SET sections=excluded.sections,
           revision=p.revision+(p.sections IS DISTINCT FROM excluded.sections)::int
         WHERE p.revision=$4 OR p.sections=excluded.sections
         RETURNING revision, sections`,
        [user, spaceId, names.filter(key => sections.includes(key)), revision]);
      if (!saved) return reply.code(409).send({ error: 'Your plan changed on another device. Load the latest sources.' });
      return saved;
    },
  });
}
