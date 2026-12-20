import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { one, pool, q } from '../db.js';
import { recordActivity } from '../team/activity.js';
import { trainingSchema, prepare } from './import.js';
import { DocumentError } from './documents.js';
import { freezeLessons, type LessonPage, type FrozenPage } from './lessonContent.js';
import { procedurePaths } from './procedureScope.js';

export class ContentError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export const courseSchema = trainingSchema.omit({ requestId: true, draftVersion: true });
// Only the server constructs the frozen document. No client can submit
// arbitrary editor JSON to a publishing or procedure endpoint.
export const frozenLessonSchema = courseSchema.shape.lessons.element.extend({
  pageId: z.string().uuid(),
  content: z.object({ type: z.literal('doc'), content: z.array(z.unknown()) }).optional(),
});
export const snapshotSchema = courseSchema.extend({ lessons: frozenLessonSchema.array().min(1).max(40) });
export const digestSchema = z.string().regex(/^[0-9a-f]{64}$/);
export type Actor = { spaceId: string; userId: string };
type Snapshot = z.infer<typeof snapshotSchema>;
type Step = { pageId: string; note?: string; recall?: unknown };
type Path = { title: string; description: string | null; items: Step[] };

// Parse into a stable key order before hashing, including repeated page IDs,
// step notes and questions. JSONB key order is not a canonical wire format.
export function previewSnapshot(path: Path, pages: FrozenPage[]) {
  const byId = new Map(pages.map(p => [p.id, p]));
  const parsed = snapshotSchema.safeParse({
    title: path.title, description: path.description ?? '',
    lessons: path.items.map(({ pageId, note, recall }) => {
      const page = byId.get(pageId.toLowerCase());
      return { pageId: page?.id, title: page?.title, markdown: page?.markdown, note, recall, content: page?.content };
    }),
  });
  if (!parsed.success) throw new ContentError(409, 'Check the path title and 1–40 available lessons before publishing.');
  const snapshot = parsed.data;
  if (snapshot.lessons.reduce((n,l) => n + l.markdown.length, 0) > 200000 ||
      Buffer.byteLength(JSON.stringify(snapshot)) > 2 * 1024 * 1024)
    throw new DocumentError('Keep the full edition within 200,000 characters and 2 MiB of formatted content.');
  prepare(snapshot.lessons.filter(lesson => !lesson.content));
  return { snapshot, digest: createHash('sha256').update(JSON.stringify(snapshot)).digest('hex') };
}

export function changedLessons(current: Snapshot, previous: Snapshot) {
  const before = snapshotSchema.parse(previous);
  return Array.from({ length: Math.max(current.lessons.length, before.lessons.length) }, (_, i) => i)
    .filter(i => canonical(current.lessons[i]) !== canonical(before.lessons[i]));
}

function canonical(value: unknown) {
  return JSON.stringify(value, (_, item) => item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.entries(item).sort(([a],[b]) => a.localeCompare(b))) : item);
}

const metadata = 'id, number, digest, published_at AS "publishedAt"';
const missing = () => new ContentError(404, 'Course or edition not found.');

// Caller holds the path lock. A new rollout can reuse the same immutable text.
export async function freezeEdition(client: PoolClient, actor: Actor, pathId: string,
  candidate: ReturnType<typeof previewSnapshot>, next: number) {
  const values = [pathId, candidate.digest];
  const saved = await client.query(
    `INSERT INTO path_editions(path_id, digest, number, snapshot, published_by)
     VALUES ($1, $2, $3, $4, $5) ON CONFLICT (path_id, digest) DO NOTHING RETURNING ${metadata}`,
    [...values, next, JSON.stringify(candidate.snapshot), actor.userId]);
  const edition = saved.rows[0] ?? (await client.query(
    `SELECT ${metadata} FROM path_editions WHERE path_id = $1 AND digest = $2`, values)).rows[0];
  return { edition, created: !!saved.rowCount };
}

