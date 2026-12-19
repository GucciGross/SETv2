import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { presentedSession } from '../auth/session.js';
import { pool } from '../db.js';
import { delegatedUser } from '../lib/delegation.js';
import { bus } from '../lib/events.js';
import { requireResourceSpace } from '../lib/http.js';
import { mdToDoc } from '../lib/markdown.js';
import { mcpActor } from '../mcp/actor.js';
import { syncLinks } from '../pages/routes.js';
import { allowEdit } from '../spaces/resource-rules.js';
import { requireSurface } from '../surfaces.js';
import { decisionSchema, enrollDecisions } from './decisions.js';
import { DocumentError } from './documents.js';
import { ContentError, digestSchema, freezeEdition, previewSnapshot, type Actor } from './editions.js';
import { compareProcedure, mapImpact } from './procedureImpact.js';

const uuid = z.string().uuid().toLowerCase();
const ids = (limit: number) =>
  z
    .array(uuid)
    .max(limit)
    .refine((a) => new Set(a).size === a.length)
    .transform((a) => a.sort());
const planSchema = z
  .object({
    markdown: z.string().min(1).max(200000),
    // Request size is bounded at the route. Cap additions after resolving the current roster.
    assignees: ids(50000),
    excludeIds: ids(300),
    forms: decisionSchema.optional(),
    onboardViewers: z.boolean().optional(),
  })
  .strict();
const command = z
  .object({ plan: planSchema, digest: digestSchema, requestId: uuid, proposalId: uuid.optional() })
  .strict();
type Plan = z.infer<typeof planSchema>;
type Context = Actor & { pathId: string; owner: boolean };
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const stale = () =>
  new ContentError(409, 'The source, dependencies or audience changed. Review the update again.');
const denied = () => new ContentError(403, 'This action requires a current personal workspace permission.');

async function sourceFor(db: PoolClient, c: Context, write: boolean) {
  const {
    rows: [path],
  } = await db.query(
    `SELECT title,description,items,assignees FROM learning_paths
     WHERE space_id=$1 AND id=$2 ${write ? 'FOR UPDATE' : ''}`,
    [c.spaceId, c.pathId],
  );
  if (!path || path.items.length !== 1 || !uuid.safeParse(path.items[0]?.pageId).success)
    throw new ContentError(409, 'Choose a path with one text lesson to prepare a procedure.');
  const {
    rows: [page],
  } = await db.query(
    `SELECT id,title,markdown,content FROM pages WHERE space_id=$1 AND id=$2
     AND NOT is_template AND deleted_at IS NULL ${write ? 'FOR UPDATE' : ''}`,
    [c.spaceId, path.items[0].pageId],
  );
  if (!page) throw new ContentError(409, 'The source page is unavailable.');
  if (!c.owner && !(await allowEdit(c.spaceId, c.userId, 'pages', page.id, false, db))) throw denied();
  const {
    rows: [head],
  } = await db.query(
    `SELECT g.*,e.number,
       ARRAY(SELECT user_id FROM procedure_enrollments WHERE release_id=g.release_id) assignees,
       EXISTS (SELECT 1 FROM procedure_onboarding WHERE release_id=g.release_id) onboard_viewers
       FROM procedure_guidance g
      JOIN path_editions e ON e.id=g.edition_id
      WHERE g.space_id=$1 AND (g.page_id=$2 OR g.path_id=$3)`,
    [c.spaceId, page.id, c.pathId],
  );
  if (head && (head.path_id !== c.pathId || head.page_id !== page.id))
    throw new ContentError(409, 'Use the original procedure path to update this page.');
  const retired = await db.query(
    `SELECT 1 FROM procedure_retired WHERE space_id=$1 AND
      ((kind='path' AND target_id=$2) OR (kind='page' AND target_id=$3)) LIMIT 1`,
    [c.spaceId, c.pathId, page.id],
  );
  if (retired.rowCount) throw new ContentError(409, 'Review this material in its source procedure first.');
  const {
    rows: [latest],
  } = await db.query(
    `SELECT id,number,snapshot->'lessons'->0 lesson FROM path_editions
      WHERE path_id=$1 ORDER BY number DESC LIMIT 1`,
    [c.pathId],
  );
  const { rows: members } = await db.query(
    `SELECT m.user_id id,u.name,m.role,m.membership_version,
       CASE WHEN $2::uuid[] IS NOT NULL THEN m.user_id=ANY($2::uuid[])
       ELSE m.user_id=ANY($3::uuid[]) OR EXISTS (SELECT 1 FROM edition_assignments a
         WHERE a.edition_id=$4 AND a.user_id=m.user_id) END assigned
     FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.space_id=$1 ORDER BY m.user_id
     ${write ? 'FOR SHARE OF m' : ''}`,
    [c.spaceId, head?.assignees ?? null, path.assignees, latest?.id],
  );
  const actor = members.find((m) => m.id === c.userId);
  if (!actor || actor.role === 'viewer' || c.owner !== (actor.role === 'owner')) throw denied();
  const before: string =
    head?.markdown ?? (latest?.lesson?.pageId === page.id ? latest.lesson.markdown : page.markdown);
  return { path, page, head, latest, members, before };
}
type Source = Awaited<ReturnType<typeof sourceFor>>;

