import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { pool } from '../src/db.js';
import { mdToDoc } from '../src/lib/markdown.js';
import { parsePageTasks } from '../src/team/tasks.js';
import { memoLimit, memoTasks, taskInput } from '../src/operations/memoText.js';
import { tagList } from '../src/spaces/tags.js';
import { memoReads, memoWrites, voiceTools } from '../src/operations/voice.js';
import { checkMemoReview, memoAction, previewMemo, selectActions } from '../src/operations/memoActions.js';

test('a spoken correction pauses actions even on a later line and from a different speaker', async () => {
  const result = await previewMemo('Speaker 1: Create a page called Closing rota.\nSpeaker 2: Actually, hold off on that page.', randomUUID());
  assert.equal(result.correctionLine, 2);
  assert.equal(result.tasks[0].action?.reviewOnly, true);
  assert.equal(result.tasks[0].action?.kind, 'page');
  const clear = await previewMemo('Create a notebook for Closing.', randomUUID());
  assert.equal(clear.correctionLine, undefined);
  assert.equal(clear.tasks[0].action?.reviewOnly, undefined);
});

test('only an explicit personal selection can act on a correction or inferred SOP wording', () => {
  const label = 'Create a page called Visitors.';
  const action = selectActions([label], [{ taskIndex: 0, kind: 'page' }]);
  const correction = label + '\nScratch that.';
  assert.throws(() => checkMemoReview(correction, action, false), /line 2/);
  checkMemoReview(label, action, false);
  checkMemoReview(correction, [], false);
  checkMemoReview(correction, action, true);
  const text = 'Update the Gate SOP. Check the radio.';
  const suggestion = selectActions([text], [{ taskIndex: 0, kind: 'update_sop' }]);
  assert.throws(() => checkMemoReview(text, suggestion, false), /SOP wording/);
  checkMemoReview(text, suggestion, true);
});

test('PLAUD action items, speaker turns and subtitle cues retain the original line', () => {
  assert.deepEqual(memoTasks('[00:12 - 00:17] Speaker 1: Check the radio.\n[1:02:04 - 1:02:09] Dana: Pack the key.').tasks, [
    { text: 'Check the radio.', line: 1 }, { text: 'Pack the key.', line: 2 },
  ]);
  const lines = [
    '[00:01] Jordan: Please check the map. I’ll write the dock procedure.',
    'Speaker 1: Action item: Update the opening SOP.',
    '## Action items',
    '- [ ] Book the stand.',
    '- [x] Test the rope',
    '- Alex to reset the sign.',
    'Repeat.', '1', '00:13:35,400 --> 00:13:36,300',
    'Do not send this. Can you draft a training course?',
    'Create a page called Dispatch.', 'Speaker 2: We need to send out notes.',
    'We should not do this.', 'Don’t assign a team yet.', 'Check the map',
  ];
  assert.deepEqual(memoTasks(lines.join('\n')), {
    tasks: [
      { text: 'check the map.', line: 1 }, { text: 'write the dock procedure.', line: 1 },
      { text: 'Update the opening SOP.', line: 2 }, { text: 'Book the stand.', line: 4 },
      { text: 'Alex to reset the sign.', line: 6 }, { text: 'draft a training course', line: 10 },
      { text: 'Create a page called Dispatch.', line: 11 }, { text: 'send out notes.', line: 12 },
    ], skipped: 0,
  });
});

test('keeps spoken names in the checklist and offers adjacent SOP wording for review only', () => {
  const lines = [
    '00:00:02 Speaker 1: Jules, can you replace the gate radio battery before noon?',
    '00:00:12 Speaker 2: Sure. I’ll also check the spare in the blue drawer.',
    '00:00:17 Speaker 1: We should update the Gate SOP. Check the radio at the gate, then log the signal strength in the handover book.',
    'Ari, please do not call the desk.', 'No, please send the email.', 'Jules, can you not share that?',
    'Speaker 3: Update the Return SOP.', 'Speaker 4: Verify the key.',
    'Speaker 1: Update the East SOP. Send the alert.',
    'José María, could you please inspect the hatch?',
  ];
  const { tasks } = memoTasks(lines.join('\n'));
  assert.deepEqual(tasks, [
    { line: 1, text: 'Jules, replace the gate radio battery before noon' },
    { line: 2, text: 'check the spare in the blue drawer.' },
    { line: 3, text: 'update the Gate SOP. Check the radio at the gate, then log the signal strength in the handover book.' },
    { line: 7, text: 'Update the Return SOP.' }, { line: 8, text: 'Verify the key.' },
    { line: 9, text: 'Update the East SOP.' }, { line: 9, text: 'Send the alert.' },
    { line: 10, text: 'José María, inspect the hatch' },
  ]);
  assert.deepEqual(memoAction(tasks[2].text), { title: 'Gate SOP', kind: 'update_sop', reviewOnly: true,
    wording: 'Check the radio at the gate, then log the signal strength in the handover book.' });
  for (const task of tasks.filter(t => t.line !== 3)) assert.equal(memoAction(task.text), undefined);
  assert.equal(memoAction('Update the East SOP. Check if the desk is open.'), undefined);
});

