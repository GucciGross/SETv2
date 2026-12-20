import { z } from 'zod';
import type { PoolClient } from 'pg';
import { procedurePaths } from '../learning/procedureScope.js';
import { q, one } from '../db.js';
import { getRole } from '../lib/http.js';
import { getSurfaces } from '../surfaces.js';
import { assertEdit } from '../spaces/resource-rules.js';
import { mcpActor } from '../mcp/actor.js';
import { operation, tx, fail, hash, checkAgent, actor, id, offset, type Ctx } from './core.js';

const group = z.string().trim().min(1).max(80);
const days = z.number().int().min(1).max(3650);
async function enabled(c: Ctx) {
  if (!(await getSurfaces(c.spaceId)).paths) fail('Enable Learning Paths first.', 403);
}

// A procedure release owns its audience. Keep past cycles in the reports,
// while removing retired work from the inbox and all enrollment entry points.
const legacyRule = `NOT EXISTS (SELECT 1 FROM procedure_heads h
  WHERE h.space_id=r.space_id AND h.path_id=e.path_id)
 AND NOT EXISTS (SELECT 1 FROM procedure_retired t WHERE t.space_id=r.space_id
   AND ((t.kind='path' AND t.target_id=e.path_id) OR (t.kind='quiz' AND t.target_id=r.quiz)
     OR (t.kind='edition' AND t.target_id=e.id) OR (t.kind='rule' AND t.target_id=r.id)))`;

async function checkLegacyRule(db: PoolClient, space: string, path: string, edition: string, quiz?: string, rule?: string) {
  // Take the path lock before the rule lock, in the same order as approval.
  const locked = await db.query('SELECT id FROM learning_paths WHERE id=$1 AND space_id=$2 FOR SHARE', [path, space]);
  if (!locked.rowCount) fail('Training path unavailable.', 404);
  const valid = await db.query(
    `SELECT 1 FROM (VALUES ($1::uuid,$5::uuid)) e(path_id,id)
     CROSS JOIN (VALUES ($2::uuid,$3::uuid,$4::uuid)) r(space_id,quiz,id) WHERE ${legacyRule}`,
    [path, space, quiz ?? null, rule ?? null, edition],
  );
  if (!valid.rowCount) fail('This training is managed by a procedure release. Review its approved audience.');
}

const results = `SELECT t.rule,t.learner,t.cycle,t.starts,t.due,t.reminded,r.space_id,r.quiz,r.pass,e.path_id,
 e.snapshot->>'title' title,e.number,r.edition,u.name,g.department,
 round(score.pct,1) score,coalesce(score.pct>=r.pass,false) AS passed,
 receipts.done::int AS "lessonsDone",jsonb_array_length(e.snapshot->'lessons') AS "lessonCount",
 CASE WHEN r.quiz IS NULL THEN receipts.done=jsonb_array_length(e.snapshot->'lessons')
 ELSE receipts.done=jsonb_array_length(e.snapshot->'lessons') AND coalesce(score.pct>=r.pass,false) END completed
 FROM training_cycles t JOIN training_rules r ON r.id=t.rule
 JOIN users u ON u.id=t.learner JOIN memberships m ON m.space_id=r.space_id AND m.user_id=t.learner
 LEFT JOIN training_groups g ON g.space_id=m.space_id AND g.user_id=m.user_id
 JOIN path_editions e ON e.id=r.edition
 CROSS JOIN LATERAL (SELECT count(*) done FROM edition_receipts WHERE edition_id=r.edition AND user_id=t.learner) receipts
 CROSS JOIN LATERAL (SELECT max(100*final_score/nullif(total_points,0)) pct FROM quiz_attempts
 WHERE space_id=r.space_id AND deck_id=r.quiz AND user_id=t.learner AND status='graded' AND started_at>=t.starts
 AND (r.repeat_days IS NULL OR started_at<t.starts+r.repeat_days*interval '1 day')) score
 WHERE r.space_id=$1 `;
const personalCycles = results + ` AND t.learner=$2 AND ${legacyRule} AND NOT EXISTS(
 SELECT 1 FROM training_cycles n WHERE n.rule=t.rule AND n.learner=t.learner AND n.cycle>t.cycle)`;

/** Pending work for Home and My Tasks. Keep the same cycle and release
 * boundaries as get_my_training, including courses without a final exam. */
