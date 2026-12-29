import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { studyLinks } from './procedureStudy.js';
import { presentedSession } from '../auth/session.js';
import { pool } from '../db.js';
import { delegatedUser, pairedBrowser, phoneRead } from '../lib/delegation.js';
import { requireSpace } from '../lib/http.js';
import { mcpActor } from '../mcp/actor.js';
import { gradeAttempt, normalizeQuizItems, stripAnswers } from '../study/quiz.js';
import { requireSurface } from '../surfaces.js';
import { followUpProcedures, windows } from './followups.js';
export { windows };

const unique = (values: string[]) =>
  new Set(values.map(s => s.toLowerCase().replace(/\s+/g, ' '))).size === values.length;
const item = z.object({
  question: z.string().trim().min(1).max(2000),
  options: z.array(z.string().trim().min(1).max(500)).min(2).max(8).refine(unique),
  answerIndex: z.number().int().nonnegative(),
  explanation: z.string().trim().min(1).max(2000),
}).strict().refine(i => i.answerIndex < i.options.length);
const form = z.array(item).min(1).max(8);
export const decisionSchema = z.object({ immediate: form, delayed: form }).strict()
  .refine(f => unique([...f.immediate, ...f.delayed].map(i => i.question)), 'Use distinct scenarios for each decision.');
type Forms = z.infer<typeof decisionSchema>;

// Runs once inside approval. Reuse an edition receipt on rollback, but never
// infer acknowledgement of this release from a previous assignment.
export async function enrollDecisions(db: PoolClient, releaseId: string, learners: string[], forms?: Forms, onboardViewers = false) {
  if (onboardViewers) await db.query('INSERT INTO procedure_onboarding(release_id) VALUES($1)', [releaseId]);
  if (forms) {
    const json = JSON.stringify(decisionSchema.parse(forms));
    await db.query('INSERT INTO procedure_decision_forms(release_id,digest,forms) VALUES($1,$2,$3)',
      [releaseId, createHash('sha256').update(json).digest('hex'), json]);
  }
  await db.query(`INSERT INTO procedure_enrollments(release_id,user_id,assigned_at)
    SELECT r.id,u,r.approved_at FROM procedure_releases r CROSS JOIN unnest($2::uuid[]) AS u
    WHERE r.id=$1 ON CONFLICT DO NOTHING`, [releaseId, learners]);
}

const stages = ['immediate', 'practice', 'delayed'] as const;
type Stage = typeof stages[number];
const draftVersion=z.number().int().min(0).max(2147483646);
const draftInput=z.strictObject({
  stage:z.enum(stages),
  draft:z.strictObject({version:draftVersion,choices:z.array(z.number().int().min(0).max(7).nullable()).min(1).max(8)}),
});
type Draft=z.output<typeof draftInput>['draft'];
const submission = z.union([
  z.object({ stage: z.literal('ack'), index: z.number().int().min(0).max(39).optional() }).strict(),
  z.object({ stage: z.enum(stages), answers: z.array(z.number().int().nonnegative()).min(1).max(8), draftVersion:draftVersion.optional() }).strict(),
]);
type Response = { answers: number[]; correct: number; at: string };
type Row = {
  id: string; title: string; path_id: string; edition_id: string; assigned_at: Date; current_time_db: Date;
  active: boolean; has_forms: boolean; results: Partial<Record<Stage | 'ack', Response>>;
  drafts?:Partial<Record<Stage,Draft>>;
  markdown?: string; forms?: Forms; lesson_count: number; completed: number[];
  lessons?: {pageId:string; title:string; markdown:string; content?:unknown}[];
  study?: {id:string;kind:string}[];
};
const hour = 3600_000;
type Clock = Pick<Row, 'assigned_at' | 'current_time_db'>;
function period(row: Clock, stage: Stage) {
  const [opens, closes] = windows[stage].map(n => row.assigned_at.getTime() + n * hour);
  const time = row.current_time_db.getTime();
  const expired = stage === 'delayed' ? time > closes : time >= closes;
  return { opensAt: new Date(opens), closesAt: new Date(closes), expired, open: time >= opens && !expired };
}
// Retest missed decisions. Use the full set for learners who missed the
// first session or answered everything correctly. Older full-set attempts
// retain their original indexes when reopened.
function cases(forms: Forms, stage: Stage, results: Row['results']) {
  if (stage === 'delayed') return forms.delayed;
  const first = results.immediate;
  if (stage !== 'practice' || !first || results.practice?.answers.length === forms.immediate.length)
    return forms.immediate;
  const misses = forms.immediate.filter((q, i) => first.answers[i] !== q.answerIndex);
  return misses.length ? misses : forms.immediate;
}