export function validateAudience(ids: string[], members: { id: string; assigned: boolean }[]) {
  const eligible = new Map(members.map((m) => [m.id, m.assigned]));
  if (ids.some((id) => !eligible.has(id))) throw stale();
  if (ids.filter((id) => !eligible.get(id)).length > 100)
    throw new ContentError(400, 'Add up to 100 new learners per update.');
}

async function preview(db: PoolClient, c: Context, s: Source, plan: Plan) {
  const { page, path, before, members, head, latest } = s;
  validateAudience(plan.assignees, members);
  if (page.markdown !== plan.markdown && page.content !== null) {
    const check = await db.query('SELECT $1::jsonb=$2::jsonb same', [
      JSON.stringify(page.content),
      JSON.stringify(mdToDoc(page.markdown)),
    ]);
    if (!check.rows[0].same)
      throw new ContentError(409, 'Edit rich blocks on the source page before reviewing a text release.');
  }
  // The release carries only reviewed text. Old live notes and answer keys
  // remain on the original path, never in a new edition of changed wording.
  const snapshot = previewSnapshot({ title: path.title, description: '', items: [{ pageId: page.id }] }, [
    { id: page.id, title: page.title, markdown: plan.markdown },
  ]);
  const { materials, dependencies, truncated } = await mapImpact(
    db,
    c.spaceId,
    { id: page.id, title: page.title, approvedTitle: head?.title, before, after: plan.markdown },
    head?.release_id ?? null,
    plan.excludeIds,
  );
  if (plan.excludeIds.some((id) => !materials.some((m) => m.id === id && !m.required))) throw stale();
  const digest = hash([
    c.spaceId,
    c.pathId,
    page.id,
    page.title,
    page.markdown,
    path,
    head?.release_id,
    latest?.id,
    members,
    snapshot.digest,
    materials,
    dependencies,
    plan,
  ]);
  const changes = compareProcedure(before, plan.markdown);
  if (path.items[0].note || path.items[0].recall)
    changes.unshift('The text edition omits the old lesson note and recall key.');
  return {
    snapshot,
    review: {
      digest,
      before,
      materials,
      dependencies,
      truncated,
      changes,
      ...(page.markdown !== before ? { liveMarkdown: page.markdown } : {}),
    },
  };
}
type Preview = Awaited<ReturnType<typeof preview>>;