export function pendingTraining(space: string, learner: string) {
  return q(
    `SELECT rule,cycle,due,quiz,pass,path_id AS "pathId",edition AS "editionId",number,title,score,passed,
       "lessonsDone","lessonCount" FROM (${personalCycles}) work WHERE NOT completed
       AND EXISTS (SELECT 1 FROM settings s WHERE s.space_id=$1 AND s.data @> '{"surfaces":{"paths":true}}')
     ORDER BY due,rule`,
    [space, learner],
  );
}
export async function report(
  c: Ctx,
  a: { ruleId?: string; department?: string; offset: number; history?: boolean },
) {
  await enabled(c);
  if (c.role === 'viewer') fail('Editor access required.', 403);
  const rows = await q(
    `WITH records AS (` +
      results +
      ` AND ($2::uuid IS NULL OR t.rule=$2)
 AND ($3::text IS NULL OR lower(g.department)=lower($3))
 AND ($5 OR NOT EXISTS(SELECT 1 FROM training_cycles n WHERE n.rule=t.rule AND n.learner=t.learner AND n.cycle>t.cycle)))
 SELECT *,NOT completed AND due<now() overdue,count(*) OVER()::int total,
 (count(*) FILTER (WHERE completed) OVER())::int done,
 (count(*) FILTER (WHERE NOT completed AND due<now()) OVER())::int late
 FROM records ORDER BY completed,due,learner,rule LIMIT 50 OFFSET $4`,
    [c.spaceId, a.ruleId, a.department, a.offset, !!a.history],
  );
  return {
    assignments: rows,
    total: rows[0]?.total ?? 0,
    completed: rows[0]?.done ?? 0,
    overdue: rows[0]?.late ?? 0,
    completionPercentage: rows.length ? Math.round((100 * rows[0].done) / rows[0].total) : null,
    more: a.offset + rows.length < (rows[0]?.total ?? 0),
  };
}
async function permission(c: Ctx, rule: any) {
  if (c.role !== 'owner' && rule.sponsor !== c.userId) fail('Rule owner required.', 403);
  await enabled(c);
  await assertEdit(c.spaceId, c.userId, 'learning_paths', rule.path_id, !c.personal);
}
async function find(c: Ctx, ruleId: string) {
  const r = await one(
    `SELECT r.*,e.path_id,e.snapshot->>'title' title FROM training_rules r JOIN path_editions e ON e.id=r.edition
 JOIN learning_paths p ON p.id=e.path_id AND p.space_id=r.space_id WHERE r.space_id=$1 AND r.id=$2`,
    [c.spaceId, ruleId],
  );
  if (!r) fail('Training rule unavailable.', 404);
  await permission(c, r);
  return r;
}
async function processRule(c: Ctx, ruleId: string, manual = false) {
  const r = await find(c, ruleId);
  if (!r.enabled) fail('Rule is paused.');
  return tx(async (db) => {
    await checkLegacyRule(db, c.spaceId, r.path_id, r.edition, r.quiz, r.id);
    const lock = await db.query('SELECT id FROM training_rules WHERE id=$1 AND enabled FOR UPDATE', [r.id]);
    if (!lock.rowCount) fail('Rule unavailable.');
    const enrolled = manual
      ? { rowCount: 0 }
      : await db.query(
          `WITH eligible AS (
 SELECT m.user_id,coalesce(prev.cycle+1,1) cycle FROM memberships m LEFT JOIN training_groups g USING(space_id,user_id)
 LEFT JOIN LATERAL(SELECT starts,cycle FROM training_cycles WHERE learner=m.user_id AND rule=$2 ORDER BY cycle DESC LIMIT 1) prev ON true
 WHERE m.space_id=$1 AND ($3='all' OR m.role=$3) AND ($4::text IS NULL OR lower(g.department)=lower($4))
 AND (prev.starts IS NULL OR prev.starts+$5::int*interval '1 day'<=now()) ORDER BY m.user_id LIMIT 500 FOR SHARE OF m),
 fresh AS (INSERT INTO training_cycles(rule,learner,cycle,starts,due)
 SELECT $2,user_id,cycle,now(),now()+$6*interval '1 day' FROM eligible ON CONFLICT DO NOTHING RETURNING learner),
 enrolled AS (INSERT INTO edition_assignments(edition_id,user_id,assigned_by)
 SELECT $7,learner,$8 FROM fresh ON CONFLICT DO NOTHING)
 INSERT INTO notifications(space_id,user_id,type,payload)
 SELECT $1,learner,'assigned',jsonb_build_object('pathId',$9::text,'title',$10::text,'editionId',$7::text,'quizId',$11::text,'dueDate',current_date+$6::int) FROM fresh`,
          [
            c.spaceId,
            r.id,
            r.audience,
            r.department,
            r.repeat_days,
            r.due_days,
            r.edition,
            r.sponsor,
            r.path_id,
            r.title,
            r.quiz,
          ],
        );
    let reminders = 0;
    await db.query(
      `WITH overdue AS (` +
        results +
        ` AND t.rule=$2 AND t.due<now()
 AND NOT EXISTS(SELECT 1 FROM training_cycles n WHERE n.rule=t.rule AND n.learner=t.learner AND n.cycle>t.cycle))
 INSERT INTO agent_alerts(space_id,sponsor,agent,category,summary,reference)
 SELECT $1,$3,$4,'training','Training overdue · '||left(title,120)||' · due '||due::date,$2 FROM overdue WHERE NOT completed
 GROUP BY title,due::date ON CONFLICT DO NOTHING`,
      [c.spaceId, r.id, r.sponsor, r.agent],
    );
    if (manual || r.reminder_days != null) {
      const reminded = await db.query(
        `WITH due AS (` +
          results +
          ` AND t.rule=$2 AND ($3 OR t.due<=now()+$4*interval '1 day')
 AND (t.reminded IS NULL OR t.reminded<now()-interval '24 hours')
 AND NOT EXISTS(SELECT 1 FROM training_cycles n WHERE n.rule=t.rule AND n.learner=t.learner AND n.cycle>t.cycle)),
 updates AS (UPDATE training_cycles t SET reminded=now() FROM due d WHERE NOT d.completed AND t.rule=d.rule
 AND t.learner=d.learner AND t.cycle=d.cycle RETURNING t.learner,t.due)
 INSERT INTO notifications(space_id,user_id,type,payload) SELECT $1,learner,'assigned',
 jsonb_build_object('pathId',$5::text,'title',$6::text,'dueDate',due::date,'quizId',$7::text,'editionId',$8::text) FROM updates`,
        [c.spaceId, r.id, manual, r.reminder_days ?? 0, r.path_id, r.title, r.quiz, r.edition],
      );
      reminders = reminded.rowCount ?? 0;
    }
    return { ruleId, assigned: enrolled.rowCount, reminders };
  });
}
export async function scheduledRules() {
  const rules = await q(
    `SELECT r.*,a.label FROM training_rules r LEFT JOIN workspace_agents a ON a.id=r.agent WHERE enabled`,
  );
  for (const r of rules) {
    try {
      const role = await getRole(r.sponsor, r.space_id);
      if (role !== 'owner') continue;
      const ctx = { userId: r.sponsor, spaceId: r.space_id, role, personal: !r.agent };
      if (r.agent) {
        const a = await checkAgent(ctx, r.agent, undefined, 'create_training_rule');
        await mcpActor.run({ ...ctx, id: a.id, name: a.name, tool: 'create_training_rule' }, () =>
          processRule(ctx, r.id),
        );
      } else await processRule(ctx, r.id);
    } catch (e) {
      if (!(e as any)?.status) console.warn('Training rule deferred', r.id);
    }
  }
}
const mcq = z
  .object({
    type: z.literal('mcq'),
    question: z.string().trim().min(1).max(2000),
    options: z.array(z.string().trim().min(1).max(500)).min(2).max(10),
    answerIndex: z.number().int().nonnegative(),
    explanation: z.string().max(2000).optional(),
  })
  .strict()
  .refine((x) => x.answerIndex < x.options.length && new Set(x.options).size === x.options.length);
