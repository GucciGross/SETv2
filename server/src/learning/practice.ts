import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { one, pool } from '../db.js';
import { requireResourceSpace, requireSpace } from '../lib/http.js';
import { requireSurface } from '../surfaces.js';

export const recallSchema = z.object({
  question: z.string().trim().min(1).max(400),
  answer: z.string().trim().min(1).max(1500),
});

const queueSchema = z.object({ path: z.string().uuid().optional() });
const planSchema = queueSchema.extend({
  filter: z.literal('again').optional(),
  page: z.string().regex(/^[1-9]\d{0,5}$/).transform(Number).optional(),
}).strict();

const reviewSchema = z.object({
  index: z.number().int().min(0).max(2147483647),
  pageId: z.string().uuid(),
  version: z.string().min(1).max(128),
  rating: z.enum(['again', 'good', 'easy']),
}).strict();
type Review = z.infer<typeof reviewSchema>;

interface PracticeCard {
  pathId: string;
  pathTitle: string;
  pageId: string;
  pageTitle: string;
  index: number;
  question: string;
  answer: string;
  version: string;
  minutes: number | null;
  rating: Review['rating'] | null;
  repeated: boolean;
}

// Also used by the personal mastery map. An old step can retain a prompt
// after a procedure changes. Keep its ratings but stop teaching that answer.
export const validRecallSql = `jsonb_typeof(step.item -> 'recall' -> 'question') = 'string'
    AND jsonb_typeof(step.item -> 'recall' -> 'answer') = 'string'
    AND length(step.item -> 'recall' ->> 'question') BETWEEN 1 AND 400
    AND length(step.item -> 'recall' ->> 'answer') BETWEEN 1 AND 1500
    AND (step.item -> 'recall' ->> 'question') ~ '[^[:space:]]'
    AND (step.item -> 'recall' ->> 'answer') ~ '[^[:space:]]'
    AND NOT EXISTS (SELECT 1 FROM procedure_guidance h WHERE h.space_id=p.space_id AND h.page_id=p.id)
    AND NOT EXISTS (SELECT 1 FROM procedure_retired r WHERE r.space_id=p.space_id AND r.kind='page' AND r.target_id=p.id)`;

// The same scope applies to personal task counts, the queue and each rating.
// Use progress as the starting point, including steps passed via checkpoints.
const eligible = `
  FROM path_progress pp
  JOIN learning_paths lp ON lp.id = pp.path_id
  JOIN memberships m ON m.user_id = pp.user_id AND m.space_id = lp.space_id
  JOIN settings s ON s.space_id = lp.space_id AND s.data @> '{"surfaces":{"paths":true}}'
  CROSS JOIN LATERAL (SELECT lp.items -> pp.item_index AS item) step
  JOIN pages p ON p.space_id = lp.space_id AND p.id::text = (step.item ->> 'pageId')
  WHERE lp.space_id = $1 AND pp.user_id = $2 AND pp.done AND pp.item_index >= 0
    AND p.deleted_at IS NULL AND NOT p.is_template
    AND NOT EXISTS (SELECT 1 FROM procedure_retired t WHERE t.kind='path' AND t.target_id=lp.id)
    AND ${validRecallSql}`;

const due = 'COALESCE(pp.practice_due_at, pp.updated_at)';
// This concurrency token identifies one learner's prompt and scheduled occurrence.
const version = `md5(jsonb_build_array(pp.user_id, pp.path_id, pp.item_index, p.id,
  step.item -> 'recall', extract(epoch FROM ${due}))::text)`;

type PlanItem = Omit<PracticeCard, 'version' | 'minutes' | 'rating' | 'repeated'> & {
  dueAt: string; ready: boolean; lastRating: Review['rating'] | null;
};

const pathColumn = `(SELECT json_build_object('id', lp.id, 'title', lp.title)
         FROM learning_paths lp
         JOIN memberships m ON m.space_id = lp.space_id AND m.user_id = $2
         JOIN settings s ON s.space_id = lp.space_id AND s.data @> '{"surfaces":{"paths":true}}'
         WHERE lp.space_id = $1 AND lp.id = $3) AS path`;

