import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import type { IContentMetadata } from '@lumieducation/h5p-server';
import { config } from '../src/config.js';
import { provisionBundledLibraries } from '../src/h5p/bundle.js';
import { coachGame, type GamePlan } from '../src/h5p/gameCoach.js';
import { forkContent, runtime } from '../src/h5p/runtime.js';
import { buildTrainingActivity, trainingMaterial, type TrainingLesson } from '../src/h5p/trainingGames.js';

const steps = ['Count the returns.', 'Scan each barcode.', 'Sort by shelf.', 'Park the cart.'];
const procedure = [{ title: 'Returns & carts', markdown: steps.map((step, i) => (i + 1) + '. ' + step).join('\n') }];
const recalls = [
  { question: 'Where do slips go?', answer: 'Green tray' },
  { question: 'Where do receipts go?', answer: 'Blue folder' },
];
const rows = recalls.map(recall => ({ title: 'Filing', markdown: '', recall }));
const spaceId = randomUUID(), user = { id: randomUUID(), name: 'Test author', email: 'test@example.invalid' };
const old = config.dataDir;
const dir = await mkdtemp(join(tmpdir(), 'set-handover-'));
before(async () => {
  config.dataDir = dir;
  await provisionBundledLibraries(join(dir, 'h5p', 'libraries'));
});
after(async () => { config.dataDir = old; await rm(dir, { recursive: true, force: true }); });

// Save and reopen through the native editor. A valid draft must keep its
// answer keys, branches and corrective feedback through H5P validation.
async function roundTrip(lessons: TrainingLesson[], type: 'roleplay' | 'mistake', plan?: GamePlan) {
  const id = await forkContent(spaceId);
  const rt = await runtime({ spaceId, user, role: 'editor', mode: 'edit', readable: [id], writable: [id], allocate: id });
  const game = await buildTrainingActivity(lessons, type, undefined, 'Shift', rt.libraryStorage, plan);
  assert.equal(game.type, type);
  const { library, params } = game.content;
  assert.equal(library, type === 'roleplay' ? 'H5P.BranchingScenario 1.8' : 'H5P.QuestionSet 1.20');
  await rt.editor.saveOrUpdateContent(undefined!, params.params, params.metadata as unknown as IContentMetadata, library, rt.user);
  return (await rt.editor.getContent(id, rt.user)).params.params as any;
}

test('a wrong reply opens a source check and rejoins the next turn even on a second miss', async () => {
  const { branchingScenario } = await roundTrip(procedure, 'roleplay');
  const nodes = branchingScenario.content.map((node: any) => node.type.params.branchingQuestion);
  assert.equal(nodes.length, 2 * steps.length);
  for (const [i, answer] of steps.entries()) {
    const turn = nodes[2 * i], check = nodes[2 * i + 1];
    assert.match(turn.question, /Teammate/);
    if (i) assert.ok(turn.question.includes(steps[i - 1]));
    assert.ok(check.question.includes(answer) && check.question.includes('Returns &amp; carts'));
    const next = i + 1 === steps.length ? -1 : 2 * i + 2;
    assert.equal(turn.alternatives.filter((a: any) => a.text === answer).length, 1);
    for (const a of turn.alternatives) {
      assert.ok(steps.includes(a.text));
      assert.equal(a.nextContentId, a.text === answer ? next : 2 * i + 1);
    }
    for (const a of check.alternatives) {
      assert.equal(a.nextContentId, next);
      if (a.text !== answer) assert.ok(a.feedback.subtitle.includes(answer));
    }
  }
});

test('each practice record contains exactly one misplaced source action and shows the correct original', async () => {
  const { questions, randomQuestions } = await roundTrip(procedure, 'mistake');
  assert.equal(randomQuestions, true);
  assert.equal(questions.length, steps.length);
  for (const [i, { params }] of questions.entries()) {
    assert.match(params.question, /practice handover contains one mistake/);
    assert.equal(params.answers.filter((a: any) => a.correct).length, 1);
    for (const answer of params.answers) {
      const row = /Step (\d+) — ([^<]+)/.exec(answer.text)!;
      const index = Number(row[1]) - 1;
      assert.ok(steps.includes(row[2]));
      assert.equal(row[2] !== steps[index], index === i);
      assert.equal(!!answer.correct, index === i);
    }
    assert.ok(params.overallFeedback[0].feedback.includes('Step ' + (i + 1) + ' — ' + steps[i]));
  }
});

test('optional coaching supplies a debrief without changing either recall question or answer', async () => {
  for (const type of ['roleplay', 'mistake'] as const) {
    assert.equal(trainingMaterial(rows, type, true).reflection, true);
    const plan = await coachGame(rows, type, async (system, source) => {
      assert.match(system, /teammate|corrected/);
      const data = JSON.parse(source);
      assert.deepEqual(data.items.map((item: any) => item.cue), recalls.map(r => r.question));
      return JSON.stringify({ items: recalls.map((r, i) => ({
        proof: r.answer, scenario: i ? 'How would you recognize a receipt?' : 'How would you identify a return slip?',
        feedback: 'Check which record you are filing.',
      })) });
    });
    assert.ok(plan);
    const params = await roundTrip(rows, type, plan);
    for (const [i, { question, answer }] of recalls.entries()) {
      if (type === 'roleplay') {
        const turn = params.branchingScenario.content[2 * i].type.params.branchingQuestion;
        assert.ok(turn.question.includes(question));
        const correct = turn.alternatives.find((a: any) => a.text === answer);
        assert.ok(correct.feedback.subtitle.includes(plan.items[i].scenario));
      } else {
        const q = params.questions[i].params;
        const wrong = q.answers.find((a: any) => a.correct);
        assert.ok(wrong.text.includes(question + ' — ' + recalls[1 - i].answer));
        assert.ok(q.overallFeedback[0].feedback.includes(answer));
        assert.ok(q.overallFeedback[0].feedback.includes(plan.items[i].scenario));
      }
    }
  }
});

test('no model can supply missing keys from unrelated prose or duplicate answers', async () => {
  const prose = [{ title: 'Handover', markdown: 'Return slips go in the green tray. Receipts go in the blue folder.' }];
  for (const type of ['roleplay', 'mistake'] as const) {
    for (const lessons of [prose, [rows[0], rows[0]]]) {
      assert.throws(() => trainingMaterial(lessons, type), /distinct answers/);
      assert.equal(await coachGame(lessons, type, async () => assert.fail('Unexpected inference')), undefined);
    }
  }
});
