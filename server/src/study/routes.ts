import { hasGrant } from '../spaces/permissions.js';
import { presentedSession } from '../auth/session.js';
import { mcpActor } from '../mcp/actor.js';
import { delegatedUser, pairedBrowser } from '../lib/delegation.js';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { one, pool, q } from '../db.js';
import { requireResourceSpace, requireSpace, rid } from '../lib/http.js';
import { generateDeck, sm2, createDeckRecord, studySource, StudySourceError } from './generate.js';
import { computeMastery } from './mastery.js';
import { learningWeek, weekQuery } from './learningWeek.js';
import { requireSurface } from '../surfaces.js';
import { computeBrief, writeBriefToDaily } from './brief.js';
import { getCheckpointStates, parseCheckpoints, gradeCheckpoint, recordCheckpointRun, allCheckpointsPassed, autoTickPathsForPage } from './checkpoints.js';
import { deckToH5P } from './h5p.js';
import { buildAttemptItems, gradeAttempt, normalizeQuizItems, stripAnswers, visibleDeck, type QuizSettings } from './quiz.js';
import { recordActivity } from '../team/activity.js';
import { buildAssignmentsICS } from './ics.js';
import { config } from '../config.js';
import { currentDeck, livePath } from '../learning/procedureScope.js';

function csvCell(v: unknown): string {
  const s = v == null ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Members × quiz best-score % × path progress with at-risk flags (HTTP export + MCP tool share this). */
export async function buildGradebookCsv(spaceId: string): Promise<{ csv: string; memberCount: number; deckCount: number; pathCount: number }> {
  const members = await q(
    `SELECT u.id, u.name, u.email, m.role FROM memberships m JOIN users u ON u.id = m.user_id
     WHERE m.space_id = $1 ORDER BY u.name`,
    [spaceId]
  );
  const decks = await q<{ id: string; title: string; historical: boolean }>(
    `SELECT id, title, NOT (${currentDeck()}) AS historical FROM decks
      WHERE space_id = $1 AND kind = 'quiz' ORDER BY created_at`,
    [spaceId]
  );
  const paths = await q<{ id: string; title: string; assignees: string[]; past_due: boolean; item_count: number; historical: boolean }>(
    `SELECT id, title, assignees, due_date < current_date AS past_due, jsonb_array_length(items) AS item_count,
      NOT (${livePath}) AS historical FROM learning_paths lp WHERE space_id = $1 ORDER BY created_at`,
    [spaceId]
  );
  const attempts = await q(
    `SELECT user_id, deck_id, final_score, total_points, status FROM quiz_attempts
     WHERE space_id = $1 AND status = 'graded'`,
    [spaceId]
  );
  const progress = await q(
    `SELECT user_id, path_id, count(*) FILTER (WHERE done)::int AS done FROM path_progress
     WHERE path_id IN (SELECT id FROM learning_paths WHERE space_id = $1)
     GROUP BY user_id, path_id`,
    [spaceId]
  );

  const best = new Map<string, number>(); // userId|deckId -> best pct
  for (const a of attempts as any[]) {
    if (!a.total_points) continue;
    const pct = Math.round((Number(a.final_score) / Number(a.total_points)) * 100);
    const key = `${a.user_id}|${a.deck_id}`;
    best.set(key, Math.max(best.get(key) ?? -1, pct));
  }
  const pathTotals = new Map(paths.map((p: any) => [p.id, Number(p.item_count ?? 0)]));
  const doneFor = new Map<string, number>(); // userId|pathId -> done
  for (const p of progress as any[]) doneFor.set(`${p.user_id}|${p.path_id}`, p.done);

  const label = (row: { historical: boolean; title: string }) => row.historical ? 'History · ' + row.title : row.title;
  const header = ['Member', 'Email', 'Role', ...decks.flatMap(d => [`${label(d)} (best %)`, `${label(d)} attempts`]),
    ...paths.flatMap(p => [`${label(p)} progress`, `${label(p)} overdue?`]), 'At risk'];
  const attemptCount = new Map<string, number>();
  for (const a of attempts as any[]) attemptCount.set(`${a.user_id}|${a.deck_id}`, (attemptCount.get(`${a.user_id}|${a.deck_id}`) ?? 0) + 1);

  const lines = [header.map(csvCell).join(',')];
  for (const m of members as any[]) {
    const cells: unknown[] = [m.name, m.email, m.role];
    let atRisk = false;
    for (const d of decks as any[]) {
      const pct = best.get(`${m.id}|${d.id}`);
      if (!d.historical && pct != null && pct < 60) atRisk = true;
      cells.push(pct ?? '', attemptCount.get(`${m.id}|${d.id}`) ?? 0);
    }
    for (const p of paths as any[]) {
      const total = pathTotals.get(p.id) ?? 0;
      const done = doneFor.get(`${m.id}|${p.id}`) ?? 0;
      const overdue = !p.historical && p.assignees.includes(m.id) && p.past_due && done < total;
      if (overdue) atRisk = true;
      cells.push(total ? `${done}/${total}` : '', overdue ? 'yes' : '');
    }
    cells.push(atRisk ? 'yes' : '');
    lines.push(cells.map(csvCell).join(','));
  }
  return { csv: lines.join('\n'), memberCount: members.length, deckCount: decks.length, pathCount: paths.length };
}

// Keep gradebooks and closed attempts available, but do not launch, export
// or resume a quiz withheld by an approved procedure change.
const availableDeck = currentDeck();
const retiredAttempt = `EXISTS (SELECT 1 FROM procedure_retired r
  WHERE r.space_id=quiz_attempts.space_id AND r.kind='quiz' AND r.target_id=quiz_attempts.deck_id)`;
const retiredMessage = 'This quiz has been retired. Check My Tasks for the current assignment.';

export function listStudyDecks(spaceId: string, notebookId?: string) {
  return q(
    `SELECT id, notebook_id, kind, title,
       (CASE WHEN jsonb_typeof(items) = 'array' THEN jsonb_array_length(items)
             WHEN jsonb_typeof(items->'items') = 'array' THEN jsonb_array_length(items->'items')
             WHEN jsonb_typeof(items->'cards') = 'array' THEN jsonb_array_length(items->'cards')
             WHEN jsonb_typeof(items->'segments') = 'array' THEN jsonb_array_length(items->'segments')
             ELSE 0 END) AS item_count,
       created_at
     FROM decks WHERE space_id = $1 AND ($2::uuid IS NULL OR notebook_id = $2::uuid)
       AND ${availableDeck} ORDER BY created_at DESC`,
    [spaceId, notebookId ?? null]
  );
}

export async function studyRoutes(app: FastifyInstance) {
  // deck → .h5p package download (LMS interop; libraries cached under DATA_DIR)
  app.get('/decks/:id/h5p', async (req, reply) => {
    const id = (req.params as any).id;
    const ctx = await requireResourceSpace(req, reply, 'decks', id);
    if (!ctx) return;
    const deck = await one<any>(`SELECT * FROM decks WHERE id = $1 AND ${availableDeck}`, [id]);
    if (!deck) return reply.code(404).send({ error: 'Deck not found' });
    try {
      const buf = await deckToH5P(deck, req.user!, ctx.role);
      reply.header('content-type', 'application/zip');
      reply.header('content-disposition', `attachment; filename="${deck.title.replace(/[^\w.-]+/g, '_').slice(0, 60) || 'deck'}.h5p"`);
      return reply.send(buf);
    } catch (e: any) {
      return reply.code(e.statusCode ?? 500).send({ error: `H5P export failed: ${e?.message ?? e}` });
    }
  });

  app.get('/spaces/:spaceId/decks', async (req, reply) => {
    const spaceId = (req.params as any).spaceId;
    if (!(await requireSpace(req, reply, spaceId))) return;
    const notebookId = (req.query as any).notebookId;
    return { decks: await listStudyDecks(spaceId, notebookId) };
  });

  app.post('/notebooks/:id/generate', async (req, reply) => {
    const id = rid((req.params as any).id);
    const ctx = await requireResourceSpace(req, reply, 'notebooks', id, 'editor', 'generate');
    if (!ctx) return;
    const body = z
      .object({ kind: z.enum(['flashcards', 'quiz', 'studyguide', 'audio']), topic: z.string().optional(), count: z.number().int().min(3).max(40).optional(), openCount: z.number().int().min(0).max(10).optional() })
      .parse(req.body);
    try {
      const result = await generateDeck(ctx.spaceId, id, body.kind, body.topic, body.count ?? 12, body.openCount ?? 0);
      const titles: Record<string, string> = {
        flashcards: 'Flashcards',
        quiz: 'Quiz',
        studyguide: 'Study guide',
        audio: 'Audio overview',
      };
      const deck = await createDeckRecord(ctx.spaceId, id, body.kind, `${titles[body.kind]}${body.topic ? ' — ' + body.topic : ''}`, result);
      return { deck };
    } catch (e: any) {
      return reply.code(502).send({ error: e.message ?? String(e) });
    }
  });

  // Page-scoped study material: the page's markdown is the grounding source,
  // and the deck links back to the page so quiz/SRS results feed the
  // mastery map (GET /spaces/:id/mastery).
  app.post('/pages/:id/generate', async (req, reply) => {
    const id = rid((req.params as any).id);
    const ctx = await requireResourceSpace(req, reply, 'pages', id, 'editor', 'generate');
    if (!ctx) return;
    const body = z
      .object({ kind: z.enum(['flashcards', 'quiz', 'studyguide', 'audio']), topic: z.string().optional(), count: z.number().int().min(3).max(40).optional(), openCount: z.number().int().min(0).max(10).optional() })
      .parse(req.body);
    try {
      const page = await studySource(ctx.spaceId, id);
      const result = await generateDeck(ctx.spaceId, null, body.kind, body.topic, body.count ?? 12, body.openCount ?? 0, page);
      const titles: Record<string, string> = {
        flashcards: 'Flashcards',
        quiz: 'Quiz',
        studyguide: 'Study guide',
        audio: 'Audio overview',
      };
      const deck = await createDeckRecord(ctx.spaceId, null, body.kind, `${titles[body.kind]} — ${page.title}${body.topic ? ` — ${body.topic}` : ''}`, result, page);
      const { bus } = await import('../lib/events.js');
      bus.publish({ spaceId: ctx.spaceId, type: 'deck_created', payload: { deckId: deck.id } });
      return { deck };
    } catch (e: any) {
      if (e instanceof StudySourceError) return reply.code(409).send({ error: e.message });
      return reply.code(502).send({ error: e.message ?? String(e) });
    }
  });

  /** Per-page mastery states (paths + page-linked quizzes + SM-2) for the graph's Mastery color mode. */
  app.get('/spaces/:spaceId/mastery', async (req, reply) => {
    const spaceId = (req.params as any).spaceId;
    if (!(await requireSpace(req, reply, spaceId))) return;
    reply.header('Cache-Control', 'private, no-store');
    const personal = !mcpActor.getStore() && (pairedBrowser(req) ||
      (!delegatedUser(req) && presentedSession(req)?.userId === req.user!.id));
    const mastery = await computeMastery(spaceId, req.user!.id, personal ? 'personal' : 'delegated');
    return { mastery };
  });

  app.get('/spaces/:spaceId/learning-week', async (req, reply) => {
    reply.header('Cache-Control', 'private, no-store');
    const spaceId = rid((req.params as any).spaceId);
    if (!(await requireSpace(req, reply, spaceId))) return;
    if (mcpActor.getStore() || (!pairedBrowser(req) &&
        (delegatedUser(req) || presentedSession(req)?.userId !== req.user!.id))) {
      return reply.code(403).send({ error: 'Open My learning with your own account.' });
    }
    if (!(await requireSurface(reply, spaceId, 'paths'))) return;
    const zone = weekQuery.safeParse(req.query);
    if (!zone.success) return reply.code(400).send({ error: 'Choose a valid time zone.' });
    return { days: await learningWeek(spaceId, req.user!.id, zone.data) };
  });

  /** Daily Brief: reviews due, decaying pages, ranked next-steps, recent builds, stale-but-linked pages. */
  app.get('/spaces/:spaceId/brief', async (req, reply) => {
    const spaceId = (req.params as any).spaceId;
    if (!(await requireSpace(req, reply, spaceId))) return;
    const brief = await computeBrief(spaceId, req.user!.id);
    return { brief };
  });

  /** Stamp the brief into today's daily note (idempotent per day — marked with an HTML comment). */
  app.post('/spaces/:spaceId/brief/to-daily', async (req, reply) => {
    const spaceId = (req.params as any).spaceId;
    if (!(await requireSpace(req, reply, spaceId, 'editor', 'briefs'))) return;
    try {
      const result = await writeBriefToDaily(spaceId, req.user!.id);
      return result;
    } catch (e: any) {
      return reply.code(500).send({ error: e.message ?? String(e) });
    }
  });

  /** Deliver the brief to the requesting user right now: daily note + notification + push (what the scheduler runs). */
  app.post('/spaces/:spaceId/brief/deliver', async (req, reply) => {
    const spaceId = (req.params as any).spaceId;
    if (!(await requireSpace(req, reply, spaceId, 'editor', 'briefs'))) return;
    const { deliverBrief } = await import('./briefScheduler.js');
    const results = await deliverBrief(req.user!.id, spaceId);
    return { delivered: results.filter((r) => r.written).length, results };
  });

  // ---- project checkpoints (runnable milestones inside ```js blocks) ----

  app.get('/pages/:id/checkpoints', async (req, reply) => {
    const id = rid((req.params as any).id);
    const ctx = await requireResourceSpace(req, reply, 'pages', id);
    if (!ctx) return;
    return { checkpoints: await getCheckpointStates(id, req.user!.id) };
  });

  app.post('/pages/:id/checkpoints/:index/run', async (req, reply) => {
    const id = rid((req.params as any).id);
    const ctx = await requireResourceSpace(req, reply, 'pages', id, 'editor', 'checkpoints');
    if (!ctx) return;
    const index = Number((req.params as any).index);
    const page = await one<{ markdown: string | null }>(`SELECT markdown FROM guidance_pages WHERE id = $1 AND NOT superseded AND release_id IS NULL`, [id]);
    const checkpoints = parseCheckpoints(page?.markdown ?? '');
    const checkpoint = checkpoints[index];
    if (!checkpoint) return reply.code(404).send({ error: 'No such checkpoint on this page' });
    const run = gradeCheckpoint(checkpoint);
    await recordCheckpointRun(id, req.user!.id, run);
    const allPassed = await allCheckpointsPassed(id, req.user!.id);
    const pathsTicked = allPassed ? await autoTickPathsForPage(ctx.spaceId, id, req.user!.id) : [];
    if (run.passed || pathsTicked.length) {
      const { bus } = await import('../lib/events.js');
      bus.publish({ spaceId: ctx.spaceId, type: 'db_updated', payload: { pageId: id } });
    }
    return { run, allPassed, pathsTicked };
  });

  app.get('/decks/:id', async (req, reply) => {
    const id = rid((req.params as any).id);
    const ctx = await requireResourceSpace(req, reply, 'decks', id);
    if (!ctx) return;
    const deck = await one<any>(`SELECT decks.*,
        kind='quiz' AND EXISTS(SELECT 1 FROM procedure_study_decks WHERE deck_id=decks.id) AS "practiceOnly",
        (SELECT jsonb_build_object('title',r.title,'pathId',h.path_id,'editionId',v.id,
          'number',v.number,'releaseId',h.release_id,'lessons',
          CASE WHEN owned.deck_id IS NOT NULL THEN (SELECT jsonb_agg(item-'recall'-'note' ORDER BY pos)
            FROM jsonb_array_elements(v.snapshot->'lessons') WITH ORDINALITY lessons(item,pos)
            WHERE owned.kind<>'quiz' OR item ? 'recall') END)
         FROM procedure_guidance h JOIN procedure_releases r ON r.id=h.release_id
         JOIN path_editions v ON v.id=r.edition_id
         JOIN settings s ON s.space_id=h.space_id AND s.data @> '{"surfaces":{"paths":true}}'
         LEFT JOIN procedure_study_decks owned ON owned.release_id=h.release_id AND owned.deck_id=decks.id
         WHERE h.space_id=decks.space_id AND h.page_id=decks.page_id) AS procedure
       FROM decks WHERE id=$1 AND ${availableDeck}`, [id]);
    if (!deck) return reply.code(404).send({ error: 'Deck not found' });
    if (!deck.procedure) delete deck.procedure;
    if (!deck.practiceOnly) delete deck.practiceOnly;
    const reviews = await q(
      `SELECT item_index, ease, interval_days, reps, due_at, last_grade FROM reviews WHERE deck_id = $1 AND user_id = $2`,
      [id, req.user!.id]
    );
    const attempts = await q(
      `SELECT id, status, total_points, auto_score, final_score, late, started_at, submitted_at, deadline
       FROM quiz_attempts WHERE deck_id = $1 AND user_id = $2 ORDER BY started_at DESC`,
      [id, req.user!.id]
    );
    return { deck: visibleDeck(deck, ctx.role), reviews, attempts };
  });

  // ---- quiz integrity: per-deck settings, server-side attempts, grading ----

  const quizSettingsSchema = z.object({
    shuffle: z.boolean().optional(),
    shuffleOptions: z.boolean().optional(),
    timeLimitSec: z.number().int().min(30).max(24 * 3600).nullable().optional(),
    attemptLimit: z.number().int().min(1).max(100).nullable().optional(),
    drawCount: z.number().int().min(1).max(200).nullable().optional(),
  });

  app.patch('/decks/:id/settings', async (req, reply) => {
    const id = rid((req.params as any).id);
    const ctx = await requireResourceSpace(req, reply, 'decks', id, 'editor', 'decks');
    if (!ctx) return;
    const patch = quizSettingsSchema.parse(req.body);
    const deck = await one<{ settings: QuizSettings }>(`SELECT settings FROM decks WHERE id = $1`, [id]);
    const next = { ...(deck?.settings ?? {}), ...patch };
    if (!await one(`UPDATE decks SET settings = $2 WHERE id = $1 AND ${availableDeck}
        AND NOT EXISTS (SELECT 1 FROM procedure_study_decks WHERE deck_id=$1) RETURNING id`, [id, JSON.stringify(next)]))
      return reply.code(409).send({ error: 'This material is retired or part of an approved procedure.' });
    return { settings: next };
  });

  app.post('/decks/:id/attempts', async (req, reply) => {
    const id = rid((req.params as any).id);
    const ctx = await requireResourceSpace(req, reply, 'decks', id);
    if (!ctx) return;
    const userId = req.user!.id;
    const db = await pool.connect();
    try {
      // Serialize starts before counting attempts. Two tabs or a lost response
      // must resume one snapshot with the same shuffled order and deadline.
      await db.query('BEGIN');
      const { rows: [deck] } = await db.query<{ kind: string; items: any; settings: QuizSettings; practice: boolean }>(
        `SELECT kind, items, settings, EXISTS(SELECT 1 FROM procedure_study_decks WHERE deck_id=$1) AS practice
         FROM decks WHERE id = $1 AND ${availableDeck} FOR UPDATE`, [id]
      );
      if (!deck || deck.kind !== 'quiz' || deck.practice) {
        await db.query('ROLLBACK');
        if (!deck) return reply.code(409).send({ error: retiredMessage });
        if (deck.practice) return reply.code(409).send({ error: 'Use this procedure quiz for private practice only.' });
        return reply.code(400).send({ error: 'Not a quiz deck' });
      }
      const { rows: [open] } = await db.query(
        `SELECT id, deadline, started_at, items_snapshot, answers FROM quiz_attempts
         WHERE deck_id=$1 AND user_id=$2 AND status='in_progress' ORDER BY started_at DESC LIMIT 1 FOR UPDATE`,
        [id, userId]
      );
      if (open) {
        await db.query('COMMIT');
        const { items_snapshot, ...attempt } = open;
        return { attempt: { ...attempt, items: stripAnswers(normalizeQuizItems(items_snapshot)) } };
      }
      const settings = deck.settings ?? {};
      if (settings.attemptLimit) {
        const { rows: [used] } = await db.query<{ n: number }>(
          'SELECT count(*)::int AS n FROM quiz_attempts WHERE deck_id=$1 AND user_id=$2', [id, userId]
        );
        if (used.n >= settings.attemptLimit) {
          await db.query('ROLLBACK');
          return reply.code(403).send({ error: `Attempt limit reached (${settings.attemptLimit})` });
        }
      }
      const items = buildAttemptItems(normalizeQuizItems(deck.items?.items ?? deck.items ?? []), settings);
      const deadline = settings.timeLimitSec ? new Date(Date.now() + settings.timeLimitSec * 1000) : null;
      const { rows: [attempt] } = await db.query(
        `INSERT INTO quiz_attempts (deck_id, space_id, user_id, items_snapshot, deadline)
         SELECT id,space_id,$3,$4,$5 FROM decks WHERE id=$1 AND space_id=$2 AND ${availableDeck}
         RETURNING id, deadline, started_at`,
        [id, ctx.spaceId, userId, JSON.stringify(items), deadline]
      );
      await db.query('COMMIT');
      if (!attempt) return reply.code(409).send({ error: retiredMessage });
      return { attempt: { ...attempt, items: stripAnswers(items) } };
    } catch (error) {
      await db.query('ROLLBACK');
      throw error;
    } finally { db.release(); }
  });

  app.get('/attempts/:id', async (req, reply) => {
    const id = rid((req.params as any).id);
    const ctx = await requireResourceSpace(req, reply, 'quiz_attempts', id);
    if (!ctx) return;
    const a = await one<any>(`SELECT *, ${retiredAttempt} AS historical FROM quiz_attempts WHERE id = $1`, [id]);
    if (!a) return reply.code(404).send({ error: 'Attempt not found' });
    const mine = a.user_id === req.user!.id;
    const grader = ctx.role !== 'viewer' || await hasGrant(ctx.spaceId, req.user!.id, 'grading');
    if (!mine && !grader) return reply.code(403).send({ error: 'Requires editor access' });
    if (a.historical && a.status === 'in_progress') return reply.code(409).send({ error: retiredMessage });
    const items = normalizeQuizItems(a.items_snapshot);
    // students never see answers mid-attempt; editors grading a submitted attempt do
    const showAnswers = a.status !== 'in_progress' || grader;
    return {
      attempt: {
        id: a.id,
        ...(a.historical ? { historical: true } : {}),
        deck_id: a.deck_id,
        user_id: a.user_id,
        status: a.status,
        deadline: a.deadline,
        late: a.late,
        started_at: a.started_at,
        submitted_at: a.submitted_at,
        total_points: a.total_points,
        auto_score: a.auto_score,
        final_score: a.final_score,
        manual: a.manual,
        answers: mine || a.status !== 'in_progress' ? a.answers : undefined,
        items: a.status === 'in_progress' && !showAnswers ? stripAnswers(items) : items,
      },
    };
  });

  app.patch('/attempts/:id', async (req, reply) => {
    const id = rid((req.params as any).id);
    const ctx = await requireResourceSpace(req, reply, 'quiz_attempts', id);
    if (!ctx) return;
    const body = z.object({ answers: z.record(z.string(), z.any()) }).parse(req.body);
    const a = await one<any>(`SELECT * FROM quiz_attempts WHERE id = $1`, [id]);
    if (!a || a.user_id !== req.user!.id) return reply.code(403).send({ error: 'Not your attempt' });
    if (a.status !== 'in_progress') return reply.code(409).send({ error: 'Attempt already submitted' });
    if (a.deadline && new Date(a.deadline).getTime() < Date.now()) {
      return reply.code(409).send({ error: 'Time is up', closed: true });
    }
    const saved = await one(`UPDATE quiz_attempts SET answers = $2 WHERE id = $1
      AND status='in_progress' AND (deadline IS NULL OR deadline >= now()) AND NOT ${retiredAttempt} RETURNING id`, [id, JSON.stringify(body.answers)]);
    if (!saved) return reply.code(409).send({ error: retiredMessage });
    return { ok: true };
  });

  app.post('/attempts/:id/submit', async (req, reply) => {
    const id = rid((req.params as any).id);
    const ctx = await requireResourceSpace(req, reply, 'quiz_attempts', id);
    if (!ctx) return;
    const body = z.object({ answers: z.record(z.string(), z.any()).optional() }).parse(req.body ?? {});
    const a = await one<any>(`SELECT * FROM quiz_attempts WHERE id = $1`, [id]);
    if (!a || a.user_id !== req.user!.id) return reply.code(403).send({ error: 'Not your attempt' });
    if (a.status !== 'in_progress') return reply.code(409).send({ error: 'Already submitted' });
    const answers = { ...(a.answers ?? {}), ...(body.answers ?? {}) };
    const late = !!(a.deadline && Date.now() > new Date(a.deadline).getTime());
    const items = normalizeQuizItems(a.items_snapshot);
    const graded = gradeAttempt(items, answers, []);
    const submitted = await one(
      `UPDATE quiz_attempts SET status = $2, answers = $3, total_points = $4, auto_score = $5,
         final_score = CASE WHEN $6 THEN $7::numeric ELSE NULL END, late = $8, submitted_at = now(),
         graded_at = CASE WHEN $6 THEN now() END
       WHERE id = $1 AND status='in_progress' AND NOT ${retiredAttempt} RETURNING id`,
      [id, graded.complete ? 'graded' : 'submitted', JSON.stringify(answers), graded.totalPoints, graded.autoScore, graded.complete, graded.finalScore, late]
    );
    if (!submitted) return reply.code(409).send({ error: retiredMessage });
    return {
      attempt: {
        id,
        status: graded.complete ? 'graded' : 'submitted',
        total_points: graded.totalPoints,
        auto_score: graded.autoScore,
        final_score: graded.complete ? graded.finalScore : null,
        late,
        open_count: graded.openCount,
      },
      items, // submitted → answers are visible to the student for review
      answers,
    };
  });

  app.get('/decks/:id/attempts', async (req, reply) => {
    const id = rid((req.params as any).id);
    const ctx = await requireResourceSpace(req, reply, 'decks', id, 'editor', 'grading');
    if (!ctx) return;
    const rows = await q(
      `SELECT a.id, a.user_id, a.status, a.total_points, a.auto_score, a.final_score, a.manual,
              a.late, a.started_at, a.submitted_at, u.name AS user_name, u.email AS user_email
       FROM quiz_attempts a JOIN users u ON u.id = a.user_id
       WHERE a.deck_id = $1 ORDER BY a.started_at DESC`,
      [id]
    );
    return { attempts: rows };
  });

  app.post('/attempts/:id/grade', async (req, reply) => {
    const id = rid((req.params as any).id);
    const ctx = await requireResourceSpace(req, reply, 'quiz_attempts', id, 'editor', 'grading');
    if (!ctx) return;
    const body = z
      .object({ grades: z.array(z.object({ index: z.number().int().min(0), score: z.number().min(0), feedback: z.string().max(2000).optional() })) })
      .parse(req.body);
    const a = await one<any>(`SELECT * FROM quiz_attempts WHERE id = $1`, [id]);
    if (!a) return reply.code(404).send({ error: 'Attempt not found' });
    if (a.status === 'in_progress') return reply.code(409).send({ error: 'Attempt not submitted yet' });
    const items = normalizeQuizItems(a.items_snapshot);
    if (body.grades.some(g => items[g.index]?.type !== 'open') ||
      new Set(body.grades.map(g => g.index)).size !== body.grades.length) {
      return reply.code(400).send({ error: 'Provide at most one score for each written answer.' });
    }
    const graded = gradeAttempt(items, a.answers ?? {}, body.grades);
    await q(
      `UPDATE quiz_attempts SET manual = $2, status = $3, final_score = $4::numeric, graded_at = now(), graded_by = $5 WHERE id = $1`,
      [id, JSON.stringify(graded.manual), graded.complete ? 'graded' : 'submitted', graded.complete ? graded.finalScore : null, req.user!.id]
    );
    return { attempt: { id, status: graded.complete ? 'graded' : 'submitted', final_score: graded.complete ? graded.finalScore : null } };
  });

  // ---- my assignment deadlines as an .ics calendar (all-day events) ----

  app.get('/spaces/:spaceId/assignments.ics', async (req, reply) => {
    const spaceId = (req.params as any).spaceId;
    if (!(await requireSpace(req, reply, spaceId))) return;
    const rows = await q<{ id: string; title: string; due_date: string }>(
      `SELECT id, title, due_date::text AS due_date FROM learning_paths lp
       WHERE space_id = $1 AND due_date IS NOT NULL AND assignees ? ($2::text) AND ${livePath}
       ORDER BY due_date`,
      [spaceId, req.user!.id]
    );
    const ics = buildAssignmentsICS(
      rows.map((r) => ({
        uid: `path-${r.id}`,
        title: r.title,
        dueDate: r.due_date,
        url: `${config.appUrl.replace(/\/+$/, '')}/app/space/${spaceId}/paths#${r.id}`,
      }))
    );
    reply.header('content-type', 'text/calendar; charset=utf-8');
    reply.header('content-disposition', 'attachment; filename="set-assignments.ics"');
    return ics;
  });

  // ---- gradebook: members × quiz decks × learning paths, CSV for LMS import ----

  app.get('/spaces/:spaceId/gradebook.csv', async (req, reply) => {
    const spaceId = (req.params as any).spaceId;
    if (!(await requireSpace(req, reply, spaceId, 'editor', 'grading'))) return;
    const { csv, memberCount, deckCount, pathCount } = await buildGradebookCsv(spaceId);
    reply.header('content-type', 'text/csv; charset=utf-8');
    reply.header('content-disposition', `attachment; filename="gradebook-${spaceId.slice(0, 8)}.csv"`);
    void recordActivity(spaceId, req.user!.id, 'gradebook_exported', { members: memberCount, decks: deckCount, paths: pathCount });
    return csv;
  });

  app.delete('/decks/:id', async (req, reply) => {
    const id = rid((req.params as any).id);
    const ctx = await requireResourceSpace(req, reply, 'decks', id, 'editor', 'decks');
    if (!ctx) return;
    if (!await one(`DELETE FROM decks WHERE id = $1 AND ${availableDeck}
        AND NOT EXISTS (SELECT 1 FROM procedure_study_decks WHERE deck_id=$1) RETURNING id`, [id]))
      return reply.code(409).send({ error: 'Approved and retired materials are kept for learner history.' });
    return { ok: true };
  });

  app.post('/decks/:id/review', async (req, reply) => {
    const id = rid((req.params as any).id);
    const ctx = await requireResourceSpace(req, reply, 'decks', id);
    if (!ctx) return;
    const body = z.object({ itemIndex: z.number().int().min(0), grade: z.number().int().min(0).max(3) }).parse(req.body);
    const current = await one<{ ease: number; interval_days: number; reps: number }>(
      `SELECT ease, interval_days, reps FROM reviews WHERE deck_id = $1 AND user_id = $2 AND item_index = $3`,
      [id, req.user!.id, body.itemIndex]
    );
    const next = sm2(body.grade, current?.ease ?? 2.5, current?.interval_days ?? 0, current?.reps ?? 0);
    const saved = await one(
      `INSERT INTO reviews (deck_id, user_id, item_index, ease, interval_days, reps, due_at, last_grade)
       SELECT id, $2, $3, $4, $5, $6, $7, $8 FROM decks
       WHERE id=$1 AND kind='flashcards' AND ${availableDeck}
         AND $3::int < jsonb_array_length(CASE WHEN jsonb_typeof(items)='array' THEN items ELSE items->'cards' END)
       ON CONFLICT (deck_id, user_id, item_index) DO UPDATE SET
         ease = EXCLUDED.ease, interval_days = EXCLUDED.interval_days, reps = EXCLUDED.reps,
         due_at = EXCLUDED.due_at, last_grade = EXCLUDED.last_grade RETURNING deck_id`,
      [id, req.user!.id, body.itemIndex, next.ease, next.intervalDays, next.reps, next.dueAt, body.grade]
    );
    if (!saved) return reply.code(409).send({ error: 'Card unavailable. Check My Tasks for current work.' });
    return { review: next };
  });
}