// The plan is a read-only view of current schedules, not a second queue.
// Only the scheduled queue issues rating versions. Filter before pagination
// so a learner can rehearse their "Again" choices across a large workspace.
async function readPlan(spaceId: string, userId: string, { path, filter, page = 1 }: z.infer<typeof planSchema>) {
  const limit = 20;
  const params = path ? [spaceId, userId, path, (page - 1) * limit] : [spaceId, userId, (page - 1) * limit];
  return one<{ path?: { id: string; title: string } | null; total: number; again: number; due: number; items: PlanItem[] }>(
    `WITH schedule AS (
       SELECT pp.path_id AS "pathId", lp.title AS "pathTitle", pp.item_index AS "index",
         p.id AS "pageId", p.title AS "pageTitle",
         step.item -> 'recall' ->> 'question' AS question, step.item -> 'recall' ->> 'answer' AS answer,
         ${due} AS "dueAt", ${due} <= now() AS ready, pp.practice_last_rating AS "lastRating"
       ${eligible}${path ? ' AND pp.path_id = $3' : ''}
     )
     SELECT count(*)::int AS total, count(*) FILTER (WHERE ready)::int AS due,
       count(*) FILTER (WHERE "lastRating" = 'again')::int AS again,
       ${path ? pathColumn + ',' : ''}
       COALESCE((SELECT json_agg(card) FROM (
         SELECT * FROM schedule ${filter ? `WHERE "lastRating" = 'again'` : ''}
         ORDER BY "dueAt", "pathId", "index" LIMIT ${limit} OFFSET ${path ? '$4' : '$3'}
       ) card), '[]'::json) AS items
     FROM schedule`, params
  );
}

async function readPractice(spaceId: string, userId: string, withCards: boolean, pathId?: string) {
  // Scope the queue before ranking. Count other due lessons separately so their
  // questions, answers and concurrency tokens never enter the scoped queue.
  const result = await one<{
    due: number; upcoming: number; nextDueAt: Date | null; cards?: PracticeCard[];
    path?: { id: string; title: string } | null; otherDue?: number;
  }>(
    `WITH practice AS (
       SELECT ${due} AS due_at, pp.path_id AS "pathId", lp.title AS "pathTitle",
         p.id AS "pageId", p.title AS "pageTitle", pp.item_index AS "index",
         step.item -> 'recall' ->> 'question' AS question, step.item -> 'recall' ->> 'answer' AS answer,
         pp.practice_minutes AS minutes, ${version} AS version
         ${withCards ? ', pp.practice_last_rating AS rating, pp.practice_repeated AS repeated' : ''}
       ${eligible}${pathId ? ' AND pp.path_id = $3' : ''}
     )
     SELECT count(*) FILTER (WHERE due_at <= now())::int AS due,
       count(*) FILTER (WHERE due_at > now())::int AS upcoming,
       min(due_at) FILTER (WHERE due_at > now()) AS "nextDueAt"
       ${pathId ? `, ${pathColumn},
         (SELECT count(*)::int ${eligible} AND pp.path_id <> $3 AND ${due} <= now()) AS "otherDue"` : ''}
       ${withCards ? `, COALESCE((SELECT json_agg(card) FROM (
         SELECT "pathId", "pathTitle", "pageId", "pageTitle", "index", question, answer, version, minutes, rating, repeated
         FROM practice WHERE due_at <= now() ORDER BY due_at, "pathId", "index" LIMIT 20
       ) card), '[]'::json) AS cards` : ''}
     FROM practice`,
    pathId ? [spaceId, userId, pathId] : [spaceId, userId]
  );
  if (!result) throw new Error('Missing practice summary');
  const { cards, nextDueAt, upcoming, path, otherDue } = result;
  const summary = {
    due: result.due, upcoming, nextDueAt: nextDueAt?.toISOString() ?? null,
    ...(path ? { path, otherDue } : {}),
  };
  if (!cards) return summary;
  return { ...summary, cards: cards.map(({ minutes, rating, repeated, ...card }) => ({
    ...card,
    mode: rating === 'again' ? (repeated ? 'guided' : 'retry') : rating && repeated ? 'apply' : undefined,
    intervals: { again: nextMinutes(minutes, 'again'), good: nextMinutes(minutes, 'good'), easy: nextMinutes(minutes, 'easy') },
  })) };
}

export async function practiceSummary(spaceId: string, userId: string) {
  const { due, upcoming, nextDueAt } = await readPractice(spaceId, userId, false);
  return { due, upcoming, nextDueAt };
}

function nextMinutes(previous: number | null, rating: Review['rating']) {
  const day = 24 * 60;
  if (rating === 'again') return 10;
  const interval = rating === 'good' ? Math.max(day, 2 * (previous ?? 0)) : Math.max(3 * day, 3 * (previous ?? 0));
  return Math.min(90 * day, interval);
}

