import { q } from '../db.js';
import { validRecallSql } from '../learning/practice.js';
import { parseCheckpoints } from './checkpoints.js';

export type MasteryState = 'mastered' | 'learning' | 'decaying';

export interface PageMastery {
  state: MasteryState;
  source: keyof PageMastery['signals'];
  signals: {
    paths: { done: number; total: number };
    practice: { total: number; rated: number; again: number; due: number; retained: number };
    quizzes: { attempts: number; bestRatio: number; graded: number; pending: number; late: number };
    reviews: { total: number; overdue: number; avgEase: number; cards: number; again: number; retained: number };
    checkpoints: { passed: number; total: number };
  };
}

type Signals = PageMastery['signals'];

function emptySignals(): Signals {
  return {
    paths: { done: 0, total: 0 },
    practice: { total: 0, rated: 0, again: 0, due: 0, retained: 0 },
    quizzes: { attempts: 0, bestRatio: 0, graded: 0, pending: 0, late: 0 },
    reviews: { total: 0, overdue: 0, avgEase: 0, cards: 0, again: 0, retained: 0 },
    checkpoints: { passed: 0, total: 0 },
  };
}

interface Lesson {
  page_id: string;
  done: boolean;
  recall: boolean;
  rating: 'again' | 'good' | 'easy' | null;
  minutes: number | null;
  due: boolean | null;
}

function countLesson({ paths, practice }: Signals, step: Lesson) {
  paths.total++;
  if (!step.done) return;
  paths.done++;
  if (!step.recall) return;
  practice.total++;
  if (!step.rating || !step.minutes || step.due === null) return;
  practice.rated++;
  if (step.rating === 'again') practice.again++;
  if (step.due) practice.due++;
  // nextMinutes in learning/practice starts or resets Good to one day
  // and Easy to three. Only a longer interval proves a successful return.
  const firstInterval = step.rating === 'good' ? 1440 : 4320;
  if (!step.due && step.rating !== 'again' && step.minutes > firstInterval) practice.retained++;
}

function assess(signals: Signals): PageMastery {
  const { practice, quizzes, reviews, checkpoints } = signals;
  const result = (state: MasteryState, source: keyof Signals) => ({ state, source, signals });

  // A current need for review takes priority over an earlier success.
  if (practice.again || practice.due) return result('decaying', 'practice');
  if (reviews.again || (reviews.total && reviews.overdue * 3 >= reviews.total)) return result('decaying', 'reviews');
  if (quizzes.graded && quizzes.bestRatio < 0.5) return result('decaying', 'quizzes');

  if (quizzes.graded && quizzes.bestRatio >= 0.8) return result('mastered', 'quizzes');
  if (checkpoints.total && checkpoints.passed === checkpoints.total) return result('mastered', 'checkpoints');
  if (practice.total && practice.retained === practice.total) return result('mastered', 'practice');
  if (reviews.cards && reviews.retained === reviews.cards) return result('mastered', 'reviews');

  return result('learning', practice.total ? 'practice' : quizzes.attempts ? 'quizzes'
    : checkpoints.total ? 'checkpoints' : reviews.total ? 'reviews' : 'paths');
}

/**
 * Personal graph evidence for an authorized workspace member. Briefs can
 * become shared pages, so that mode reads only the flashcard schedule and
 * flags overdue cards without consulting personal ratings or assessment data.
 */