// Lock in a fixed order. A publication recomputes the candidate after taking
// the locks, so an edit after preview cannot silently enter the frozen version.
async function inspect(actor: Actor, pathId: string, expected?: string) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: [path] } = await client.query<Path>(
      `SELECT title, description, items FROM learning_paths WHERE id = $1 AND space_id = $2
       ${expected ? 'FOR UPDATE' : 'FOR SHARE'}`, [pathId, actor.spaceId]);
    if (!path) throw missing();
    if (path.items.length > 40 || path.items.some(item => !z.string().uuid().safeParse(item.pageId).success)) {
      throw new ContentError(409, 'Choose a path with 1–40 lessons.');
    }
    await requireUnmanagedPath(client, pathId);
    const ids = path.items.map(item => item.pageId);
    const { rows } = await client.query<LessonPage & {release_id:string|null}>(
      `SELECT p.id, g.release_id, g.title, left(g.markdown, 200001) AS markdown,
          CASE WHEN g.release_id IS NULL THEN p.content ELSE
            (SELECT l->'content' FROM procedure_releases r JOIN path_editions e ON e.id=r.edition_id,
             jsonb_array_elements(e.snapshot->'lessons') l
             WHERE r.id=g.release_id AND l->>'pageId'=p.id::text LIMIT 1) END AS content
       FROM pages p
       JOIN guidance_pages g ON g.space_id=p.space_id AND g.id=p.id
       WHERE p.space_id = $1 AND p.id = ANY($2::uuid[]) AND NOT g.is_template AND NOT g.superseded
       ORDER BY p.id FOR SHARE OF p`, [actor.spaceId, ids]);
    // An approved document has already been sanitized and its references
    // expanded. Re-parsing it as live editor content would lose that context.
    const reviewed = new Map<string,FrozenPage>();
    for (const {id,release_id,title,markdown,content} of rows) {
      if (release_id) reviewed.set(id,{id,title,markdown,
        ...(content?.type==='doc' && {content:{type:'doc',content:content.content ?? []}})});
    }
    const live = await freezeLessons(client,actor.spaceId,rows.filter(row=>!row.release_id));
    const items = path.items.map(step => reviewed.has(step.pageId.toLowerCase()) ? {pageId:step.pageId} : step);
    const candidate = previewSnapshot({...path,items}, [...live,...reviewed.values()]);
    if (expected && expected !== candidate.digest) {
      throw new ContentError(409, 'Lessons changed. Review the latest text before publishing.');
    }
    const { rows: [latest] } = await client.query(
      `SELECT number, digest, snapshot FROM path_editions WHERE path_id = $1 ORDER BY number DESC LIMIT 1`, [pathId]);
    if (!expected) {
      const { rows: activities } = await client.query(
        `SELECT DISTINCT a.id, a.title FROM h5p_placements x JOIN h5p_activities a
         ON a.id = x.activity_id AND a.space_id = x.space_id
         WHERE x.space_id = $1 AND NOT a.archived AND (x.path_id = $2 OR x.page_id = ANY($3::uuid[]))
         ORDER BY a.title, a.id LIMIT 100`, [actor.spaceId, pathId, ids]);
      await client.query('COMMIT');
      return { ...candidate, activities, changed: latest ? changedLessons(candidate.snapshot, latest.snapshot) : [],
        latest: latest?.number ?? null, current: candidate.digest === latest?.digest };
    }
    // Identical retries return the original edition, including after another
    // publisher wins the same race. Reverting live text can reuse an older edition.
    const { edition, created } = await freezeEdition(client, actor, pathId, candidate, (latest?.number ?? 0) + 1);
    if (!created) await requireUnmanagedPath(client, pathId, edition.id);
    await client.query('COMMIT');
    if (created) void recordActivity(actor.spaceId, actor.userId, 'course_published',
      { pathId, editionId: edition.id, number: edition.number });
    return { edition };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally { client.release(); }
}

export async function requireUnmanagedPath(client: PoolClient, pathId: string, editionId?: string) {
  const held = await client.query(`SELECT 1 FROM (${procedurePaths}) managed WHERE path_id=$1
    UNION ALL SELECT 1 FROM procedure_retired WHERE kind='edition' AND target_id=$2 LIMIT 1`, [pathId,editionId]);
  if (held.rowCount) throw new ContentError(409, 'Review this procedure with the owner before publishing or assigning it.');
}

