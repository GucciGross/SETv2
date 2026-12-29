import { connections } from '../pages/connections.js';
import { setWriter } from '../pages/writer.js';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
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
import {
  ContentError,
  digestSchema,
  freezeEdition,
  previewSnapshot,
  snapshotSchema,
  type Actor,
} from './editions.js';
import { freezeLessons, needsEditor, type LessonPage } from './lessonContent.js';
import { compareProcedure, mapImpact } from './procedureImpact.js';
import { recallSchema } from './practice.js';
import { publishStudy, studyFormats, studyMaterials } from './procedureStudy.js';
import { evidenceForReview, validateSuggestion } from './sopEvidence.js';
import { recordSurfaceChange } from '../operations/surfaceEvents.js';

const uuid = z.string().uuid().toLowerCase();
const ids = (limit: number) =>
  z
    .array(uuid)
    .max(limit)
    .refine((a) => new Set(a).size === a.length)
    .transform((a) => a.sort());
const wording = z.string().min(1).max(200000);
const planSchema = z
  .object({
    suggestionId: uuid.optional(),
    markdown: wording.optional(),
    lessons: z
      .array(z.object({ pageId: uuid, markdown: wording, recall: recallSchema.strict().optional() }).strict())
      .min(1)
      .max(40)
      .optional(),
    append: z.literal(true).optional(),
    restoreEditionId: uuid.optional(),
    formats: studyFormats.optional(),
    // Request size is bounded at the route. Cap additions after resolving the current roster.
    assignees: ids(50000),
    excludeIds: ids(300),
    forms: decisionSchema.optional(),
    onboardViewers: z.boolean().optional(),
  })
  .strict()
  .refine(
    (p) =>
      (!p.append || p.lessons) &&
      [p.markdown, p.lessons, p.restoreEditionId].filter((v) => v !== undefined).length === 1,
  );
const command = z
  .object({ plan: planSchema, digest: digestSchema, requestId: uuid, proposalId: uuid.optional() })
  .strict();
type Plan = z.infer<typeof planSchema>;
type Context = Actor & { pathId: string; owner: boolean };
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const stale = () =>
  new ContentError(409, 'The source, dependencies or audience changed. Review the update again.');
const denied = () => new ContentError(403, 'This action requires a current personal workspace permission.');
type Path = {
  title: string;
  description: string;
  items: { pageId: string; note?: string; recall?: unknown }[];
  assignees: string[];
};
type Frozen = z.infer<typeof snapshotSchema>['lessons'][number];
const combined = (lessons: Pick<Frozen, 'title' | 'markdown'>[]) =>
  lessons.length === 1
    ? lessons[0].markdown
    : lessons.map((l, i) => `## ${i + 1}. ${l.title}\n\n${l.markdown}`).join('\n\n');

async function approvedEdition(db: PoolClient, c: Context, editionId: string) {
  const {
    rows: [edition],
  } = await db.query(
    `SELECT digest,snapshot FROM path_editions e WHERE e.id=$1 AND e.path_id=$2
     AND EXISTS (SELECT 1 FROM procedure_releases r WHERE r.edition_id=e.id AND r.space_id=$3 AND r.path_id=e.path_id)`,
    [editionId, c.pathId, c.spaceId],
  );
  if (!edition) throw stale();
  return { snapshot: snapshotSchema.parse(edition.snapshot), digest: edition.digest as string };
}