test('ignore quotes, examples, fenced lists, completed items, refusals and unrelated conversation', () => {
  const lines = ['“Please book.”', '> Call the desk.', '```', 'Add a test.', '```',
    'Speaker 3: We talked about mailing the letter.', 'Please don’t file it.', 'Example: Order maps.',
    'Note: Update the memo.', 'Task: Never authorize that.', 'I will not contact anyone.',
    'Tasks:', '- [X] Write a note', 'Already sent', 'A random sentence.'];
  assert.deepEqual(memoTasks(lines.join('\n')), { tasks: [], skipped: 0 });
  const many = Array.from({ length: 45 }, (_, n) => 'Check the box ' + n).concat('Test ' + 'a'.repeat(330));
  const { tasks, skipped } = memoTasks(many.join('\n'));
  assert.equal(tasks.length, memoLimit);
  assert.equal(skipped, 6);
});

test('task text cannot inject rich content, references, or additional checkboxes', () => {
  for (const text of ['Call a_b@example.test', 'Send ![preview](https://example.test)',
    'Read [file](javascript:alert(9))', 'Add [[Other page]]', 'Check **bold** and <tag>', '# Note', '- List', '1. Check']) {
    const item = taskInput.parse(text);
    const body = '- [ ] ' + item;
    assert.deepEqual(parsePageTasks(body).map(t => t.text), [item]);
    const doc = mdToDoc(body);
    assert.equal(doc.content?.[0].type, 'taskList');
    assert.equal(doc.content?.[0].content?.[0].content?.length, 1);
    assert.doesNotMatch(JSON.stringify(doc), /"marks"|"image"|"wikiLink"|"heading"/);
  }
  assert.equal(taskInput.parse('Call a_b@example.test'), 'Call a_b@example.test');
  assert.equal(taskInput.safeParse('Stop\n- [ ] hidden').success, false);
  assert.deepEqual(tagList.parse([' #Docks ', 'New  staff', 'DOCKS', 'Cafe\u0301']), ['café', 'docks', 'new staff']);
  for (const invalid of [' ', '#', 'one, two', 'a'.repeat(49), 'a\nb'])
    assert.equal(tagList.safeParse([invalid]).success, false);
});

test('memo grants apply to exactly the destinations used, and role changes stop writes', async t => {
  const [preview, save] = voiceTools;
  assert.deepEqual(memoWrites(preview.name, {}), []);
  assert.deepEqual(memoWrites(save.name, { tasks: [] }), ['add_notebook_source']);
  for (const input of [{}, { tasks: ['Do something'] }])
    assert.deepEqual(memoWrites(save.name, input), ['add_notebook_source', 'create_page']);
  const c = { userId: randomUUID(), spaceId: randomUUID(), role: 'editor' };
  const input = { notebookId: randomUUID(), title: 'Docks', transcript: 'Review the plan.', requestId: randomUUID() };
  let role = 'editor';
  t.mock.method(pool, 'query', async (sql: string) => {
    assert.match(sql, /FROM memberships WHERE user_id/);
    return { rows: [{ role }] };
  });
  assert.deepEqual(await preview.run({ transcript: input.transcript }, c), memoTasks(input.transcript));
  await assert.rejects(save.run({ ...input, execute: 'publish' }, c), /Invalid/);
  await assert.rejects(save.run({ ...input, tasks: ['Line 1\n- [ ] Line 2'] }, c), /Invalid/);
  role = 'viewer';
  await assert.rejects(save.run(input, c), /permission/);
  await assert.rejects(save.run(input, { ...c, role }), /permission/);
});

test('memo actions require literal labels, explicit positions and all destination grants', () => {
  const tasks = memoTasks([
    'Speaker 1: Create a notebook called Operations.',
    'Please make a page: Dock map: Use the north gate.',
    'Write an SOP for Handling returns: Scan the label.',
    'Prepare a training course about Delivery.',
    'Update the Opening SOP to include: Sign the gate log.',
  ].join('\n')).tasks.map(t => t.text);
  const actions = (['notebook', 'page', 'sop', 'course', 'update_sop'] as const).map((kind, taskIndex) => ({ kind, taskIndex }));
  const chosen = selectActions(tasks, actions);
  assert.deepEqual(chosen.map(a => a.title), ['Operations', 'Dock map', 'Handling returns', 'Delivery', 'Opening SOP']);
  assert.equal(chosen[1].wording, 'Use the north gate.');
  assert.equal(chosen[4].wording, 'Sign the gate log.');
  assert.throws(() => selectActions(tasks, [actions[0], actions[0]]), /one action/);
  assert.throws(() => selectActions(tasks, [{ kind: 'page', taskIndex: 9 }]), /task changed/);
  assert.throws(() => selectActions(tasks, [{ kind: 'sop', taskIndex: 0 }]), /task changed/);
  assert.deepEqual(memoWrites('import_voice_memo', { actions, tasks }),
    ['add_notebook_source', 'create_page', 'create_notebook', 'prepare_course_draft', 'prepare_sop_update']);
  assert.deepEqual(memoReads('import_voice_memo', { actions }), ['list_sops', 'read_page']);
  for (const text of ['Create a page if you can.', 'Write an SOP', 'Send a memo.', 'Run setup.',
    'Publish course', 'Do not create a page about dispatch.', 'Create a page about https://example.test/',
    'Create a page and invite everyone.', 'Update the Opening SOP.', 'Approve Update', 'Draft an email to sales.'])
    assert.equal(memoAction(text), undefined, text);
});