// A manager and a learner see exactly the same window boundaries. Practice
// is unscored. A missed window is never presented as a wrong answer.
type CheckResult = { at: string; correct: number; total: number };
export function checkTimeline(row: Clock & {
  active: boolean; has_forms: boolean; results: Partial<Record<Stage, CheckResult | Response>>;
}) {
  return row.has_forms ? stages.map(stage => {
    const { opensAt, closesAt, open, expired } = period(row, stage);
    const result = row.results[stage];
    const state = result ? 'done' : !row.active ? 'closed' : expired ? 'missed' : open ? 'open' : 'upcoming';
    return { stage, opensAt, closesAt, state, submittedAt: result?.at,
      ...(result && stage !== 'practice' ? { correct: result.correct,
        total: 'total' in result ? result.total : result.answers.length } : {}) };
  }) : [];
}

// Explicit projections only. A list, closed window or historical read must
// never include a question bank, the learner's selected options or a key.
function task(row: Row) {
  const checks = checkTimeline(row);
  const summary = { releaseId: row.id, title: row.title, pathId: row.path_id, editionId: row.edition_id,
    assignedAt: row.assigned_at, acknowledgedAt: row.results.ack?.at, active: row.active, checks,
    lessonCount:row.lesson_count, lessonsDone: row.completed.length };
  if (!row.active) return summary;
  const detail = { ...summary, markdown: row.markdown, study:row.results.ack && row.study || undefined,
    lessons:row.lessons?.map(({pageId,title,markdown,content})=>({pageId,title,markdown,content})) };
  if (!row.forms || !row.results.ack) return detail;
  const stage = stages.find(s => period(row, s).open);
  if (!stage) return detail;
  const questions = cases(row.forms, stage, row.results);
  const result = row.results[stage];
  if (!result) return { ...summary, form: { stage, focused: questions !== row.forms.immediate && stage === 'practice',
    items: stripAnswers(normalizeQuizItems(questions)),
    draft:row.drafts?.[stage]??{version:0,choices:questions.map(()=>null)} } };
  const first = row.results.immediate;
  return { ...detail, feedback: { stage, items: questions.map((q, i) => ({
    question: q.question, correct: result.answers[i] === q.answerIndex,
    action: q.options[q.answerIndex], explanation: q.explanation,
    ...(stage === 'practice' && first && first.answers[row.forms!.immediate.indexOf(q)] !== q.answerIndex &&
      result.answers[i] !== q.answerIndex ? { retryOptions: q.options } : {}),
  })) } };
}

const selection = `SELECT r.id,r.title,r.path_id,r.edition_id,e.assigned_at,statement_timestamp() AS current_time_db,
  jsonb_array_length(v.snapshot->'lessons') AS lesson_count,
  ARRAY(SELECT lesson_index FROM procedure_lesson_receipts WHERE release_id=r.id AND user_id=e.user_id
    ORDER BY lesson_index) AS completed,
  EXISTS (SELECT 1 FROM procedure_guidance g WHERE g.space_id=r.space_id AND g.release_id=r.id) AS active,
  f.release_id IS NOT NULL AS has_forms,
  COALESCE((SELECT jsonb_object_agg(stage,jsonb_build_object('answers',answers,'correct',correct,'at',submitted_at))
    FROM procedure_responses WHERE release_id=r.id AND user_id=e.user_id),'{}') AS results`;
const source = ` FROM procedure_enrollments e JOIN procedure_releases r ON r.id=e.release_id
  JOIN path_editions v ON v.id=r.edition_id
  LEFT JOIN procedure_decision_forms f ON f.release_id=e.release_id
  WHERE r.space_id=$1 AND e.user_id=$2`;
type Scope = { spaceId: string; releaseId: string };
async function personal(req: FastifyRequest, reply: FastifyReply, spaceId: string, report = false) {
  reply.header('Cache-Control', 'private, no-store');
  if (!await requireSpace(req, reply, spaceId, report ? 'editor' : 'viewer')) return false;
  const personalRead = !report && phoneRead(req);
  if (mcpActor.getStore() || (!personalRead && !pairedBrowser(req) && (delegatedUser(req) || presentedSession(req)?.userId !== req.user!.id))) {
    reply.code(403).send({ error: 'Open this task in your personal SET session.' });
    return false;
  }
  return requireSurface(reply, spaceId, 'paths');
}
const missing = (reply: FastifyReply) => reply.code(404).send({ error: 'Procedure task unavailable.' });
const uuid = z.string().uuid();

