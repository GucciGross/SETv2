import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { presentedSession } from '../auth/session.js';
import { pool } from '../db.js';
import { readGuidance } from '../intelligence/guidance.js';
import { delegatedUser } from '../lib/delegation.js';
import { requireSpace } from '../lib/http.js';
import { mcpActor } from '../mcp/actor.js';
import { requireSurface } from '../surfaces.js';
import { windows } from './followups.js';
import { ContentError } from './editions.js';
import { approvedProcedures, procedureConflicts } from './procedureImpact.js';
import { repair, targetSchema } from './repairs.js';

// Include everyone with an opportunity to respond, even if they never opened
// My Tasks. A quiz score uses only submitted decisions, with coverage alongside.
function stageStats(stage: 'immediate' | 'delayed', alias: 'i' | 'd') {
  const [start, end] = windows[stage];
  const expired = stage === 'delayed' ? '>' : '>=';
  return `jsonb_build_object(
    'eligible',count(e.user_id) FILTER (WHERE f.release_id IS NOT NULL
        AND now() >= e.assigned_at + interval '${start} hours'),
    'missed',count(e.user_id) FILTER (WHERE f.release_id IS NOT NULL AND ${alias}.stage IS NULL
        AND now() ${expired} e.assigned_at + interval '${end} hours'),
    'submitted',count(${alias}.stage),'correct',coalesce(sum(${alias}.correct),0),
    'total',coalesce(sum(cardinality(${alias}.answers)),0)) AS ${stage}`;
}

async function overview(db: PoolClient, space: string, user: string, owner: boolean) {
  const { rows: procedures } = await db.query(
    `SELECT g.release_id AS "releaseId",g.path_id AS "pathId",g.page_id AS "pageId",
       g.edition_id AS "editionId",g.title,g.approved_at AS "approvedAt",
       coalesce(p.working_copy,false) AS "workingCopy",
       coalesce(p.release_id=g.release_id AND NOT p.is_template AND NOT p.superseded,false) AS "agentReady",
       o.release_id IS NOT NULL AS "onboardViewers",f.release_id IS NOT NULL AS assessed,
       count(e.user_id)::int AS assigned,count(a.stage)::int AS acknowledged,
       ${stageStats('immediate', 'i')}, ${stageStats('delayed', 'd')}
     FROM procedure_guidance g
     LEFT JOIN guidance_pages p ON p.space_id=g.space_id AND p.id=g.page_id
     LEFT JOIN procedure_onboarding o ON o.release_id=g.release_id
     LEFT JOIN procedure_decision_forms f ON f.release_id=g.release_id
     LEFT JOIN procedure_enrollments e ON e.release_id=g.release_id
     LEFT JOIN procedure_responses a ON a.release_id=e.release_id AND a.user_id=e.user_id AND a.stage='ack'
     LEFT JOIN procedure_responses i ON i.release_id=e.release_id AND i.user_id=e.user_id AND i.stage='immediate'
     LEFT JOIN procedure_responses d ON d.release_id=e.release_id AND d.user_id=e.user_id AND d.stage='delayed'
     WHERE g.space_id=$1
     GROUP BY g.release_id,g.path_id,g.page_id,g.edition_id,g.title,g.approved_at,
       p.working_copy,p.release_id,p.is_template,p.superseded,o.release_id,f.release_id
     ORDER BY g.approved_at DESC,g.release_id`,
    [space],
  );
  const { rows: pending } = await db.query(
    `SELECT p.id,p.path_id AS "pathId",lp.title,u.name author FROM procedure_proposals p
     JOIN learning_paths lp ON lp.id=p.path_id AND lp.space_id=p.space_id JOIN users u ON u.id=p.author
     WHERE p.space_id=$1 AND p.decided_at IS NULL AND ($2 OR p.author=$3)
     ORDER BY p.submitted_at,p.id`,
    [space, owner, user],
  );
  const { rows: materials } = await db.query(
    `SELECT q.release_id AS "releaseId",q.path_id AS "pathId",q.kind,q.target_id AS id,q.reason,
       coalesce(p.title,lp.title,a.title,d.title,pe.snapshot->>'title','Unavailable material') AS title
     FROM procedure_repair_queue q
     LEFT JOIN pages p ON q.kind='page' AND p.id=q.target_id AND p.space_id=q.space_id
     LEFT JOIN learning_paths lp ON q.kind='path' AND lp.id=q.target_id AND lp.space_id=q.space_id
     LEFT JOIN h5p_activities a ON q.kind='activity' AND a.id=q.target_id AND a.space_id=q.space_id
     LEFT JOIN decks d ON q.kind='quiz' AND d.id=q.target_id AND d.space_id=q.space_id
     LEFT JOIN training_rules r ON q.kind='rule' AND r.id=q.target_id AND r.space_id=q.space_id
     LEFT JOIN path_editions pe ON pe.id=r.edition
     WHERE q.space_id=$1 ORDER BY q.kind,title,q.target_id,q.release_id`,
    [space],
  );
  const approved = await approvedProcedures(db, space);
  return { canApprove: owner, procedures, pending, materials, ...procedureConflicts(approved) };
}