async function rate(spaceId: string, userId: string, pathId: string, review: Review) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Serialize concurrent ratings and undos. A lost response can be replayed
    // only for the exact last request, even if the next review is already due.
    const key = [userId, pathId, review.index];
    const { rows: [step] } = await client.query<{
      version: string; ready: boolean; practice_due_at: Date | null; practice_minutes: number | null;
      practice_last_version: string | null; practice_last_rating: string | null;
    }>(
      `SELECT ${version} AS version, ${due} <= now() AS ready, pp.practice_due_at, pp.practice_minutes,
         pp.practice_last_version, pp.practice_last_rating
       ${eligible} AND pp.path_id = $3 AND pp.item_index = $4 AND p.id = $5
       FOR UPDATE OF pp`,
      [spaceId, ...key, review.pageId]
    );
    let dueAt: Date | null = null;
    if (step?.practice_last_version === review.version && step.practice_last_rating === review.rating) {
      dueAt = step.practice_due_at;
    } else if (step?.ready && step.version === review.version) {
      // Good and Easy both mean the learner recalled it. Crossing between
      // recall and Again starts fresh. A replay never reaches this branch.
      const repeated = step.practice_last_rating != null &&
        (step.practice_last_rating === 'again') === (review.rating === 'again');
      const { rows } = await client.query<{ practice_due_at: Date }>(
        `UPDATE path_progress SET practice_minutes = $4, practice_due_at = now() + $4::int * interval '1 minute',
           practice_last_version = $5, practice_last_rating = $6, practice_repeated = $7
         WHERE user_id = $1 AND path_id = $2 AND item_index = $3 RETURNING practice_due_at`,
        [...key, nextMinutes(step.practice_minutes, review.rating), review.version, review.rating, repeated]
      );
      dueAt = rows[0].practice_due_at;
    }
    await client.query('COMMIT');
    return dueAt?.toISOString();
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function practiceRoutes(app: FastifyInstance) {
  app.get<{ Params: { spaceId: string } }>('/spaces/:spaceId/practice', async (req, reply) => {
    const { spaceId } = req.params;
    if (!(await requireSpace(req, reply, spaceId))) return;
    if (!(await requireSurface(reply, spaceId, 'paths'))) return;
    const query = queueSchema.safeParse(req.query);
    if (!query.success) return reply.code(400).send({ error: 'Choose one valid learning path.' });
    const queue = await readPractice(spaceId, req.user!.id, true, query.data.path);
    if (query.data.path && !queue.path) return reply.code(404).send({ error: 'Path not found' });
    return reply.header('Cache-Control', 'private, no-store').send(queue);
  });

  app.get<{ Params: { spaceId: string } }>('/spaces/:spaceId/practice/plan', async (req, reply) => {
    const { spaceId } = req.params;
    if (!(await requireSpace(req, reply, spaceId))) return;
    if (!(await requireSurface(reply, spaceId, 'paths'))) return;
    const query = planSchema.safeParse(req.query);
    if (!query.success) return reply.code(400).send({ error: 'Choose a valid practice filter, path and page.' });
    const plan = await readPlan(spaceId, req.user!.id, query.data);
    if (!plan || (query.data.path && !plan.path)) return reply.code(404).send({ error: 'Path not found' });
    // Timestamps within json_agg arrive in the database timezone. Match the
    // UTC, millisecond-precision timestamps from the rating and queue APIs.
    const items = plan.items.map(item => ({ ...item, dueAt: new Date(item.dueAt).toISOString() }));
    return reply.header('Cache-Control', 'private, no-store').send({ ...plan, items });
  });

  app.post<{ Params: { id: string } }>('/paths/:id/practice', async (req, reply) => {
    const { id } = req.params;
    const ctx = await requireResourceSpace(req, reply, 'learning_paths', id);
    if (!ctx || !(await requireSurface(reply, ctx.spaceId, 'paths'))) return;
    const review = reviewSchema.safeParse(req.body);
    if (!review.success) return reply.code(400).send({ error: 'Invalid practice rating.' });
    const dueAt = await rate(ctx.spaceId, req.user!.id, id, review.data);
    if (!dueAt) return reply.code(409).send({ error: 'This lesson is no longer due. Refresh your practice queue.' });
    return { dueAt };
  });
}