const open = z
  .object({
    type: z.literal('open'),
    question: z.string().trim().min(1).max(2000),
    answerReference: z.string().max(2000),
    points: z.number().int().min(1).max(100),
  })
  .strict();
export const trainingTools = [
  operation(
    'get_live_training_report',
    'View existing live path assignments and learner progress',
    'editor',
    { pathId: id.optional(), department: group.optional(), offset },
    async (a, c) => {
      await enabled(c);
      return {
        assignments: await q(
          `SELECT p.id AS "pathId",p.title,p.due_date AS due,m.user_id AS learner,u.name,g.department,
 jsonb_array_length(p.items) total,progress.done,coalesce(p.due_date<current_date,false) AND progress.done<jsonb_array_length(p.items) overdue
 FROM learning_paths p JOIN memberships m ON m.space_id=p.space_id AND p.assignees ? m.user_id::text
 JOIN users u ON u.id=m.user_id LEFT JOIN training_groups g ON g.user_id=m.user_id AND g.space_id=m.space_id
 CROSS JOIN LATERAL(SELECT count(*)::int done FROM path_progress WHERE path_id=p.id AND user_id=m.user_id
 AND item_index>=0 AND item_index<jsonb_array_length(p.items) AND done) progress
 WHERE p.space_id=$1 AND NOT EXISTS (SELECT 1 FROM (${procedurePaths}) managed WHERE managed.path_id=p.id)
 AND ($2::uuid IS NULL OR p.id=$2) AND ($3::text IS NULL OR lower(g.department)=lower($3))
 ORDER BY p.due_date,p.id,m.user_id LIMIT 50 OFFSET $4`,
          [c.spaceId, a.pathId, a.department, a.offset],
        ),
      };
    },
  ),

  operation(
    'get_my_training',
    'My active training cycles, deadlines and graded exam status',
    'read',
    { offset },
    async (a, c) => {
      await enabled(c);
      return {
        assignments: await q(
          `SELECT * FROM (${personalCycles}) a ORDER BY completed,due,rule LIMIT 50 OFFSET $3`,
          [c.spaceId, c.userId, a.offset],
        ),
      };
    },
  ),

  operation(
    'create_training_exam',
    'Create a graded SET quiz with custom questions',
    'write',
    {
      title: z.string().trim().min(1).max(160),
      items: z
        .array(z.union([mcq, open]))
        .min(1)
        .max(100),
      pageId: id.optional(),
      timeLimitSec: z.number().int().min(30).max(86400).optional(),
      shuffle: z.boolean().default(false),
    },
    async (a, c) => {
      await enabled(c);
      if (a.pageId) {
        if (
          !(await one('SELECT id FROM guidance_pages WHERE space_id=$1 AND id=$2 AND NOT superseded AND NOT is_template AND NOT working_copy', [
            c.spaceId,
            a.pageId,
          ]))
        )
          fail('Page unavailable.', 404);
        await assertEdit(c.spaceId, c.userId, 'pages', a.pageId, !c.personal);
      }
      return one(
        `INSERT INTO decks(space_id,kind,title,items,page_id,settings) VALUES($1,'quiz',$2,$3,$4,$5) RETURNING id,title`,
        [
          c.spaceId,
          a.title,
          JSON.stringify(a.items),
          a.pageId,
          JSON.stringify({ timeLimitSec: a.timeLimitSec, shuffle: a.shuffle }),
        ],
      );
    },
  ),
  operation(
    'set_employee_department',
    'Set or clear a training group for current members',
    'owner',
    { userIds: z.array(id).min(1).max(100), department: group.nullable() },
    async (a, c) =>
      tx(async (db) => {
        const members = await db.query(
          'SELECT user_id FROM memberships WHERE space_id=$1 AND user_id=ANY($2::uuid[]) FOR SHARE',
          [c.spaceId, a.userIds],
        );
        if (members.rowCount !== new Set(a.userIds).size) fail('Choose workspace members.', 400);
        if (a.department)
          await db.query(
            `INSERT INTO training_groups SELECT DISTINCT $1::uuid,u,$3::text FROM unnest($2::uuid[]) u ON CONFLICT(space_id,user_id) DO UPDATE SET department=excluded.department`,
            [c.spaceId, a.userIds, a.department],
          );
        else
          await db.query('DELETE FROM training_groups WHERE space_id=$1 AND user_id=ANY($2::uuid[])', [
            c.spaceId,
            a.userIds,
          ]);
        return { members: members.rowCount };
      }),
  ),
  operation(
    'create_training_rule',
    'Automatically enroll current and future members in a published edition',
    'owner',
    {
      requestId: id,
      editionId: id,
      quizId: id.optional(),
      passingPercent: z.number().int().min(1).max(100).default(80),
      audience: z.enum(['all', 'viewer', 'editor', 'owner']),
      department: group.optional(),
      dueDays: days,
      repeatDays: days.optional(),
      remindDaysBefore: z.number().int().min(0).max(90).optional(),
    },
    async (a, c) => {
      if (a.repeatDays && (!a.quizId || a.repeatDays < a.dueDays))
        fail('Recurring training requires a quiz and a cycle at least as long as its due window.', 400);
      const edition = await one(
        'SELECT path_id FROM path_editions e JOIN learning_paths p ON p.id=e.path_id WHERE e.id=$1 AND p.space_id=$2',
        [a.editionId, c.spaceId],
      );
      if (
        !edition ||
        (a.quizId &&
          !(await one(`SELECT id FROM decks WHERE space_id=$1 AND id=$2 AND kind='quiz'
            AND NOT EXISTS (SELECT 1 FROM procedure_study_decks WHERE deck_id=$2)`, [
            c.spaceId,
            a.quizId,
          ])))
      )
        fail('Edition or exam unavailable.', 404);
      await permission(c, edition);
      const fingerprint = hash([a, actor(c)?.id]);
      const rule = await tx(async db => {
        await checkLegacyRule(db, c.spaceId, edition.path_id, a.editionId, a.quizId);
        const { rows } = await db.query(
          `INSERT INTO training_rules(space_id,sponsor,agent,request_id,fingerprint,edition,quiz,pass,audience,department,due_days,repeat_days,reminder_days)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
           ON CONFLICT(space_id,sponsor,request_id) DO UPDATE SET request_id=excluded.request_id
           WHERE training_rules.fingerprint=excluded.fingerprint RETURNING id`,
          [c.spaceId,c.userId,actor(c)?.id,a.requestId,fingerprint,a.editionId,a.quizId,
            a.passingPercent,a.audience,a.department,a.dueDays,a.repeatDays,a.remindDaysBefore],
        );
        return rows[0];
      });
      if (!rule) fail('Request ID already used.');
      return processRule(c, rule.id);
    },
    'Activates immediately with SET notifications. Recurrence requires a new graded attempt each cycle. Use a confirmed audience and an identical requestId on retries. For managed procedures use the procedure_update handoff for future viewers instead.',
  ),
  operation(
    'list_training_rules',
    'List training rules and scheduled audiences',
    'editor',
    { offset },
    async (a, c) => {
      await enabled(c);
      return {
        rules: await q(
          `SELECT r.*,e.snapshot->>'title' title,e.number FROM training_rules r JOIN path_editions e ON e.id=r.edition WHERE space_id=$1 ORDER BY created_at DESC LIMIT 50 OFFSET $2`,
          [c.spaceId, a.offset],
        ),
      };
    },
  ),
  operation(
    'set_training_rule_enabled',
    'Pause or resume future enrollment and reminders',
    'owner',
    { ruleId: id, enabled: z.boolean() },
    async (a, c) => {
      const r = await find(c, a.ruleId);
      return tx(async db => {
        if (a.enabled) await checkLegacyRule(db, c.spaceId, r.path_id, r.edition, r.quiz, r.id);
        const { rows } = await db.query(
          'UPDATE training_rules SET enabled=$3 WHERE id=$1 AND space_id=$2 RETURNING id,enabled',
          [a.ruleId, c.spaceId, a.enabled],
        );
        return rows[0];
      });
    },
  ),
  operation(
    'run_training_rule',
    'Enroll eligible learners and run scheduled reminders now',
    'owner',
    { ruleId: id },
    async (a, c) => processRule(c, a.ruleId),
  ),
  operation(
    'send_training_reminders',
    'Remind incomplete learners on a training rule in SET at most once per day. Procedure reminders run automatically.',
    'owner',
    { ruleId: id },
    async (a, c) => processRule(c, a.ruleId, true),
  ),
  operation(
    'get_training_report',
    'Read cycle completion, deadlines and best graded exam percentages',
    'editor',
    {
      ruleId: id.optional(),
      department: group.optional(),
      history: z.boolean().default(false),
      offset,
      format: z.enum(['json', 'slack_blocks']).default('json'),
    },
    async (a, c) => {
      const result = await report(c, a);
      if (a.format === 'json') return result;
      const { trainingCard, formatCard } = await import('./cards.js');
      return {
        ...result,
        slack: formatCard(trainingCard(result, '/app/space/' + c.spaceId, a.offset)).slack,
      };
    },
    'Read training rule cycles, deadlines and best exam percentages. For procedure acknowledgements, first decisions and day-seven results hand off to a manager via review_workspace_action with alignment.',
  ),
];
