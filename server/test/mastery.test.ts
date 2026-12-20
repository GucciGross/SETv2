import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { pool } from '../src/db.js';
import { computeBrief, renderBriefMarkdown } from '../src/study/brief.js';
import { computeMastery } from '../src/study/mastery.js';

const space = crypto.randomUUID(), user = crypto.randomUUID();
const lesson = { done: true, recall: true, rating: null, minutes: null, due: null };
const good = { ...lesson, rating: 'good', minutes: 2880, due: false };
const quiz = { status: 'graded', ratio: '0.8000000000000000', late: false };
const cards = { cards: 3, total: 3, overdue: 0, retained: 3, ease: 7.5, again: 0 };
const marker = '```js\n// checkpoint: Add | expect: 2\n1 + 1\n```\n';

function fixture(t: TestContext, data: { lessons?: object[]; quizzes?: object[]; cards?: object[]; runs?: object[]; releases?: object[] }) {
  t.mock.method(pool, 'query', (async (sql: string, params: unknown[]) => {
    assert.deepEqual(params, [space, user]);
    assert.match(sql, /p.deleted_at IS NULL AND NOT p.is_template/);
    if (sql.includes('JOIN procedure_releases r ON r.space_id=h.space_id AND r.path_id=h.path_id')) {
      assert.match(sql, /jsonb_array_elements\(v.snapshot->'lessons'\)/);
      assert.match(sql, /e.user_id=\$2/);
      assert.match(sql, /d.release_id=e.release_id AND d.user_id=e.user_id/);
      assert.doesNotMatch(sql.replace(/cardinality\([di]\.answers\)/g, ''), /answers|\.forms|study_notes|items_snapshot/);
      return { rows: data.releases ?? [] };
    }
    assert.doesNotMatch(sql, /study_notes|practice_last_version|answers|actual|items_snapshot/);
    if (sql.includes('FROM learning_paths')) {
      assert.match(sql, /"paths":true/);
      assert.match(sql, /p.space_id = lp.space_id/);
      assert.match(sql, /pp.user_id = \$2 AND pp.item_index = step.pos - 1/);
      assert.match(sql, /lp.assignees \? m.user_id::text OR pp.done/);
      assert.match(sql, /pp.practice_due_at <= now\(\)/);
      return { rows: data.lessons ?? [] };
    }
    if (sql.includes('FROM checkpoint_results')) {
      assert.match(sql, /cr.passed AND cr.updated_at >= p.updated_at/);
      assert.match(sql, /p.space_id = \$1 AND cr.user_id = \$2/);
      return { rows: data.runs ?? [] };
    }
    assert.match(sql, /p.id = d.page_id AND p.space_id = d.space_id/);
    if (sql.includes('FROM quiz_attempts')) {
      assert.match(sql, /a.space_id = \$1 AND a.user_id = \$2/);
      assert.doesNotMatch(sql, /auto_score/);
      return { rows: data.quizzes ?? [] };
    }
    assert.match(sql, /FROM reviews/);
    assert.match(sql, /d.space_id = \$1 AND r.user_id = \$2 AND d.kind = 'flashcards'/);
    assert.match(sql, /r.item_index >= 0 AND r.item_index < deck.cards/);
    assert.match(sql, /r.reps >= 2 AND r.last_grade IN \(2, 3\) AND r.due_at > now\(\)/);
    return { rows: data.cards ?? [] };
  }) as any);
  return computeMastery(space, user);
}

test('completion and one self-rating are progress. Only a longer successful interval proves a return', async t => {
  const map = await fixture(t, { lessons: [
    { ...lesson, page_id: 'assigned', done: false },
    { ...lesson, page_id: 'read', recall: false },
    { ...lesson, page_id: 'unrated' },
    { ...good, page_id: 'first', minutes: 1440 },
    { ...good, page_id: 'easy', rating: 'easy', minutes: 4320 },
    { ...good, page_id: 'missing', due: null },
    { ...good, page_id: 'returned' },
    { ...good, page_id: 'extended', rating: 'easy', minutes: 8640 },
    { ...good, page_id: 'mixed' }, { ...lesson, page_id: 'mixed' },
  ] });
  for (const id of ['assigned', 'read', 'unrated', 'first', 'easy', 'missing', 'mixed']) {
    assert.equal(map[id].state, 'learning', id);
  }
  assert.equal(map.read.signals.paths.done, 1);
  assert.equal(map.read.signals.practice.total, 0);
  assert.deepEqual(map.mixed.signals.practice, { total: 2, rated: 1, retained: 1, due: 0, again: 0 });
  for (const id of ['returned', 'extended']) {
    assert.equal(map[id].state, 'mastered');
    assert.equal(map[id].source, 'practice');
  }
  assert.doesNotMatch(JSON.stringify(map), /minutes|rating|page_id|question|answer|version/);
});

test('Again and due scheduled practice outweigh a high score, until a successful review or undo', async t => {
  const again = { ...good, rating: 'again', minutes: 10 };
  const map = await fixture(t, {
    lessons: [
      { ...again, page_id: 'forgot' }, { ...good, page_id: 'forgot' },
      { ...good, page_id: 'due', due: true }, { ...again, page_id: 'undo', done: false },
    ],
    quizzes: ['forgot', 'due', 'undo'].map(page_id => ({ ...quiz, page_id })),
  });
  assert.equal(map.forgot.state, 'decaying');
  assert.equal(map.forgot.signals.practice.again, 1);
  assert.equal(map.forgot.signals.practice.due, 0);
  assert.equal(map.due.state, 'decaying');
  assert.equal(map.due.signals.practice.due, 1);
  assert.equal(map.undo.state, 'mastered');
  assert.equal(map.undo.signals.practice.total, 0);
});