// Exercise the same title and ID lookups used by MCP, in one authorized
// snapshot. Return verdicts only, never the alternate document or its ID.
async function checkGuidance(db: PoolClient, space: string, release: string) {
  const { rows: [source] } = await db.query(
    `SELECT page_id,path_id,title,markdown,edition_id FROM procedure_guidance
     WHERE space_id=$1 AND release_id=$2`,
    [space, release],
  );
  if (!source) throw new ContentError(404, 'Refresh alignment to check the current release.');
  const expected = `/app/space/${space}/paths?path=${source.path_id}&edition=${source.edition_id}`;
  async function matches(ref: string) {
    const page = await readGuidance(space, ref, db);
    return !!page && !page.superseded && page.releaseId === release && page.id === source.page_id &&
      page.title === source.title && page.markdown === source.markdown && page.url === expected;
  }
  return { byTitle: await matches(source.title), byId: await matches(source.page_id) };
}

export function alignmentRoutes(app: FastifyInstance) {
  const base = '/spaces/:spaceId/alignment';
  async function handle(req: FastifyRequest, reply: FastifyReply, mode: 'overview' | 'guidance' | 'repair') {
    reply.header('Cache-Control', 'private, no-store');
    const { spaceId, releaseId } = req.params as { spaceId: string; releaseId?: string };
    const role = await requireSpace(req, reply, spaceId, mode === 'repair' ? 'owner' : 'editor');
    if (!role || !(await requireSurface(reply, spaceId, 'paths'))) return;
    const user = req.user!.id;
    if (mcpActor.getStore() || delegatedUser(req) || presentedSession(req)?.userId !== user)
      return reply.code(403).send({ error: 'Open alignment in a personal workspace session.' });
    const db = await pool.connect();
    const write = req.method === 'POST';
    try {
      await db.query(
        write ? 'BEGIN ISOLATION LEVEL SERIALIZABLE' : 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY',
      );
      const member = await db.query(
        `SELECT 1 FROM memberships m JOIN settings s ON s.space_id=m.space_id
         WHERE m.space_id=$1 AND m.user_id=$2 AND m.role=$3 AND s.data @> '{"surfaces":{"paths":true}}'
         ${write ? 'FOR SHARE OF m,s' : ''}`,
        [spaceId, user, role],
      );
      if (!member.rowCount) throw new ContentError(403, 'Check your current access.');
      const result = mode === 'repair'
        ? await repair(db, targetSchema.parse(req.params), user, write, req.body)
        : mode === 'guidance'
          ? await checkGuidance(db, spaceId.toLowerCase(), z.string().uuid().toLowerCase().parse(releaseId))
          : await overview(db, spaceId, user, role === 'owner');
      await db.query('COMMIT');
      return result;
    } catch (error) {
      await db.query('ROLLBACK');
      if (error instanceof ContentError) return reply.code(error.status).send({ error: error.message });
      if (error instanceof z.ZodError)
        return reply.code(400).send({ error: 'Check the review and submitted choices.' });
      if (['40001', '23505', '40P01'].includes((error as { code: string }).code))
        return reply.code(409).send({ error: 'The review changed. Refresh and check the latest wording.' });
      throw error;
    } finally {
      db.release();
    }
  }
  app.get(base, (req, reply) => handle(req, reply, 'overview'));
  app.get(base + '/:releaseId/guidance', (req, reply) => handle(req, reply, 'guidance'));
  app.route({
    method: ['GET', 'POST'],
    url: base + '/:releaseId/:kind/:id',
    bodyLimit: 2 * 1024 * 1024,
    handler: (req, reply) => handle(req, reply, 'repair'),
  });
}