async function activate(
  db: PoolClient,
  c: Context,
  s: Source,
  prepared: Preview,
  input: z.infer<typeof command>,
  fingerprint: string,
) {
  const { page, path, head, latest } = s;
  const { plan, digest, requestId } = input;
  const { materials } = prepared.review;
  const { spaceId, pathId, userId } = c;
  if (page.markdown !== plan.markdown) {
    await db.query(
      `INSERT INTO page_versions(page_id,space_id,title,markdown,edited_by,result_markdown)
      VALUES($1,$2,$3,$4,$5,$6)`,
      [page.id, spaceId, page.title, page.markdown, userId, plan.markdown],
    );
    await db.query('UPDATE pages SET markdown=$2,content=$3,updated_at=now() WHERE id=$1', [
      page.id,
      plan.markdown,
      JSON.stringify(mdToDoc(plan.markdown)),
    ]);
    await syncLinks(
      page.id,
      spaceId,
      plan.markdown,
      async (sql, values) => (await db.query(sql, values)).rows,
    );
  }
  const { edition } = await freezeEdition(db, c, pathId, prepared.snapshot, (latest?.number ?? 0) + 1);
  const {
    rows: [release],
  } = await db.query(
    `INSERT INTO procedure_releases(space_id,page_id,path_id,edition_id,predecessor_id,title,markdown,
       digest,request_id,fingerprint,approved_by,assignees)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id,edition_id AS "editionId"`,
    [
      spaceId,
      page.id,
      pathId,
      edition.id,
      head?.release_id,
      page.title,
      plan.markdown,
      digest,
      requestId,
      fingerprint,
      userId,
      plan.assignees,
    ],
  );
  await db.query(
    `INSERT INTO procedure_materials(release_id,kind,target_id,revision,reason,excluded)
    SELECT $1,kind,id,revision,reason,id=ANY($3::uuid[]) FROM jsonb_to_recordset($2::jsonb)
    AS x(kind text,id uuid,revision text,reason text)`,
    [release.id, JSON.stringify(materials), plan.excludeIds],
  );
  await db.query(
    `INSERT INTO procedure_heads(space_id,page_id,path_id,release_id) VALUES($1,$2,$3,$4)
    ON CONFLICT (page_id) DO UPDATE SET release_id=excluded.release_id`,
    [spaceId, page.id, pathId, release.id],
  );
  const targets = (kind: string) =>
    materials.filter((m) => m.kind === kind && !plan.excludeIds.includes(m.id)).map((m) => m.id);
  await db.query('UPDATE training_rules SET enabled=false WHERE space_id=$1 AND id=ANY($2::uuid[])', [
    spaceId,
    targets('rule'),
  ]);
  // Revoke existing player grants as well as removing obsolete launches.
  await db.query(
    `UPDATE h5p_activities SET published_revision=NULL,access_epoch=access_epoch+1,updated_at=now()
    WHERE space_id=$1 AND id=ANY($2::uuid[])`,
    [spaceId, targets('activity')],
  );
  await db.query(
    `INSERT INTO edition_assignments(edition_id,user_id,assigned_by)
    SELECT $1,u,$2 FROM unnest($3::uuid[]) u ON CONFLICT DO NOTHING`,
    [edition.id, userId, plan.assignees],
  );
  await enrollDecisions(db, release.id, plan.assignees, plan.forms, plan.onboardViewers);
  await db.query(
    `INSERT INTO notifications(space_id,user_id,type,payload)
    SELECT $1,u,'assigned',jsonb_build_object('pathId',$2::text,'editionId',$3::text,'title',$4::text,'releaseId',$5::text)
    FROM unnest($6::uuid[]) u`,
    [spaceId, pathId, edition.id, path.title, release.id, plan.assignees],
  );
  await db.query(
    `INSERT INTO activities(space_id,user_id,type,payload) VALUES($1,$2,'procedure_approved',$3)`,
    [spaceId, userId, { pathId, releaseId: release.id, editionId: edition.id }],
  );
  return release;
}