// The same enrollment lock and server clock protect drafts, submissions
// and approval. No manager, installation or paired read sees these choices.
async function saveDraft(db:PoolClient,row:Row,user:string,input:z.output<typeof draftInput>) {
  const {stage,draft}=input;
  if(!row.active||!row.forms||!row.results.ack||row.results[stage]||!period(row,stage).open) return;
  const questions=cases(row.forms,stage,row.results);
  if(draft.choices.length!==questions.length||draft.choices.some((n,i)=>n!==null&&n>=questions[i].options.length)) return;
  const prior=row.drafts?.[stage];
  if(prior&&JSON.stringify(prior.choices)===JSON.stringify(draft.choices)) return prior;
  if(draft.version!==(prior?.version??0)) return;
  const {rows:[saved]}=await db.query<Draft>(`INSERT INTO procedure_drafts
    (release_id,user_id,stage,version,choices,expires_at) VALUES($1,$2,$3,$4,$5,$6)
    ON CONFLICT(release_id,user_id,stage) DO UPDATE SET version=excluded.version,choices=excluded.choices
    RETURNING version,choices`,[row.id,user,stage,draft.version+1,draft.choices,period(row,stage).closesAt]);
  return saved;
}

async function record(db: PoolClient, row: Row, user: string, body: z.infer<typeof submission>) {
  const { stage } = body;
  const answers = stage === 'ack' ? [] : body.answers;
  const index = stage === 'ack' ? body.index ?? (row.lesson_count === 1 ? 0 : -1) : -1;
  if (stage === 'ack' && (index < 0 || index >= row.lesson_count)) return 'Choose a lesson in this release.';
  if (stage === 'ack' && row.completed.includes(index)) return null;
  const prior = row.results[stage];
  if (prior) return JSON.stringify(prior.answers) === JSON.stringify(answers)
    ? null : 'Your first response has already been recorded.';
  if (!row.active) return 'This procedure has been replaced. Open the current assignment.';
  let correct = 0;
  if (stage === 'ack') {
    if (index !== row.completed.length) return 'Acknowledge each lesson in order.';
    await db.query(`INSERT INTO procedure_lesson_receipts(release_id,user_id,lesson_index,completed_at)
      VALUES($1,$2,$3,$4)`, [row.id, user, index, row.current_time_db]);
    await db.query(`INSERT INTO edition_receipts(edition_id,user_id,lesson_index)
      VALUES($1,$2,$3) ON CONFLICT DO NOTHING`, [row.edition_id, user, index]);
    if (index + 1 < row.lesson_count) return null;
  } else {
    if (!row.results.ack || !row.forms || !period(row, stage).open) return 'This check is not open.';
    const questions = cases(row.forms, stage, row.results);
    if(body.draftVersion!==undefined && body.draftVersion!==(row.drafts?.[stage]?.version??0))
      return 'Your draft changed on another device. Review the saved choices.';
    if (answers.length !== questions.length || answers.some((answer, i) => answer >= questions[i].options.length))
      return 'Choose one of the available actions for each decision.';
    correct = gradeAttempt(normalizeQuizItems(questions), { ...answers }).autoScore;
    await db.query('DELETE FROM procedure_drafts WHERE release_id=$1 AND user_id=$2 AND stage=$3',[row.id,user,stage]);
  }
  await db.query(`INSERT INTO procedure_responses(release_id,user_id,stage,answers,correct,submitted_at)
    VALUES ($1,$2,$3,$4,$5,$6)`, [row.id, user, stage, answers, correct, row.current_time_db]);
  return null;
}