export function reviewCourse(actor: Actor, pathId: string) { return inspect(actor, pathId); }
export function publishCourse(actor: Actor, pathId: string, digest: string) { return inspect(actor, pathId, digest); }

export async function listEditions(actor: Actor, pathId: string, before: number) {
  const path = await one('SELECT 1 FROM learning_paths WHERE space_id = $1 AND id = $2', [actor.spaceId, pathId]);
  if (!path) throw missing();
  const editions = await q(
    `SELECT ${metadata} FROM path_editions WHERE path_id = $1 AND number < $2 ORDER BY number DESC LIMIT 21`,
    [pathId, before]);
  return { editions: editions.slice(0, 20), next: editions.length > 20 ? editions[19].number : null };
}

export async function readEdition(actor: Actor, pathId: string, editionId: string) {
  const edition = await one(
    `SELECT ${metadata}, snapshot,
       CASE WHEN EXISTS (SELECT 1 FROM procedure_guidance g WHERE g.path_id=e.path_id AND g.edition_id=e.id) THEN 'current'
         WHEN EXISTS (SELECT 1 FROM (${procedurePaths}) g WHERE g.path_id=e.path_id)
           OR EXISTS (SELECT 1 FROM procedure_retired t WHERE t.kind='edition' AND t.target_id=e.id)
         THEN 'superseded' END AS "procedureState",
       (SELECT json_build_object('releaseId',h.release_id,'assignedAt',a.assigned_at)
         FROM procedure_heads h JOIN procedure_releases r ON r.id=h.release_id
         JOIN procedure_enrollments a ON a.release_id=h.release_id AND a.user_id=$4
         WHERE h.path_id=e.path_id AND r.edition_id=e.id AND h.space_id=$3) AS "currentAssignment",
       (SELECT json_build_object('assignedAt', to_char(a.assigned_at AT TIME ZONE 'UTC',
          'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) FROM edition_assignments a
        WHERE a.edition_id = e.id AND a.user_id = $4) AS assignment,
       COALESCE((SELECT json_agg(json_build_object(
        'index', r.lesson_index, 'completedAt', to_char(r.completed_at AT TIME ZONE 'UTC',
          'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) ORDER BY r.lesson_index)
        FROM edition_receipts r WHERE r.edition_id = e.id AND r.user_id = $4), '[]') AS receipts
     FROM path_editions e WHERE id = $1 AND path_id = $2
     AND EXISTS (SELECT 1 FROM learning_paths WHERE id = e.path_id AND space_id = $3)`,
    [editionId, pathId, actor.spaceId, actor.userId]);
  if (!edition) throw missing();
  if (!edition.procedureState) delete edition.procedureState;
  // An edition's immutable receipts can outlive many assignments of the same text.
  const { currentAssignment, ...record } = edition;
  return { edition: record, ...(currentAssignment && { currentAssignment }) };
}

// A receipt is the learner's acknowledgement of one position in one edition.
// Deliberately never update live path_progress or practice from frozen content.
export async function acknowledge(actor: Actor, pathId: string, editionId: string, index: number) {
  const args = [editionId, actor.userId, index, pathId, actor.spaceId];
  const owned = `FROM path_editions e JOIN learning_paths p ON p.id = e.path_id
    WHERE e.id = $1 AND p.id = $4 AND p.space_id = $5 AND $3::int < jsonb_array_length(e.snapshot->'lessons')`;
  const fields = 'lesson_index AS index, completed_at AS "completedAt"';
  const receipt = await one(
    `INSERT INTO edition_receipts(edition_id, user_id, lesson_index)
     SELECT e.id, $2, $3 ${owned}
     AND NOT EXISTS (SELECT 1 FROM (${procedurePaths}) managed WHERE managed.path_id=p.id)
     AND NOT EXISTS (SELECT 1 FROM procedure_retired t WHERE t.kind='edition' AND t.target_id=e.id)
     ON CONFLICT DO NOTHING RETURNING ${fields}`, args)
    ?? await one(`SELECT ${fields} FROM edition_receipts WHERE edition_id = $1 AND user_id = $2
      AND lesson_index = $3 AND EXISTS (SELECT 1 ${owned})`, args);
  if (!receipt) throw missing();
  return { receipt };
}