type Action = 'open' | 'preview' | 'submit' | 'activate' | 'reject';
async function apply(db: PoolClient, c: Context, action: Action, body: unknown) {
  if ((action === 'activate' || action === 'reject') && !c.owner) throw denied();
  const s = await sourceFor(db, c, action !== 'open' && action !== 'preview');
  const { page, head, members } = s;
  const {
    rows: [pending],
  } = await db.query(
    `SELECT p.id,p.author AS author_id,u.name author,p.plan,p.preview
     FROM procedure_proposals p JOIN users u ON u.id=p.author
     WHERE p.path_id=$1 AND p.decided_at IS NULL`,
    [c.pathId],
  );
  if (action === 'open')
    return {
      source: { pageId: page.id, title: page.title, markdown: page.markdown },
      active: head
        ? {
            id: head.release_id,
            editionId: head.edition_id,
            number: head.number,
            markdown: head.markdown,
            approvedAt: head.approved_at,
            onboardViewers: head.onboard_viewers,
          }
        : null,
      eligible: members.map(({ id, name, assigned }) => ({ id, name, assigned })),
      canApprove: c.owner,
      pending:
        pending && (c.owner || pending.author_id === c.userId)
          ? { id: pending.id, author: pending.author, plan: pending.plan, preview: pending.preview }
          : null,
    };
  if (action === 'preview') return (await preview(db, c, s, planSchema.parse(body))).review;
  if (action === 'reject') {
    const { proposalId } = z.object({ proposalId: uuid }).strict().parse(body);
    const result = await db.query(
      `UPDATE procedure_proposals SET decided_by=$3,
       decided_at=coalesce(decided_at,now()),plan=NULL,preview=NULL
       WHERE path_id=$1 AND id=$2 AND release_id IS NULL AND (decided_by IS NULL OR decided_by=$3)`,
      [c.pathId, proposalId, c.userId],
    );
    if (!result.rowCount) throw stale();
    return { ok: true };
  }
  const input = command.parse(body);
  const { plan, requestId, digest, proposalId } = input;
  const fingerprint = hash([c.pathId, input]);
  const submit = action === 'submit';
  const {
    rows: [existing],
  } = await db.query(
    submit
      ? 'SELECT id,fingerprint FROM procedure_proposals WHERE space_id=$1 AND author=$2 AND request_id=$3'
      : 'SELECT id,edition_id AS "editionId",fingerprint FROM procedure_releases WHERE space_id=$1 AND approved_by=$2 AND request_id=$3',
    [c.spaceId, c.userId, requestId],
  );
  if (existing) {
    if (existing.fingerprint !== fingerprint) throw stale();
    return submit ? { id: existing.id } : { id: existing.id, editionId: existing.editionId };
  }
  if (submit && (pending || proposalId))
    throw new ContentError(409, 'A procedure is already waiting for review.');
  if (
    !submit &&
    (proposalId !== pending?.id ||
      (pending &&
        (pending.preview.digest !== digest ||
          !members.some((m) => m.id === pending.author_id && m.role !== 'viewer'))))
  )
    throw stale();
  if (
    pending &&
    (!(await allowEdit(c.spaceId, pending.author_id, 'pages', page.id, false, db)) ||
      !(await allowEdit(c.spaceId, pending.author_id, 'learning_paths', c.pathId, false, db)))
  )
    throw stale();
  const prepared = await preview(db, c, s, plan);
  if (prepared.review.digest !== digest || prepared.review.truncated) throw stale();
  if (prepared.review.dependencies.some((d) => d.conflict))
    throw new ContentError(409, 'Resolve the disagreement with the other approved procedure first.');
  if (submit) {
    const result = await db.query(
      `INSERT INTO procedure_proposals(space_id,path_id,author,request_id,fingerprint,plan,preview)
      VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [c.spaceId, c.pathId, c.userId, requestId, fingerprint, plan, prepared.review],
    );
    await db.query(
      `INSERT INTO notifications(space_id,user_id,type,payload)
       SELECT space_id,user_id,'procedure_review',$2 FROM memberships WHERE space_id=$1 AND role='owner'`,
      [c.spaceId, { pathId: c.pathId, proposalId: result.rows[0].id, title: s.path.title }],
    );
    return result.rows[0];
  }
  const release = await activate(db, c, s, prepared, input, fingerprint);
  if (pending)
    await db.query(
      `UPDATE procedure_proposals SET decided_by=$2,decided_at=now(),release_id=$3,
    plan=NULL,preview=NULL WHERE id=$1`,
      [pending.id, c.userId, release.id],
    );
  return { id: release.id, editionId: release.editionId, pageId: page.id };
}

export function procedureRoutes(app: FastifyInstance) {
  const route = '/paths/:id/procedure';
  for (const action of ['open', 'preview', 'submit', 'activate', 'reject'] as const) {
    app.route({
      method: action === 'open' ? 'GET' : 'POST',
      url: route + (action === 'open' ? '' : '/' + action),
      bodyLimit: 2 * 1024 * 1024,
      async handler(req: FastifyRequest, reply: FastifyReply) {
        reply.header('Cache-Control', 'private, no-store');
        const pathId = (req.params as { id: string }).id;
        const access = await requireResourceSpace(req, reply, 'learning_paths', pathId, 'editor');
        if (!access || !(await requireSurface(reply, access.spaceId, 'paths'))) return;
        const userId = req.user!.id;
        if (mcpActor.getStore() || delegatedUser(req) || presentedSession(req)?.userId !== userId)
          return reply.code(403).send({ error: denied().message });
        const db = await pool.connect();
        try {
          for (let attempt = 0; ; attempt++) {
            try {
              await db.query(
                action === 'activate'
                  ? 'BEGIN ISOLATION LEVEL SERIALIZABLE'
                  : 'BEGIN ISOLATION LEVEL REPEATABLE READ',
              );
              const result = await apply(
                db,
                { spaceId: access.spaceId, pathId, userId, owner: access.role === 'owner' },
                action,
                req.body,
              );
              await db.query('COMMIT');
              if ('pageId' in result) {
                bus.publish({
                  spaceId: access.spaceId,
                  type: 'page_updated',
                  payload: { pathId, pageId: result.pageId },
                });
                return { id: result.id, editionId: result.editionId };
              }
              return result;
            } catch (error) {
              await db.query('ROLLBACK');
              if (error instanceof ContentError)
                return reply.code(error.status).send({ error: error.message });
              if (error instanceof DocumentError) return reply.code(400).send({ error: error.message });
              if (error instanceof z.ZodError)
                return reply
                  .code(400)
                  .send({ error: 'Check the text, audience and distinct decision scenarios.' });
              if (['40001', '23505', '40P01'].includes((error as { code: string }).code)) {
                if (!attempt) continue;
                return reply.code(409).send({ error: stale().message });
              }
              throw error;
            }
          }
        } finally {
          db.release();
        }
      },
    });
  }
}
