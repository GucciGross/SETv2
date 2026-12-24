import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { presentedSession } from '../auth/session.js';
import { pool } from '../db.js';
import { readGuidance } from '../intelligence/guidance.js';
import { delegatedUser } from '../lib/delegation.js';
import { bus } from '../lib/events.js';
import { requireSpace } from '../lib/http.js';
import { mcpActor } from '../mcp/actor.js';
import { requireSurface } from '../surfaces.js';
import { windows } from './followups.js';
import { ContentError } from './editions.js';
import { approvedProcedures, procedureConflicts } from './procedureImpact.js';
import { repair, targetSchema } from './repairs.js';
import { learnerFollowUp } from './learners.js';
import { groupDirectory, groupScope, saveGroup, type GroupScope } from './groups.js';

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

async function overview(db: PoolClient, space: string, user: string, owner: boolean, scope?: GroupScope) {
  const { rows: procedures } = await db.query(
    `SELECT g.release_id AS "releaseId",g.path_id AS "pathId",coalesce(p.changed,g.page_id) AS "pageId",
       r.edition_id AS "editionId",r.title,r.approved_at AS "approvedAt",
       jsonb_array_length(v.snapshot->'lessons') AS "lessonCount",
       p.changed IS NOT NULL AS "workingCopy",coalesce(p.ready,false) AS "agentReady",
       o.release_id IS NOT NULL AS "onboardViewers",f.release_id IS NOT NULL AS assessed,
       count(e.user_id)::int AS assigned,count(a.stage)::int AS acknowledged,
       ${stageStats('immediate', 'i')}, ${stageStats('delayed', 'd')}
     FROM procedure_heads g JOIN procedure_releases r ON r.id=g.release_id
     JOIN path_editions v ON v.id=r.edition_id
     LEFT JOIN LATERAL (
       SELECT (array_agg(x.page_id ORDER BY x.page_id) FILTER(WHERE page.working_copy))[1] AS changed,
          bool_and(coalesce(page.release_id=x.release_id AND NOT page.is_template AND NOT page.superseded,false)) AS ready
       FROM procedure_guidance x LEFT JOIN guidance_pages page ON page.space_id=x.space_id AND page.id=x.page_id
       WHERE x.release_id=g.release_id
     ) p ON true
     LEFT JOIN procedure_onboarding o ON o.release_id=g.release_id
     LEFT JOIN procedure_decision_forms f ON f.release_id=g.release_id
     LEFT JOIN procedure_enrollments e ON e.release_id=g.release_id
       AND ($2::uuid[] IS NULL OR e.user_id=ANY($2::uuid[]))
     LEFT JOIN procedure_responses a ON a.release_id=e.release_id AND a.user_id=e.user_id AND a.stage='ack'
     LEFT JOIN procedure_responses i ON i.release_id=e.release_id AND i.user_id=e.user_id AND i.stage='immediate'
     LEFT JOIN procedure_responses d ON d.release_id=e.release_id AND d.user_id=e.user_id AND d.stage='delayed'
     WHERE g.space_id=$1
     GROUP BY g.release_id,g.path_id,g.page_id,r.id,v.id,
       p.changed,p.ready,o.release_id,f.release_id
     ORDER BY r.approved_at DESC,g.release_id`,
    [space, scope ? [...scope.report.keys()] : null],
  );
  if (scope) {
    const canReport = scope.groups.some(g => g.report);
    return {
      limited: true, canApprove: false, canReport, canAssign: scope.groups.some(g => g.assign),
      procedures: procedures.map(({ releaseId, title, approvedAt, assigned, acknowledged, immediate, delayed }) =>
        ({ releaseId, title, approvedAt, ...(canReport && { assigned, acknowledged, immediate, delayed }) })),
    };
  }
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
     LEFT JOIN decks d ON q.kind=d.kind AND d.id=q.target_id AND d.space_id=q.space_id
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
  const { rows } = await db.query(
    `SELECT page_id,path_id,title,markdown,edition_id FROM procedure_guidance
     WHERE space_id=$1 AND release_id=$2`,
    [space, release],
  );
  if (!rows.length) throw new ContentError(404, 'Refresh alignment to check the current release.');
  const expected = `/app/space/${space}/paths?path=${rows[0].path_id}&edition=${rows[0].edition_id}`;
  async function matches(source: typeof rows[number], ref: string) {
    const page = await readGuidance(space, ref, db);
    return !!page && !page.superseded && page.releaseId === release && page.id === source.page_id &&
      page.title === source.title && page.markdown === source.markdown && page.url === expected;
  }
  let byTitle = true, byId = true;
  for (const source of rows) {
    byTitle &&= await matches(source, source.title);
    byId &&= await matches(source, source.page_id);
  }
  return { byTitle, byId };
}

export function alignmentRoutes(app: FastifyInstance) {
  const base = '/spaces/:spaceId/alignment';
  async function handle(req: FastifyRequest, reply: FastifyReply, mode: 'overview' | 'guidance' | 'repair' | 'learners' | 'groups') {
    reply.header('Cache-Control', 'private, no-store');
    const { spaceId, releaseId } = req.params as { spaceId: string; releaseId?: string };
    const write = req.method === 'POST';
    const role = await requireSpace(req, reply, spaceId,
      mode === 'groups' || mode === 'repair' ? 'owner' : mode === 'guidance' ? 'editor' : 'viewer');
    if (!role || !(await requireSurface(reply, spaceId, 'paths'))) return;
    const user = req.user!.id;
    if (mcpActor.getStore() || delegatedUser(req) || presentedSession(req)?.userId !== user)
      return reply.code(403).send({ error: 'Open alignment in a personal workspace session.' });
    const db = await pool.connect();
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
      const scope = role === 'viewer' || (role === 'owner' && mode === 'learners' && !write)
        ? await groupScope(db, spaceId, user, role === 'owner', write) : undefined;
      let result;
      if (mode === 'groups') result = write ? await saveGroup(db, spaceId, user, req.body) : await groupDirectory(db, spaceId);
      else if (mode === 'repair') result = await repair(db, targetSchema.parse(req.params), user, write, req.body);
      else if (mode === 'overview') result = await overview(db, spaceId, user, role === 'owner', scope);
      else {
        const release = z.string().uuid().toLowerCase().parse(releaseId);
        result = mode === 'guidance' ? await checkGuidance(db, spaceId.toLowerCase(), release)
          : await learnerFollowUp(db, spaceId, release, user, role === 'owner', write, req.body, scope);
      }
      await db.query('COMMIT');
      if (write && mode === 'groups') bus.publish({ spaceId, type: 'access_changed', payload: {} });
      if (write && (mode === 'repair' || (result && 'added' in result && result.added)))
        bus.publish({ spaceId, type: 'training_changed', payload: {} });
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
  app.route({
    method: ['GET', 'POST'], url: base + '/groups',
    handler: (req, reply) => handle(req, reply, 'groups'),
  });
  app.get(base + '/:releaseId/guidance', (req, reply) => handle(req, reply, 'guidance'));
  app.route({
    method: ['GET', 'POST'],
    url: base + '/:releaseId/learners',
    handler: (req, reply) => handle(req, reply, 'learners'),
  });
  app.route({
    method: ['GET', 'POST'],
    url: base + '/:releaseId/:kind/:id',
    bodyLimit: 2 * 1024 * 1024,
    handler: (req, reply) => handle(req, reply, 'repair'),
  });
}