async function sourceFor(db: PoolClient, c: Context, write: boolean, plan?: Plan, lookup?: string) {
  const {
    rows: [path],
  } = await db.query<Path>(
    `SELECT title,description,items,assignees FROM learning_paths
     WHERE space_id=$1 AND id=$2 ${write ? 'FOR UPDATE' : ''}`,
    [c.spaceId, c.pathId],
  );
  if (
    !path ||
    !path.items.length ||
    path.items.length > 40 ||
    path.items.some((item) => !uuid.safeParse(item?.pageId).success)
  )
    throw new ContentError(409, 'Choose a path with 1–40 available lessons.');
  const current = path.items.map((item) => item.pageId.toLowerCase());
  const restored = plan?.restoreEditionId ? await approvedEdition(db, c, plan.restoreEditionId) : undefined;
  const ordered = restored?.snapshot.lessons ?? (plan?.append ? plan.lessons : undefined);
  const ids = ordered ? ordered.map((l) => l.pageId) : current;
  const involved = [...new Set([...current, ...ids, ...(lookup ? [lookup] : [])])];
  const { rows } = await db.query<LessonPage & { revision: string }>(
    `SELECT id,title,markdown,content,md5(jsonb_build_array(title,markdown)::text) AS revision
     FROM pages WHERE space_id=$1 AND id=ANY($2::uuid[])
     AND NOT is_template AND deleted_at IS NULL ORDER BY id ${write ? 'FOR UPDATE' : ''}`,
    [c.spaceId, involved],
  );
  const available = new Map(rows.map((page) => [page.id, page]));
  const pages = involved.map((id) => {
    const page = available.get(id);
    if (!page)
      throw new ContentError(409, 'A source page is unavailable. Restore missing lessons before approval.');
    return page;
  });
  if (
    !c.owner &&
    (!(await allowEdit(c.spaceId, c.userId, 'learning_paths', c.pathId, false, db)) ||
      !(await canEditLessons(db, c.spaceId, c.userId, pages)))
  )
    throw denied();
  const {
    rows: [head],
  } = await db.query(
    `SELECT r.id AS release_id,r.edition_id,r.markdown,r.title,r.approved_at,e.number,e.snapshot,e.digest AS edition_digest,
       EXISTS (SELECT 1 FROM guidance_pages g WHERE g.release_id=r.id AND g.working_copy) AS working_copy,
       ARRAY(SELECT user_id FROM procedure_enrollments WHERE release_id=r.id) assignees,
       EXISTS (SELECT 1 FROM procedure_onboarding WHERE release_id=r.id) onboard_viewers
       FROM procedure_heads h JOIN procedure_releases r ON r.id=h.release_id
       JOIN path_editions e ON e.id=r.edition_id
       WHERE h.space_id=$1 AND h.path_id=$2`,
    [c.spaceId, c.pathId],
  );
  const used = await db.query(
    `SELECT 1 FROM procedure_guidance WHERE space_id=$1 AND
    page_id=ANY($2::uuid[]) AND path_id<>$3 LIMIT 1`,
    [c.spaceId, involved, c.pathId],
  );
  if (used.rowCount) throw new ContentError(409, 'Use the original procedure path to update an approved lesson.');
  if ((head && !sameOrder(head.snapshot.lessons, current)) || ids[0] !== current[0]) throw stale();
  const retired = await db.query(
    `SELECT 1 FROM procedure_retired WHERE space_id=$1 AND
      ((kind='path' AND target_id=$2) OR (kind='page' AND target_id=ANY($3::uuid[])
        AND release_id IS DISTINCT FROM $4::uuid)) LIMIT 1`,
    [c.spaceId, c.pathId, involved, head?.release_id],
  );
  if (retired.rowCount) throw new ContentError(409, 'Review this material in its source procedure first.');
  const {
    rows: [latest],
  } = await db.query(
    `SELECT id,number,snapshot FROM path_editions WHERE path_id=$1 ORDER BY number DESC LIMIT 1`,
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
  const previous = new Map<string, Frozen>(
    (head?.snapshot ?? latest?.snapshot)?.lessons.map((l: Frozen) => [l.pageId, l]),
  );
  return { path, page: pages[0], pages, ids, current, restored, head, latest, members, previous };
}
function sameOrder(lessons: { pageId: string }[], ids: string[]) {
  return lessons.length === ids.length && lessons.every((item, i) => item.pageId === ids[i]);
}
async function canEditLessons(db: PoolClient, space: string, user: string, pages: LessonPage[]) {
  for (const page of pages) {
    if (!(await allowEdit(space, user, 'pages', page.id, false, db))) return false;
  }
  return true;
}
type Source = Awaited<ReturnType<typeof sourceFor>>;

export function validateAudience(ids: string[], members: { id: string; assigned: boolean }[]) {
  const eligible = new Map(members.map((m) => [m.id, m.assigned]));
  if (ids.some((id) => !eligible.has(id))) throw stale();
  if (ids.filter((id) => !eligible.get(id)).length > 100)
    throw new ContentError(400, 'Add up to 100 new learners per update.');
}

async function proposedEdition(db: PoolClient, c: Context, s: Source, plan: Plan) {
  const { path, pages, ids } = s;
  const edits: (LessonPage & { next: string })[] = [];
  if (s.restored) return { edits, candidate: s.restored };
  if (plan.append && (!s.head || ids.length <= s.current.length || s.current.some((id, i) => ids[i] !== id)))
    throw new ContentError(409, 'Keep the approved lessons in order and add new lessons at the end.');

  const requested = plan.lessons ?? [{ pageId: ids[0], markdown: plan.markdown!, recall: undefined }];
  if (!sameOrder(requested, ids)) throw new ContentError(409, 'Review every lesson in path order.');
  const proposals = new Map(requested.map((l) => [l.pageId, l.markdown]));
  if (requested.some((l) => proposals.get(l.pageId) !== l.markdown))
    throw new ContentError(400, 'Repeated lessons must have the same wording.');
  const drafts = pages.map((page) => {
    const next = proposals.get(page.id)!;
    if (next === page.markdown) return page;
    if (needsEditor(page))
      throw new ContentError(409, 'Edit rich blocks on the source page to preserve their formatting.');
    edits.push({ ...page, next });
    return { id: page.id, title: page.title, markdown: next };
  });
  // Lesson notes and recall keys from a live path have not been reviewed.
  const candidate = previewSnapshot(
    { title: path.title, description: '', items: requested.map(({ pageId, recall }) => ({ pageId, recall })) },
    await freezeLessons(db, c.spaceId, drafts),
  );
  return { edits, candidate };
}

async function preview(db: PoolClient, c: Context, s: Source, plan: Plan) {
  if (plan.suggestionId && plan.restoreEditionId) throw stale();
  const evidence = plan.suggestionId
    ? await validateSuggestion(db, c, plan.suggestionId, s.head?.release_id, s.ids) : undefined;
  const { pages, path, previous, members, head, latest } = s;
  validateAudience(plan.assignees, members);
  const { edits, candidate } = await proposedEdition(db, c, s, plan);
  const study = studyMaterials(candidate.snapshot, plan.formats);
  const lessons = candidate.snapshot.lessons.map((lesson) => {
    const live = pages.find((p) => p.id === lesson.pageId)!;
    const old = previous.get(lesson.pageId);
    const before = old?.markdown ?? live.markdown;
    const changes = compareProcedure(before, lesson.markdown);
    if (old && old.title !== lesson.title)
      changes.unshift(`Title changed from “${old.title}” to “${lesson.title}”.`);
    if (old && !isDeepStrictEqual(old.content, lesson.content))
      changes.unshift('Review the changed blocks and formatting.');
    return {
      ...lesson,
      before,
      changes,
      previousContent: old?.content,
      changesSource: edits.some((e) => e.id === lesson.pageId),
      ...(live.markdown !== before && { liveMarkdown: live.markdown }),
    };
  });
  const sources = pages.map((page) => {
    const l = lessons.find((lesson) => lesson.pageId === page.id);
    if (!l) {
      const old = previous.get(page.id)!;
      return { id: page.id, title: old.title, before: old.markdown, after: '' };
    }
    return {
      id: page.id,
      title: l.title,
      approvedTitle: head && previous.get(page.id)?.title,
      before: l.before,
      after: l.markdown,
    };
  });
  const withdrawn = pages.filter((p) => !s.ids.includes(p.id));
  const { materials, dependencies, conflicts, truncated } = await mapImpact(
    db,
    c.spaceId,
    sources,
    head?.release_id ?? null,
    plan.excludeIds,
    { withdrawn, sameEdition: head?.edition_digest === candidate.digest },
  );
  if (plan.excludeIds.some((id) => !materials.some((m) => m.id === id && !m.required))) throw stale();
  const withdrawsEvidence = !!evidence && materials.some(m => m.kind === 'page' && m.id === evidence.sourceId && !plan.excludeIds.includes(m.id));
  const digest = hash([
    c.spaceId,
    c.pathId,
    pages,
    path,
    head?.release_id,
    latest?.id,
    members,
    candidate.digest,
    materials,
    dependencies,
    conflicts,
    study,
    plan,
    ...(evidence ? [evidence.observationId, evidence.version, evidence.sourceRevision] : []),
  ]);
  const changes =
    lessons.length === 1 ? [...lessons[0].changes] : [`Review all ${lessons.length} lessons in order.`];
  if (head && !sameOrder(lessons, s.current)) {
    for (const [i, lesson] of lessons.entries()) {
      if (lesson.pageId !== s.current[i]) changes.push(`Add lesson ${i + 1} · ${lesson.title}`);
    }
    for (const [i, id] of s.current.entries()) {
      if (id !== lessons[i]?.pageId) changes.push(`Remove lesson ${i + 1} · ${previous.get(id)?.title}`);
    }
  }
  if (path.items.some((item) => item.note || item.recall))
    changes.unshift('The procedure omits live lesson notes and recall keys.');
  const omitted = lessons.filter((l, i) => !l.recall && head?.snapshot.lessons[i]?.recall);
  if (omitted.length)
    changes.push(
      `${omitted.length} previously approved practice ${omitted.length === 1 ? 'question is' : 'questions are'} omitted from this release.`,
    );
  if (plan.restoreEditionId) changes.unshift('This reissues the approved edition and keeps current page drafts.');
  return {
    snapshot: candidate,
    edits,
    review: {
      digest,
      ...(withdrawsEvidence && { withdrawsEvidence }),
      before: combined(lessons.map((l) => ({ title: l.title, markdown: l.before }))),
      materials,
      dependencies,
      conflicts,
      truncated,
      changes,
      lessons,
      study,
      ...(lessons.length === 1 &&
        lessons[0].liveMarkdown !== undefined && { liveMarkdown: lessons[0].liveMarkdown }),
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
  const { lessons } = prepared.snapshot.snapshot;
  if (!sameOrder(lessons, s.current)) {
    // The live prefix keeps its original positions and historical progress.
    // A procedure can only grow at the end or reissue a reviewed edition.
    const items = lessons.map(({ pageId }, i) => (pageId === s.current[i] ? path.items[i] : { pageId }));
    await db.query('UPDATE learning_paths SET items=$3 WHERE space_id=$1 AND id=$2', [
      spaceId,
      pathId,
      JSON.stringify(items),
    ]);
  }
  for (const { next, ...page } of prepared.edits) {
    await db.query(
      `INSERT INTO page_versions(page_id,space_id,title,markdown,edited_by,result_markdown)
      VALUES($1,$2,$3,$4,$5,$6)`,
      [page.id, spaceId, page.title, page.markdown, userId, next],
    );
    await db.query('UPDATE pages SET markdown=$2,content=$3,updated_at=now() WHERE id=$1', [
      page.id,
      next,
      JSON.stringify(mdToDoc(next)),
    ]);
    await syncLinks(page.id, spaceId, next, async (sql, values) => (await db.query(sql, values)).rows);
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
      lessons.length === 1 ? lessons[0].title : prepared.snapshot.snapshot.title,
      combined(lessons),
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
  if (plan.suggestionId) {
    const linked = await db.query(`UPDATE sop_suggestions SET accepted_release_id=$4
      WHERE space_id=$1 AND path_id=$2 AND id=$3 AND accepted_release_id IS NULL AND dismissed_at IS NULL`,
      [spaceId, pathId, plan.suggestionId, release.id]);
    if (!linked.rowCount) throw stale();
  }
  await db.query(
    `INSERT INTO procedure_heads(space_id,page_id,path_id,release_id) VALUES($1,$2,$3,$4)
    ON CONFLICT (page_id) DO UPDATE SET release_id=excluded.release_id`,
    [spaceId, page.id, pathId, release.id],
  );
  if (plan.restoreEditionId) {
    await db.query(
      `INSERT INTO procedure_source_versions(release_id,page_id,revision)
      SELECT DISTINCT ON (v.page_id) $1,v.page_id,v.revision
      FROM procedure_releases r JOIN procedure_source_versions v ON v.release_id=r.id
      WHERE r.edition_id=$2 AND r.space_id=$3 ORDER BY v.page_id,r.approved_at DESC`,
      [release.id, edition.id, spaceId],
    );
  } else {
    await db.query(
      `INSERT INTO procedure_source_versions(release_id,page_id,revision)
      SELECT $1,id,md5(jsonb_build_array(title,markdown,content)::text)
      FROM pages WHERE id=ANY($2::uuid[]) AND space_id=$3`,
      [release.id, s.ids, spaceId],
    );
  }
  await publishStudy(db, spaceId, page.id, release.id, prepared.review.study);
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
  await db.query(`INSERT INTO activities(space_id,user_id,type,payload) VALUES($1,$2,'procedure_approved',$3)`, [
    spaceId,
    userId,
    { pathId, releaseId: release.id, editionId: edition.id },
  ]);
  await recordSurfaceChange(db, spaceId, 'procedure', release.id, undefined, 'create', release.id);
  return release;
}

type Action = 'open' | 'preview' | 'submit' | 'activate' | 'reject' | 'dismiss';
async function apply(db: PoolClient, c: Context, action: Action, body: unknown) {
  if ((action === 'activate' || action === 'reject') && !c.owner) throw denied();
  const commandInput = action === 'submit' || action === 'activate' ? command.parse(body) : undefined;
  const proposed = action === 'preview' ? planSchema.parse(body) : commandInput?.plan;
  const lookup = action === 'open' ? z.object({ lessonId: uuid.optional() }).parse(body).lessonId : undefined;
  const s = await sourceFor(db, c, action !== 'open' && action !== 'preview', proposed, lookup);
  const { page, head, members } = s;
  function sourceLesson(id: string) {
    const lesson = s.pages.find((p) => p.id === id)!;
    return { pageId: id, title: lesson.title, markdown: lesson.markdown, native: needsEditor(lesson) };
  }
  if (lookup) return { lesson: sourceLesson(lookup) };
  // A proposed edition never includes unrelated titles or personal details.
  // Re-read links on each review, independently of the material approval digest.
  async function linked(review: Preview['review'], plan: Plan) {
    const activities = review.materials
      .filter(m => m.kind === 'activity' && !plan.excludeIds.includes(m.id))
      .map(m => m.id);
    const evidence = plan.suggestionId && await evidenceForReview(db, c, { suggestion: plan.suggestionId });
    return { ...review, ...(evidence && { evidence }),
      connections: await connections(db, c.spaceId, s.pages.map(p => p.id), activities) };
  }
  if (action === 'dismiss') {
    const { suggestionId } = z.object({ suggestionId: uuid }).strict().parse(body);
    const result = await db.query(`UPDATE sop_suggestions SET dismissed_at=coalesce(dismissed_at,now())
      WHERE id=$1 AND path_id=$2 AND space_id=$3 AND (author=$4 OR $5) AND accepted_release_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM procedure_proposals pp WHERE pp.path_id=$2 AND pp.decided_at IS NULL
        AND pp.plan->>'suggestionId'=$1::text)`, [suggestionId, c.pathId, c.spaceId, c.userId, c.owner]);
    if (!result.rowCount) throw stale();
    return { dismissed: true };
  }
  const {
    rows: [pending],
  } = await db.query(
    `SELECT p.id,p.author AS author_id,u.name author,p.plan,p.preview
     FROM procedure_proposals p JOIN users u ON u.id=p.author
     WHERE p.path_id=$1 AND p.decided_at IS NULL`,
    [c.pathId],
  );
  if (action === 'open') {
    const { rows: editions } = await db.query(
      `SELECT e.id,e.number,e.published_at AS "publishedAt",jsonb_array_length(e.snapshot->'lessons') AS "lessonCount"
       FROM path_editions e
       WHERE e.path_id=$1 AND EXISTS (SELECT 1 FROM procedure_releases r
         WHERE r.edition_id=e.id AND r.path_id=$1 AND r.space_id=$2)
       ORDER BY e.number DESC LIMIT 40`,
      [c.pathId, c.spaceId],
    );
    const lessons = s.ids.map(sourceLesson);
    const suggestions = head && !pending ? (await db.query(`SELECT x.id,x.page_id AS "pageId",x.reason,x.markdown,
        p.title,p.history_id<>x.history_id AS stale,u.name AS author,x.agent_id IS NOT NULL AS "fromAgent",
        x.created_at AS "createdAt",src.id AS "sourceId",src.notebook_id AS "notebookId",x.observation_id
      FROM sop_suggestions x JOIN pages p ON p.id=x.page_id AND p.space_id=x.space_id
      JOIN users u ON u.id=x.author LEFT JOIN sources src ON src.id=x.source_id
      WHERE x.space_id=$1 AND x.path_id=$2 AND x.release_id=$3 AND x.dismissed_at IS NULL AND (x.author=$4 OR $5)
      ORDER BY x.created_at DESC,x.id LIMIT 10`, [c.spaceId, c.pathId, head.release_id, c.userId, c.owner])).rows : [];
    for (const item of suggestions) {
      if (item.observation_id) {
        item.evidence = await evidenceForReview(db, c, { suggestion: item.id });
        item.stale ||= item.evidence?.status !== 'current';
      }
      delete item.observation_id;
    }
    return {
      ...(suggestions.length && { suggestions }),
      source: {
        pageId: page.id,
        title: lessons.length > 1 ? s.path.title : page.title,
        markdown: combined(lessons),
        lessons,
      },
      editions,
      active: head
        ? {
            id: head.release_id,
            editionId: head.edition_id,
            number: head.number,
            markdown: head.markdown,
            lessons: head.snapshot.lessons,
            approvedAt: head.approved_at,
            evidence: await evidenceForReview(db, c, { release: head.release_id }),
            workingCopy: head.working_copy,
            onboardViewers: head.onboard_viewers,
          }
        : null,
      eligible: members.map(({ id, name, assigned }) => ({ id, name, assigned })),
      canApprove: c.owner,
      pending:
        pending && (c.owner || pending.author_id === c.userId)
          ? { id: pending.id, author: pending.author, plan: pending.plan, preview: await linked(pending.preview, pending.plan) }
          : null,
    };
  }
  if (action === 'preview') return linked((await preview(db, c, s, proposed!)).review, proposed!);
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
  const input = commandInput!;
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
  if (submit && (pending || proposalId)) throw new ContentError(409, 'A procedure is already waiting for review.');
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
    (!(await canEditLessons(db, c.spaceId, pending.author_id, s.pages)) ||
      !(await allowEdit(c.spaceId, pending.author_id, 'learning_paths', c.pathId, false, db)))
  )
    throw stale();
  const prepared = await preview(db, c, s, plan);
  if (prepared.review.digest !== digest || prepared.review.truncated) throw stale();
  if (prepared.review.withdrawsEvidence)
    throw new ContentError(409, 'Keep the cited source available or choose different evidence for this update.');
  if (prepared.review.conflicts.length)
    throw new ContentError(409, 'Resolve conflicting instructions between lessons first.');
  if (prepared.review.dependencies.some((d) => d.conflict))
    throw new ContentError(409, 'Resolve the disagreement with the other approved procedure first.');
  if (submit) {
    const result = await db.query(
      `INSERT INTO procedure_proposals(space_id,path_id,author,request_id,fingerprint,plan,preview,suggestion_id)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [c.spaceId, c.pathId, c.userId, requestId, fingerprint, plan, prepared.review, plan.suggestionId],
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
  const affected = new Set(s.pages.map((p) => p.id));
  for (const target of prepared.review.materials) {
    if (target.kind === 'page' && !plan.excludeIds.includes(target.id)) affected.add(target.id);
  }
  return { id: release.id, editionId: release.editionId, pageId: page.id, pageIds: [...affected] };
}

export function procedureRoutes(app: FastifyInstance) {
  const route = '/paths/:id/procedure';
  for (const action of ['open', 'preview', 'submit', 'activate', 'reject', 'dismiss'] as const) {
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
              await setWriter(db);
              const result = await apply(
                db,
                { spaceId: access.spaceId, pathId, userId, owner: access.role === 'owner' },
                action,
                action === 'open' ? req.query : req.body,
              );
              await db.query('COMMIT');
              if ('pageId' in result) {
                bus.publish({
                  spaceId: access.spaceId,
                  type: 'page_updated',
                  payload: { pathId, pageId: result.pageId, pageIds: result.pageIds },
                });
                return { id: result.id, editionId: result.editionId };
              }
              return result;
            } catch (error) {
              await db.query('ROLLBACK');
              if (error instanceof ContentError) return reply.code(error.status).send({ error: error.message });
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
