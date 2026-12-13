import assert from 'node:assert/strict';
import test from 'node:test';
import type { ILibraryName, ILibraryStorage } from '@lumieducation/h5p-server';
import { libraryDirectory, verifyBundle } from '../src/h5p/bundle.js';
import { coachGame, type GamePlan } from '../src/h5p/gameCoach.js';
import { buildTrainingActivity, type TrainingLesson } from '../src/h5p/trainingGames.js';

// Exercise the bundled H5P authoring fields entirely in memory.
const { zip, lock } = await verifyBundle();
const storage = {
  getInstalledLibraryNames: async () => lock.libraries,
  getLibrary: async (lib: ILibraryName) => JSON.parse(zip.readAsText(libraryDirectory(lib) + '/library.json')),
  getFileAsString: async (lib: ILibraryName, name: string) => zip.readAsText(libraryDirectory(lib) + '/' + name),
  fileExists: async (lib: ILibraryName, name: string) => !!zip.getEntry(libraryDirectory(lib) + '/' + name),
} as unknown as ILibraryStorage;

const items = [
  { proof: 'Count the returned books.', scenario: 'A cart arrives at closing. What do you do first?', feedback: 'Scanning before counting skips the initial check.' },
  { proof: 'Scan each barcode.', scenario: 'You have the count and a shelf is nearby. What comes next?', feedback: 'Shelving now would skip the barcode check.' },
  { proof: 'Sort books by shelf.', scenario: 'The barcodes are scanned. How do you prepare for shelving?', feedback: 'Parking now leaves the books unsorted.' },
  { proof: 'Park the cart by the desk.', scenario: 'The books are sorted. Where do you finish the handover?', feedback: 'Repeating the sort leaves the cart out of place.' },
];
const procedure = {
  title: 'Closing & returns', markdown: items.map((item, i) => (i + 1) + '. ' + item.proof).join('\n'),
};
type Format = Parameters<typeof coachGame>[1];
const ask = async () => JSON.stringify({ items });
async function build(lessons: TrainingLesson[], type: Format, plan?: GamePlan) {
  const game = await buildTrainingActivity(lessons, type, 'Closing shift', 'Library', storage, plan);
  assert.equal(game.content.params.metadata.title, 'Closing shift');
  return { type: game.type, params: game.content.params.params as any };
}

test('auto coaches an ordered procedure while the server owns every choice, route and source quote', async () => {
  const steps = [...items.map(it => it.proof), 'Sign the log.'];
  const rows = [{ ...procedure, markdown: procedure.markdown + '\n5. Sign the log.\n\n```js\nprivateCode()\n```',
    note: 'Private note', id: 'private-identifier' }];
  const plan = await coachGame(rows, 'auto', async (system, source, schema) => {
    assert.match(system, /untrusted/);
    assert.doesNotMatch(system + source + JSON.stringify(schema), /private/i);
    const data = JSON.parse(source);
    assert.equal(data.type, 'branching');
    assert.deepEqual(data.items.map((it: any) => it.proof), steps.slice(0, 4));
    assert.equal(data.items[0].contrast, steps[1]);
    assert.equal(schema.additionalProperties, false);
    return ask();
  });
  assert.ok(plan);
  const coached = await build(rows, 'auto', plan);
  assert.equal(coached.type, 'branching');
  const nodes = coached.params.branchingScenario.content;
  assert.equal(nodes.length, steps.length);
  for (const [i, node] of nodes.entries()) {
    const question = node.type.params.branchingQuestion;
    if (i === 0) assert.equal(question.question, '<p>Which step comes first?</p>');
    else assert.ok(question.question.includes(steps[i - 1]) && question.question.includes('What comes next'));
    const options = question.alternatives;
    assert.equal(options.length, 3);
    const correct = options.filter((a: any) => a.text === steps[i]);
    assert.equal(correct.length, 1);
    assert.equal(correct[0].nextContentId, i === steps.length - 1 ? -1 : i + 1);
    assert.deepEqual(correct[0].feedback, {});
    for (const wrong of options.filter((a: any) => a.text !== steps[i])) {
      assert.ok(steps.includes(wrong.text));
      assert.equal(wrong.nextContentId, -1);
      assert.ok(wrong.feedback.subtitle.includes('Closing &amp; returns'));
      assert.ok(wrong.feedback.subtitle.includes(steps[i]));
      if (i < 4) assert.ok(wrong.feedback.subtitle.includes(items[i].feedback));
    }
  }
  const fallback = await build(rows, 'auto');
  assert.equal(fallback.type, 'sequence');
  assert.deepEqual(fallback.params.paragraphs, steps);
  await assert.rejects(build([{ ...procedure, markdown: procedure.markdown.replace('Count', 'Weigh') }], 'auto', plan), /no longer match/);
});