export async function decisionRoutes(app: FastifyInstance) {
  const base = '/spaces/:spaceId/procedure-tasks';
  const detail = base + '/:releaseId';
  app.get<{ Params: Scope }>(base, async (req, reply) => {
    const { spaceId } = req.params;
    if (!await personal(req, reply, spaceId)) return;
    await followUpProcedures({ spaceId, userId: req.user!.id });
    const rows = await pool.query<Row>(selection + source + ' ORDER BY active DESC,e.assigned_at DESC,r.id',
      [spaceId, req.user!.id]);
    return { tasks: rows.rows.map(task), serverTime: rows.rows[0]?.current_time_db };
  });
  app.route<{ Params: Scope }>({ method: ['GET', 'PUT'], url: detail, async handler(req, reply) {
    const { spaceId, releaseId } = req.params;
    if (!await personal(req, reply, spaceId)) return;
    if (!uuid.safeParse(releaseId).success) return missing(reply);
    const user = req.user!.id;
    const args = [spaceId, user, releaseId];
    const sql = selection + `,r.markdown,f.forms,v.snapshot->'lessons' AS lessons,
      (SELECT jsonb_object_agg(d.stage,jsonb_build_object('version',d.version,'choices',d.choices))
       FROM procedure_drafts d WHERE d.release_id=r.id AND d.user_id=e.user_id AND d.expires_at>=statement_timestamp()) AS drafts,${studyLinks('e')} AS study` + source + ' AND e.release_id=$3';
    if (req.method === 'GET') {
      const { rows } = await pool.query<Row>(sql, args);
      if (!rows.length) return missing(reply);
      // Phones paired through Connect may read the assigned lessons. Keep
      // scored forms, responses and any submissions in the personal client.
      if (phoneRead(req)) rows[0].forms = undefined;
      return { task: task(rows[0]) };
    }
    const parsed = z.union([submission,draftInput]).safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'Invalid procedure response.' });
    const db = await pool.connect();
    try {
      await db.query('BEGIN');
      // Serialize first submissions with each other and with approval. Read
      // the active release and server clock *after* any lock wait.
      const lock = await db.query(`SELECT e.release_id FROM procedure_enrollments e
        JOIN procedure_releases r ON r.id=e.release_id JOIN pages p ON p.id=r.page_id
        JOIN memberships m ON m.user_id=e.user_id AND m.space_id=r.space_id
        JOIN settings s ON s.space_id=r.space_id AND s.data @> '{"surfaces":{"paths":true}}'
        WHERE r.space_id=$1 AND e.user_id=$2 AND e.release_id=$3
        FOR SHARE OF p,m,s FOR UPDATE OF e`, args);
      if (!lock.rows.length) {
        await db.query('ROLLBACK');
        return missing(reply);
      }
      const row = (await db.query<Row>(sql, args)).rows[0];
      if('draft' in parsed.data) {
        const draft=await saveDraft(db,row,user,parsed.data);
        await db.query(draft?'COMMIT':'ROLLBACK');
        if(!draft) return reply.code(409).send({error:'The check or saved choices changed. Reopen the assignment.'});
        return {draft};
      }
      const conflict = await record(db, row, user, parsed.data);
      if (conflict) {
        await db.query('ROLLBACK');
        return reply.code(409).send({ error: conflict });
      }
      const updated = (await db.query<Row>(sql, args)).rows[0];
      await db.query('COMMIT');
      return { task: task(updated) };
    } catch (error) {
      await db.query('ROLLBACK');
      throw error;
    } finally { db.release(); }
  } });
  app.get<{ Params: Scope }>(detail + '/report', async (req, reply) => {
    const { spaceId, releaseId } = req.params;
    if (!await personal(req, reply, spaceId, true)) return;
    if (!uuid.safeParse(releaseId).success) return missing(reply);
    const { rows: [row] } = await pool.query(`SELECT f.forms,
      (SELECT count(*)::int FROM procedure_enrollments WHERE release_id=r.id) AS assigned,
      (SELECT count(*)::int FROM procedure_responses WHERE release_id=r.id AND stage='ack') AS acknowledged,
      (SELECT jsonb_object_agg(stage,stats) FROM (
        SELECT checks.stage,jsonb_build_object(
          'answers',jsonb_agg(p.answers) FILTER (WHERE p.answers IS NOT NULL),
          'missing',count(*) FILTER (WHERE p.answers IS NULL AND
            CASE WHEN checks.stage='delayed' THEN statement_timestamp() > e.assigned_at + checks.duration
              ELSE statement_timestamp() >= e.assigned_at + checks.duration END)) AS stats
        FROM procedure_enrollments e CROSS JOIN (VALUES
          ${stages.map(stage => "('" + stage + "',interval '" + windows[stage][1] + " hours')").join(',')}
        ) AS checks(stage,duration)
        LEFT JOIN procedure_responses p ON p.release_id=e.release_id AND p.user_id=e.user_id AND p.stage=checks.stage
        WHERE e.release_id=r.id GROUP BY checks.stage
      ) scores) AS responses
      FROM procedure_releases r LEFT JOIN procedure_decision_forms f ON f.release_id=r.id
      WHERE r.space_id=$1 AND r.id=$2`, [spaceId, releaseId]);
    if (!row) return missing(reply);
    const checks = row.forms ? stages.map(stage => {
      const responses: number[][] = row.responses?.[stage]?.answers ?? [];
      const completed = responses.length;
      const missing = row.responses?.[stage]?.missing ?? 0;
      if (stage === 'practice') return { stage, completed, missing };
      const questions: Forms['immediate'] = row.forms[stage];
      const misses = questions.map((q, i) => responses.filter(answers => answers[i] !== q.answerIndex).length);
      const total = completed * questions.length;
      return { stage, completed, missing, misses, total, correct: total - misses.reduce((a,b) => a+b, 0) };
    }) : [];
    return { report: { assigned: row.assigned, acknowledged: row.acknowledged, checks } };
  });
}