export async function computeMastery(
  spaceId: string, userId: string, mode: 'personal' | 'brief' = 'personal'
): Promise<Record<string, PageMastery>> {
  const params = [spaceId, userId];
  const byPage = new Map<string, Signals>();
  function page(id: string) {
    let signals = byPage.get(id);
    if (!signals) byPage.set(id, signals = emptySignals());
    return signals;
  }

  // Count only real cards in decks this learner has started. Never infer
  // success from the default ease of a new or just-forgotten card.
  const decks = await q<{
    page_id: string; cards: number; total: number; overdue: number;
    ease: number; again: number; retained: number;
  }>(
    `SELECT d.page_id, deck.cards, count(*)::int AS total,
       count(*) FILTER (WHERE r.due_at <= now())::int AS overdue,
       ${mode === 'brief' ? '0 AS ease, 0 AS again, 0 AS retained' : `
       sum(r.ease) AS ease, count(*) FILTER (WHERE r.last_grade = 0)::int AS again,
       count(*) FILTER (WHERE r.reps >= 2 AND r.last_grade IN (2, 3) AND r.due_at > now())::int AS retained`}
     FROM reviews r JOIN decks d ON d.id = r.deck_id
     JOIN pages p ON p.id = d.page_id AND p.space_id = d.space_id
     CROSS JOIN LATERAL (SELECT CASE
       WHEN jsonb_typeof(d.items -> 'cards') = 'array' THEN jsonb_array_length(d.items -> 'cards')
       WHEN jsonb_typeof(d.items) = 'array' THEN jsonb_array_length(d.items)
       ELSE 0 END AS cards) deck
     WHERE d.space_id = $1 AND r.user_id = $2 AND d.kind = 'flashcards'
       AND p.deleted_at IS NULL AND NOT p.is_template AND r.item_index >= 0 AND r.item_index < deck.cards
     GROUP BY d.id, deck.cards`, params
  );
  for (const deck of decks) {
    const reviews = page(deck.page_id).reviews;
    reviews.total += deck.total;
    reviews.overdue += deck.overdue;
    reviews.cards += deck.cards;
    reviews.retained += deck.retained;
    reviews.again += deck.again;
    reviews.avgEase += deck.ease;
  }
  for (const { reviews } of byPage.values()) {
    reviews.avgEase = Math.round(100 * reviews.avgEase / reviews.total) / 100;
  }

  if (mode === 'personal') {
    const lessons = await q<Lesson>(
      `SELECT p.id AS page_id, COALESCE(pp.done, false) AS done,
         (pp.done AND ${validRecallSql}) IS TRUE AS recall,
         pp.practice_last_rating AS rating, pp.practice_minutes AS minutes, pp.practice_due_at <= now() AS due
       FROM learning_paths lp
       JOIN memberships m ON m.space_id = lp.space_id AND m.user_id = $2
       JOIN settings s ON s.space_id = lp.space_id AND s.data @> '{"surfaces":{"paths":true}}'
       CROSS JOIN LATERAL jsonb_array_elements(lp.items) WITH ORDINALITY AS step(item, pos)
       JOIN pages p ON p.space_id = lp.space_id AND p.id::text = (step.item ->> 'pageId')
       LEFT JOIN path_progress pp ON pp.path_id = lp.id AND pp.user_id = $2 AND pp.item_index = step.pos - 1
       WHERE lp.space_id = $1 AND p.deleted_at IS NULL AND NOT p.is_template
         AND (lp.assignees ? m.user_id::text OR pp.done)`, params
    );
    for (const step of lessons) countLesson(page(step.page_id), step);

    const attempts = await q<{
      page_id: string; status: string; late: boolean; ratio: string | number | null;
    }>(
      `SELECT d.page_id, a.status, a.late, a.final_score / NULLIF(a.total_points, 0) AS ratio
       FROM quiz_attempts a JOIN decks d ON d.id = a.deck_id AND d.space_id = a.space_id
       JOIN pages p ON p.id = d.page_id AND p.space_id = d.space_id
       WHERE a.space_id = $1 AND a.user_id = $2 AND d.kind = 'quiz'
         AND p.deleted_at IS NULL AND NOT p.is_template
         AND a.status IN ('submitted', 'graded') AND a.total_points > 0`, params
    );
    for (const attempt of attempts) {
      const quizzes = page(attempt.page_id).quizzes;
      quizzes.attempts++;
      if (attempt.late) { quizzes.late++; continue; }
      if (attempt.status !== 'graded') { quizzes.pending++; continue; }
      // pg returns numeric as a string. Compare before any display rounding.
      const ratio = Number(attempt.ratio ?? NaN);
      if (!Number.isFinite(ratio) || ratio < 0 || ratio > 1) continue;
      quizzes.graded++;
      quizzes.bestRatio = Math.max(quizzes.bestRatio, ratio);
    }

    // Results are positional. Re-read the current markers once per attempted
    // page and require a fresh pass after edits that may have replaced a task.
    const runs = await q<{ page_id: string; markdown: string; passed: number[] | null }>(
      `SELECT p.id AS page_id, p.markdown,
         array_agg(cr.checkpoint_index) FILTER (WHERE cr.passed AND cr.updated_at >= p.updated_at) AS passed
       FROM checkpoint_results cr JOIN pages p ON p.id = cr.page_id
       WHERE p.space_id = $1 AND cr.user_id = $2 AND p.deleted_at IS NULL AND NOT p.is_template
       GROUP BY p.id`, params
    );
    for (const run of runs) {
      const current = parseCheckpoints(run.markdown ?? '');
      if (!current.length) continue;
      const passed = new Set(run.passed);
      page(run.page_id).checkpoints = {
        total: current.length, passed: current.filter(c => passed.has(c.index)).length,
      };
    }
  }

  return Object.fromEntries(Array.from(byPage, ([id, signals]) => [id, assess(signals)]));
}