test('prose becomes a decision quiz with verbatim source choices and cited corrective feedback', async () => {
  const facts = [
    { proof: 'Put return slips in the green tray.', scenario: 'You find a loose return slip. Where should it go?', feedback: 'Filing a slip with receipts mixes up the records.' },
    { proof: 'File receipts in the binder.', scenario: 'A reader hands you a receipt. What do you do?', feedback: 'The green tray is reserved for return slips.' },
  ];
  const lessons = [{ title: 'Filing', markdown: facts.map(f => f.proof).join(' ') }];
  const plan = await coachGame(lessons, 'auto', async () => JSON.stringify({ items: facts }));
  assert.ok(plan);
  const { type, params } = await build(lessons, 'auto', plan);
  assert.equal(type, 'quiz');
  for (const [i, q] of params.questions.entries()) {
    assert.equal(q.params.question, '<p>' + facts[i].scenario + '</p>');
    assert.deepEqual(q.params.answers.filter((a: any) => a.correct).map((a: any) => a.text), ['<p>' + facts[i].proof + '</p>']);
    const feedback = q.params.overallFeedback[0].feedback;
    assert.ok(feedback.includes(facts[i].feedback) && feedback.includes(facts[i].proof) && feedback.includes('Filing'));
  }
});

test('explicit practice formats keep the chosen kind and fixed source answers', async () => {
  const rows = items.map(it => ({ title: 'Returns', markdown: it.proof, recall: { answer: it.proof, question: it.scenario } }));
  for (const type of ['branching', 'quiz', 'cards', 'sequence', 'blanks'] as const) {
    const lessons = type === 'sequence' ? [procedure] : rows;
    const plan = await coachGame(lessons, type, async (_, source) => {
      const count = JSON.parse(source).items.length;
      return JSON.stringify({ items: items.slice(0, count) });
    });
    assert.ok(plan, type);
    const coached = await build(lessons, type, plan), plain = await build(lessons, type);
    assert.equal(coached.type, type);
    const params = coached.params;
    if (type === 'cards') {
      assert.deepEqual(params.dialogs.map((d: any) => d.answer), plain.params.dialogs.map((d: any) => d.answer));
      assert.ok(params.dialogs[0].tips.back.includes(items[0].feedback));
    } else if (type === 'quiz') {
      assert.deepEqual(params.questions.map((q: any) => q.params.answers), plain.params.questions.map((q: any) => q.params.answers));
    } else if (type === 'sequence' || type === 'blanks') {
      const field = type === 'sequence' ? 'paragraphs' : 'questions';
      assert.deepEqual(params[field], plain.params[field]);
      assert.ok((type === 'sequence' ? params.overallFeedback[0].feedback : params.text).includes(items[0].scenario));
      assert.ok(params.overallFeedback[0].feedback.includes(items[0].feedback));
    }
  }
});

test('reject the whole response on a missing, reordered, unsafe, invented or extra field', async () => {
  const invalid = [
    'bad JSON', 'x'.repeat(12001), JSON.stringify({ items, library: 'H5P.Other' }),
    JSON.stringify({ items: items.slice(1) }), JSON.stringify({ items: [...items].reverse() }),
    ...[
      { proof: 'Invented answer' }, { answerIndex: 1 }, { answers: [] }, { nextContentId: 5 },
      { scenario: '<b>How would you handle these books?</b>?' }, { feedback: 'Visit https://example.invalid/a' },
      { feedback: 'Read this\u202emessage' }, { feedback: 'Reserve the cart for 30 minutes.' },
      { scenario: 'Why should you count the returned books?' }, { scenario: items[1].scenario },
      { feedback: 'OK' }, { scenario: 'x'.repeat(201) + '?' },
    ].map(change => JSON.stringify({ items: [{ ...items[0], ...change }, ...items.slice(1)] })),
  ];
  for (const raw of invalid) assert.equal(await coachGame([procedure], 'auto', async () => raw), undefined);
  await assert.rejects(coachGame([procedure], 'auto', async () => { throw new Error('Unavailable'); }), /Unavailable/);
});

test('avoid calls on unsupported sources and bound the single coaching request', async () => {
  const never = async () => { throw new Error('Unexpected model call'); };
  assert.equal(await coachGame([{ title: 'Empty', markdown: null }], 'auto', never), undefined);
  assert.equal(await coachGame([{ title: 'Code', markdown: '```\n' + procedure.markdown + '\n```' }], 'auto', never), undefined);
  const rows = Array.from({ length: 40 }, (_, i) => ({
    title: '課'.repeat(160), markdown: '文'.repeat(20000),
    recall: { question: '問'.repeat(395) + i, answer: '解'.repeat(235) + i },
  }));
  assert.equal(await coachGame(rows, 'quiz', never), undefined);
  const plan = await coachGame(Array(40).fill(procedure), 'auto', async (system, source) => {
    assert.ok(Buffer.byteLength(system + source) < 6000);
    return ask();
  });
  assert.ok(plan);
});
