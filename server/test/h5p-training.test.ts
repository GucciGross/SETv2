import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fsImplementations } from '@lumieducation/h5p-server';
import { provisionBundledLibraries } from '../src/h5p/bundle.js';
import { buildTrainingActivity, trainingMaterial, type TrainingLesson } from '../src/h5p/trainingGames.js';

const steps = ['Count the cases.', 'Check each label.', 'Return the cases to the shelf.', 'Update the log.'];
const procedure = { title: 'Closing', markdown: steps.map((step, i) => (i + 1) + '. ' + step).join('\n') };
const lessons = ['Shelf', 'Desk', 'Office'].map((answer, i) => ({
  title: 'Station ' + (i + 1), markdown: 'Check the supplies against the packing list.',
  recall: { question: 'Where is station ' + (i + 1) + '?', answer },
}));

test('rich lessons supply labelled table rows and image descriptions without loading media', () => {
  const material = trainingMaterial([
    {title:'Tray',markdown:'| Size | Location |\n| --- | --- |\n| Small | Green tray |'},
    {title:'Label',markdown:'![Blue container label](https://example.invalid/asset.png)'},
  ],'cards');
  assert.deepEqual(material.cards.map(c=>c.answer),['Size — Small. Location — Green tray','Blue container label']);
  assert.doesNotMatch(JSON.stringify(material),/https|asset.png/);
});

test('auto chooses a grounded format and never infers order between pages', () => {
  assert.equal(trainingMaterial([procedure, ...lessons], 'auto').type, 'sequence');
  assert.equal(trainingMaterial(lessons, 'auto').type, 'quiz');
  assert.equal(trainingMaterial(lessons.slice(0, 1), 'auto').type, 'cards');
  const prose = { title: 'Packing', markdown: 'Read the manifest before signing for the parcel.' };
  const material = trainingMaterial([prose], 'auto');
  assert.equal(material.type, 'blanks');
  assert.equal(material.blanks[0].replaceAll('*', ''), prose.markdown);
  assert.equal(trainingMaterial([{ ...prose, markdown: Array(20).fill(prose.markdown).join(' ') }], 'auto').type, 'blanks');
  assert.throws(() => trainingMaterial(steps.map(markdown => ({ title: 'Desk', markdown })), 'sequence'), /numbered/);
});

test('reject missing or ambiguous answers and do not merge gaps, code, or nested procedures', () => {
  for (const markdown of [
    '1. First\n2. Next\n3. Last\n5. Out of order',
    '1. First\n2. Next\n3. Next',
    '1. First\n2. Next\n3. Last\n   - Except on Friday',
    '1. Too short\n2. End',
    '~~~txt\n' + procedure.markdown + '\n~~~',
    Array.from({ length: 9 }, (_, i) => (i + 1) + '. Step ' + i).join('\n'),
  ]) {
    assert.throws(() => trainingMaterial([{ ...procedure, markdown }], 'sequence'), /numbered/);
  }
  const sameAnswer = { ...lessons[1], recall: { ...lessons[1].recall, answer: 'SHELF.' } };
  for (const type of ['quiz', 'branching'] as const) {
    assert.throws(() => trainingMaterial([lessons[0], sameAnswer], type), /distinct answers/);
  }
  assert.throws(() => trainingMaterial([{ title: 'Empty', markdown: null }], 'auto'), /short lesson/);
});

test('every format builds editable native content against the pinned offline libraries', async t => {
  const root = await mkdtemp(join(tmpdir(), 'set-game-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await provisionBundledLibraries(root);
  const storage = new fsImplementations.FileLibraryStorage(root);
  async function build(rows: TrainingLesson[], format: Parameters<typeof buildTrainingActivity>[1], library: string) {
    const { content } = await buildTrainingActivity(rows, format, 'Practice', 'Path', storage);
    assert.equal(content.library.split(' ')[0], library);
    assert.equal(content.params.metadata.title, 'Practice');
    return content.params.params as any;
  }
  const sequence = await build([procedure], 'auto', 'H5P.SortParagraphs');
  assert.deepEqual(sequence.paragraphs, steps);
  assert.ok(sequence.behaviour.addButtonsForMovement && sequence.behaviour.enableRetry && sequence.l10n.checkAnswer);
  const branch = await build([procedure], 'branching', 'H5P.BranchingScenario');
  const nodes = branch.branchingScenario.content;
  assert.equal(nodes.length, steps.length);
  for (const [index, node] of nodes.entries()) {
    const options = node.type.params.branchingQuestion.alternatives;
    assert.equal(options.length, 3);
    assert.equal(new Set(options.map((o: any) => o.text)).size, 3);
    for (const option of options) {
      const correct = option.text === steps[index];
      assert.equal(option.nextContentId, correct && index + 1 < nodes.length ? index + 1 : -1);
      if (correct) assert.deepEqual(option.feedback, {});
      else assert.ok(option.feedback.subtitle.includes(steps[index]));
    }
  }
  const quiz = await build(lessons, 'quiz', 'H5P.QuestionSet');
  for (const [i, question] of quiz.questions.entries()) {
    const correct = question.params.answers.filter((a: any) => a.correct);
    assert.equal(correct.length, 1);
    assert.ok(correct[0].text.includes(lessons[i].recall.answer));
  }
  const cards = await build([{ ...lessons[0], recall: { question: 'What is a tag?', answer: '<img src=x> & [label](https://example.invalid)' } }], 'cards', 'H5P.Dialogcards');
  assert.equal(cards.dialogs[0].answer, '<p>&lt;img src=x&gt; &amp; label</p>');
  const blanks = await build([{ title: 'Returns', markdown: 'Check the *manifest* against the receipt.' }], 'blanks', 'H5P.Blanks');
  assert.equal(blanks.questions[0].match(/\*/g).length, 2);
  assert.equal(blanks.behaviour.caseSensitive, false);
});