test('graded numeric quiz scores use unrounded thresholds. Pending and late attempts cannot prove or disprove mastery', async t => {
  const map = await fixture(t, { quizzes: [
    { ...quiz, page_id: 'pass' }, { ...quiz, page_id: 'pass', ratio: 0.2 },
    { ...quiz, page_id: 'near', ratio: '0.7999' }, { ...quiz, page_id: 'low', ratio: '0.4999' },
    { ...quiz, page_id: 'zero', ratio: '0' }, { ...quiz, page_id: 'half', ratio: '0.5' },
    { ...quiz, page_id: 'pending', status: 'submitted', ratio: null },
    { ...quiz, page_id: 'late', late: true }, { ...quiz, page_id: 'invalid', ratio: 'NaN' },
  ] });
  assert.equal(map.pass.state, 'mastered');
  assert.equal(map.pass.signals.quizzes.bestRatio, 0.8);
  assert.equal(map.pass.signals.quizzes.attempts, 2);
  for (const id of ['near', 'half', 'pending', 'late', 'invalid']) assert.equal(map[id].state, 'learning', id);
  for (const id of ['low', 'zero']) assert.equal(map[id].state, 'decaying', id);
  assert.equal(map.pending.signals.quizzes.pending, 1);
  assert.equal(map.late.signals.quizzes.late, 1);
});

test('flashcards require current repetitions for every card in every started deck', async t => {
  const map = await fixture(t, { cards: [
    { ...cards, page_id: 'all' }, { ...cards, page_id: 'all', cards: 1, total: 1, retained: 1, ease: 2.3 },
    { ...cards, page_id: 'partial', cards: 4 },
    { ...cards, page_id: 'new', retained: 0 },
    { ...cards, page_id: 'forgot', again: 1, retained: 2 },
    { ...cards, page_id: 'due', overdue: 1, retained: 2 },
  ] });
  assert.equal(map.all.state, 'mastered');
  assert.equal(map.all.signals.reviews.avgEase, 2.45);
  assert.equal(map.all.signals.reviews.total, 4);
  assert.equal(map.partial.state, 'learning');
  assert.equal(map.new.state, 'learning');
  assert.equal(map.forgot.state, 'decaying');
  assert.equal(map.due.state, 'decaying');
});

test('all current checkpoint markers count, including unattempted ones. Removed markers give no credit', async t => {
  const map = await fixture(t, { runs: [
    { page_id: 'both', markdown: marker.repeat(2), passed: [0, 1] },
    { page_id: 'some', markdown: marker.repeat(2), passed: [0, 3] },
    { page_id: 'none', markdown: marker, passed: null },
    { page_id: 'removed', markdown: 'No more exercises.', passed: [0] },
  ] });
  assert.equal(map.both.state, 'mastered');
  assert.equal(map.some.state, 'learning');
  assert.deepEqual(map.some.signals.checkpoints, { passed: 1, total: 2 });
  assert.equal(map.none.state, 'learning');
  assert.equal(map.removed, undefined);
});

test('only the current release can prove retention, even when a rollback reuses an edition', async t => {
  const current = { page_id: 'lesson', active: true, assigned: true, assessed: true, releaseId: 'now',
    editionId: 'same', number: 2, acknowledged: true, immediate: { correct: 5, total: 5 }, delayed: null };
  const pass = { correct: 4, total: 5 };
  const map = await fixture(t, {
    releases: [
      { ...current, active: false, releaseId: 'then', delayed: pass },
      current, { ...current, page_id: 'passed', delayed: pass },
      { ...current, page_id: 'missed', delayed: { correct: 3, total: 4 } },
      { ...current, page_id: 'read', assessed: false, immediate: null },
      { ...current, page_id: 'outside', assigned: false, acknowledged: false, immediate: null },
    ],
    quizzes: ['lesson', 'outside'].map(page_id => ({ ...quiz, page_id, historical: true })),
    cards: [{ ...cards, page_id: 'lesson', historical: true, retained: 0, previouslyRetained: 3 }],
    lessons: [{ ...good, page_id: 'lesson', historical: true }],
  });
  assert.equal(map.lesson.state, 'learning');
  assert.equal(map.lesson.source, 'procedure');
  assert.equal(map.lesson.signals.procedure?.releaseId, 'now');
  assert.equal(map.lesson.signals.quizzes.graded, 0);
  assert.deepEqual(map.lesson.history, { lessons: 1, cards: 3, checkpoints: 0, quizzes: 1, bestRatio: 0.8,
    releases: 1, acknowledged: 1, mastered: 1 });
  assert.equal(map.passed.state, 'mastered');
  assert.equal(map.missed.state, 'decaying');
  assert.equal(map.read.state, 'learning');
  assert.equal(map.outside.state, 'untested');
});

test('a shared brief reads overdue schedules without personal assessments, practice ratings or scores', async t => {
  const id = crypto.randomUUID();
  t.mock.method(pool, 'query', (async (sql: string) => {
    assert.doesNotMatch(sql, /procedure_responses|procedure_enrollments|practice_last_rating|practice_minutes|quiz_attempts|checkpoint_results|last_grade|r\.ease/);
    if (sql.includes('FROM reviews')) assert.match(sql, /procedure_retired/);
    if (sql.includes('AS overdue')) return { rows: [{ ...cards, page_id: id, overdue: 1, retained: 0, ease: 0 }] };
    if (sql.includes('FROM guidance_pages WHERE id = ANY')) return { rows: [{ id, title: 'Flashcards' }] };
    return { rows: [] };
  }) as any);
  const brief = await computeBrief(space, user);
  assert.deepEqual(brief.decaying, [{ pageId: id, title: 'Flashcards', total: 3, overdue: 1 }]);
  assert.match(renderBriefMarkdown(brief), /1 of 3 cards overdue/);
});
