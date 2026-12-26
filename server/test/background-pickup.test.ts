import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createPickupPoll } from '../src/operations/pickup-poll.js';
import { firstTask, starterDetail } from '../src/operations/first-task.js';
import { backgroundPlan, shortcuts, stoppedAssignment } from '../src/operations/background-access.js';
import { modelReply, NeedsReview, shortcutReply } from '../src/operations/background-replies.js';
import { passageExcerpt, readablePassages, searchScope, splitContext } from '../src/operations/passages.js';
import { prepareMyTasks, taskKeywords, priorityKey, priorityResult, topPriorities } from '../src/operations/priorities.js';
import { resultLinks, backgroundOptions, pickupOptions, pickupState } from '../src/operations/pickup.js';

test('only the exact task prompts run as fixed reads, including the server-only lesson link', () => {
  const ui = readFileSync(new URL('../../web/src/lib/agentShortcuts.ts', import.meta.url), 'utf8');
  const buttons = Object.fromEntries([...ui.matchAll(/tool: '([^']+)', label: '[^']+',\s+text: '([^']+)'/g)]
    .map(([, name, text]) => [name, text]));
  assert.deepEqual(buttons, shortcuts);
  const questionSources = [{ kind: 'notebook', id: randomUUID() }, { kind: 'page', id: randomUUID() }];
  for (const [tool, instructions] of Object.entries(shortcuts)) {
    assert.deepEqual(backgroundPlan({ instructions }), { shortcut: tool,
      tools: tool === 'prepare_my_tasks' ? [tool, 'list_my_tasks', 'search_workspace', 'read_page', 'search_knowledge'] : [tool], refs: [] });
    assert.equal(backgroundPlan({ instructions: instructions + ' Add a note.' }).shortcut, undefined);
    const custom = backgroundPlan({ instructions, questionSources });
    assert.equal(custom.shortcut, undefined);
    assert.deepEqual(custom.tools, ['read_page', 'search_knowledge']);
    assert.throws(() => backgroundPlan({ instructions, sources: [randomUUID()] }));
    assert.throws(() => backgroundPlan({ instructions, questionSources: [{ kind: 'url', id: randomUUID() }] }));
  }
  assert.throws(() => backgroundPlan({ instructions: ' ' }));
});

test('interrupted local reads never show a provider or billing warning', () => {
  for (const instructions of Object.values(shortcuts)) {
    assert.doesNotMatch(stoppedAssignment({ instructions }), /billed|model/i);
    assert.doesNotMatch(stoppedAssignment({ instructions }, true), /provider/i);
    assert.match(stoppedAssignment({ instructions: instructions + ' Shorten this.' }), /billed/);
    assert.match(stoppedAssignment({ instructions, questionSources: [{ kind: 'page', id: randomUUID() }] }), /billed/);
  }
  assert.doesNotMatch(stoppedAssignment({ instructions: 'books', searchIn: 'pages' }), /billed|model/i);
});

test('source context preserves exact Unicode positions and trims only the outer edges', () => {
  const start = '📚 Some text.';
  assert.deepEqual(splitContext(start, 1), { before: '', focus: start, after: '' });
  const before = '🧪'.repeat(1200);
  const focus = '🎒'.repeat(340);
  const after = '🪴'.repeat(1200);
  assert.deepEqual(splitContext(before + focus + after, 1201), { before, focus, after });
  assert.deepEqual(splitContext(before + focus + after + 'a', 2600),
    { before: '…' + before, focus, after: after + '…' });
  const middle = splitContext('Follow ' + 'the guide ' + 'a'.repeat(320) + ' to the main desk.', 9);
  assert.match(middle.focus, /^the guide /);
  assert.match(middle.focus, /main$/);
  assert.deepEqual(splitContext('📚🎒' + focus + 'next', 3), { before: '📚🎒', focus, after: 'next' });
});

test('keyword searches require a typed scope and all of its read permissions', () => {
  const forPages = { policy: 'granted', allowed_tools: ['search_workspace', 'read_page'] };
  const forBooks = { policy: 'granted', allowed_tools: ['search_workspace', 'search_knowledge'] };
  assert.equal(searchScope({ policy: 'granted' }), 'workspace');
  assert.equal(searchScope(forPages), 'pages');
  assert.equal(searchScope(forBooks), 'notebooks');
  assert.equal(searchScope({ policy: 'granted', allowed_tools: ['read_page', 'search_knowledge'] }), undefined);
  assert.equal(searchScope({ policy: 'paused' }), undefined);
  assert.equal(backgroundPlan({ instructions: 'Find passages' }).shortcut, undefined);
  const local = backgroundPlan({ instructions: 'Find passages', searchIn: 'workspace' });
  assert.equal(local.shortcut, 'find_passages');
  assert.deepEqual(local.tools, ['search_workspace', 'read_page', 'search_knowledge']);
  for (const instructions of ['a', '...', 'a'.repeat(121), 'text\nnew request'])
    assert.throws(() => backgroundPlan({ instructions, searchIn: 'pages' }));
  assert.throws(() => backgroundPlan({ instructions: 'returns', searchIn: 'notebooks',
    questionSources: [{ kind: 'page', id: randomUUID() }] }));
  const page = { kind: 'page', id: randomUUID() };
  const book = { kind: 'notebook', id: randomUUID() };
  const scoped = (questionSources: unknown[], searchIn: 'workspace' | 'pages' | 'notebooks') =>
    backgroundPlan({ instructions: 'returns', searchIn, questionSources });
  assert.deepEqual(scoped([page], 'pages').refs, [page]);
  assert.deepEqual(scoped([book], 'notebooks').tools, ['search_workspace', 'search_knowledge']);
  assert.deepEqual(scoped([page, book], 'workspace').refs, [page, book]);
  assert.throws(() => scoped([page], 'workspace'));
  assert.throws(() => scoped([book, page], 'notebooks'));
  assert.throws(() => scoped([book, book], 'notebooks'));
  const result = { policy: 'granted', searchIn: 'pages', backgroundRun: true,
    results: { tool: 'find_passages', scope: 'pages', hits: [
      { id: randomUUID(), kind: 'page', revision: 'test revision', start: 1 },
    ] } };
  assert.deepEqual(readablePassages(result), result.results);
  assert.equal(readablePassages({ ...result, ...forBooks }), undefined);
  assert.equal(readablePassages({ ...result, backgroundRun: false }), undefined);
  assert.equal(readablePassages({ ...result, searchIn: 'workspace' }), undefined);
  assert.equal(readablePassages({ ...result, results: { ...result.results, url: 'https://example.invalid' } }), undefined);
});

test('passages keep sentence boundaries, location and literal text', () => {
  const body = 'Put the book on the holds shelf.';
  assert.equal(passageExcerpt('hboard before placing it on the cart. ' + body, 20).excerpt, body);
  assert.equal(passageExcerpt('## Holds\n' + body, 1).locator, 'Holds');
  assert.equal(passageExcerpt('# Holds\n' + body, 1, 'Holds · p.1').excerpt, body);
  assert.equal(passageExcerpt('unchanged <img src="https://example.invalid">', 1).excerpt,
    'unchanged <img src="https://example.invalid">');
  assert.equal(passageExcerpt('test '.repeat(80), 1).excerpt.endsWith('test…'), true);
  const unicode = passageExcerpt('📕'.repeat(350), 2).excerpt;
  assert.equal(Array.from(unicode).length, 342);
  assert.ok(unicode.startsWith('…📕') && unicode.endsWith('📕…'));
});

test('a server queue cannot inherit client liveness, a different model or an unchecked generation', () => {
  const id = randomUUID(), provider = { id: 'a'.repeat(64), label: 'Library' };
  const row = { pickup_id: id, pickup_mode: 'set', pickup_provider: provider.id, pickup_seen_at: new Date() };
  assert.deepEqual(pickupState(row, provider), { id, mode: 'set', listening: false, review: false, provider: provider.label });
  for (const current of [null, { ...provider, id: 'b'.repeat(64) }]) {
    assert.deepEqual(pickupState(row, current), { id, mode: 'set', listening: false, review: true, provider: null });
  }
  const enabled = { enabled: true, mode: 'set', providerConfirmation: provider.id };
  assert.ok(pickupOptions.safeParse({ ...enabled, previous: null }).success);
  assert.ok(pickupOptions.safeParse({ ...enabled, previous: id }).success);
  assert.ok(!pickupOptions.safeParse(enabled).success);
  assert.ok(!pickupOptions.safeParse({ ...enabled, mode: 'client', previous: id }).success);
  assert.ok(!pickupOptions.safeParse({ ...enabled, previous: id, providerConfirmation: 'Library' }).success);
  assert.ok(!backgroundOptions.safeParse({ providerConfirmation: provider.id, userId: randomUUID() }).success);
});

test('a permission reply distinguishes the scope of a desktop connection from read and reply', async () => {
  const permissions = (scope: string, allowed_tools: string[] | null = null) =>
    shortcutReply('get_agent_permissions', randomUUID(), randomUUID(), { policy: 'granted', scope, allowed_tools });
  assert.match((await permissions('mcp:read mcp:reply')).note, /can’t edit/);
  assert.match((await permissions('mcp:read mcp:write', ['list_pages'])).note, /can’t edit/);
  assert.match((await permissions('mcp:read mcp:write')).note, /allows page edits/);
});

test('only a complete plain-text answer can leave the model, without tools or retries', async t => {
  const provider = { id: randomUUID(), space_id: randomUUID(), base_url: 'http://127.0.0.1:1/v1', name: 'Desk test',
    api_key: null, chat_model: 'synthetic', embed_model: null, is_default: true };
  const answer = { outcome: 'answered', reply: 'Scan the barcode.' };
  const content = JSON.stringify(answer);
  let choice: unknown;
  const requests: RequestInit[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: unknown, init: RequestInit) => {
    requests.push(init);
    return choice ? Response.json({ choices: [choice] }) : new Response('PRIVATE DETAIL', { status: 502 });
  });
  const send = () => modelReply(provider, 'How do I check in a return?', [], new AbortController().signal);
  choice = { message: { content }, finish_reason: 'stop' };
  assert.deepEqual(await send(), { note: answer.reply });
  const request = requests[0];
  assert.equal(request.redirect, 'error');
  assert.equal(JSON.parse(request.body as string).tools, undefined);
  const invalid = [
    { message: { content, tool_calls: [{}] } }, { message: { content, function_call: {} } },
    { message: { content, refusal: 'Refused' } }, { message: { content }, finish_reason: 'length' },
    { message: { content: 'unfinished' } }, { message: { content: JSON.stringify({ ...answer, reply: 'a'.repeat(2001) }) } },
    { message: { content: JSON.stringify({ ...answer, citations: [{ ref: 1, quote: 'This is not evidence.' }] }) } },
    { message: { content: JSON.stringify({ ...answer, results: { tool: 'list_pages' } }) } },
    { message: { content: JSON.stringify({ outcome: 'needs_person' }) } }, null,
  ];
  for (choice of invalid) {
    await assert.rejects(send(), e => e instanceof NeedsReview && !e.message.includes('PRIVATE DETAIL'));
  }
  assert.equal(requests.length, 1 + invalid.length);
});

test('priorities retain distinct steps and editions for this member without accepting addresses from clients', () => {
  const shared = { title: 'First shift', total: 2, done: 1, nextPageTitle: 'Holds', nextIndex: 1 };
  const path = { ...shared, id: randomUUID(), nextPageId: randomUUID(), due_date: '2030-10-10' };
  const edition = { ...shared, pathId: path.id, editionId: randomUUID(), number: 3, assignedAt: new Date() };
  const earlier = { ...path, id: randomUUID(), due_date: '2030-10-09' };
  const top = topPriorities({ paths: [path, earlier, { ...path, done: 2 }], editionAssignments: [edition],
    tasks: [{ pageId: path.nextPageId, pageTitle: 'Holds', index: 0, checked: false, text: 'Read the log' }], completedToday: 0 });
  assert.deepEqual(top.map(p => p.id), [earlier.id, path.id, edition.editionId]);
  assert.notEqual(priorityKey(top[1]), priorityKey({ ...top[1], index: 0 }));
  assert.notEqual(priorityKey(top[1]), priorityKey({ ...top[1], title: 'Second shift' }));
  const stored = { tool: 'list_my_tasks', keys: top.map(priorityKey) };
  assert.ok(priorityResult.safeParse(stored).success);
  assert.ok(!resultLinks.safeParse(stored).success);
  assert.ok(!priorityResult.safeParse({ ...stored, keys: ['https://example.test'] }).success);
  assert.ok(!priorityResult.safeParse({ ...stored, keys: [...stored.keys, stored.keys[0]] }).success);
});

test('task reference labels are data and cannot select another member or target', async () => {
  assert.equal(taskKeywords('Review the [blue tray](https://example.test/here) for holds.'), 'blue tray holds');
  assert.equal(taskKeywords('Read https://example.test'), 'Read');
  assert.equal(taskKeywords('Check the München 台帳'), 'München 台帳');
  for (const args of [null, [], { userId: randomUUID() }, { target: 'web' }])
    await assert.rejects(prepareMyTasks(args, { spaceId: randomUUID(), userId: randomUUID() }));
});

test('only selected local reads can start with a new SET connection', () => {
  const requestId = randomUUID(), pickup = randomUUID();
  for (const [tool, expected] of Object.entries(shortcuts)) {
    const first = { requestId, tool };
    const task = firstTask.parse(first);
    const { detail } = starterDetail(task, pickup);
    assert.equal(detail.instructions, expected);
    assert.equal(backgroundPlan(detail).shortcut, tool);
    assert.ok(!detail.watchOnPickup);
    assert.equal(firstTask.safeParse({ ...first, watch: true }).success,
      ['get_next_learning_step', 'list_my_tasks', 'prepare_my_tasks'].includes(tool));
    assert.ok(!pickupOptions.safeParse({ mode: 'set', previous: null, enabled: true, first }).success);
  }
  const search = { tool: 'find_passages', keywords: '  brown box ', requestId, watch: true };
  const { detail } = starterDetail(firstTask.parse(search), pickup);
  assert.equal(detail.watchOnPickup, pickup);
  assert.equal(detail.instructions, 'brown box');
  assert.equal(backgroundPlan(detail).shortcut, 'find_passages');
  for (const bad of [{ tool: 'create_page' }, { instructions: 'custom' }, { keywords: ' ' },
      { watch: 'yes' }, { pickupId: pickup }, { requestId: 'fake' }, { questionSources: [{}] }])
    assert.ok(!backgroundOptions.safeParse({ first: { ...search, ...bad } }).success);
});

test('a first search keeps the exact sources and watch consent stays separate', () => {
  const requestId = randomUUID(), pickup = randomUUID();
  const page = { kind: 'page', id: randomUUID() }, book = { kind: 'notebook', id: randomUUID() };
  const input = { requestId, tool: 'find_passages', keywords: 'blue tray' };
  for (const [scope, refs] of [['pages', [page]], ['notebooks', [book]], ['workspace', [book, page]]] as const) {
    const task = firstTask.parse({ ...input, questionSources: refs });
    const { detail } = starterDetail(task, pickup);
    const plan = backgroundPlan(detail);
    assert.equal(plan.shortcut, 'find_passages');
    assert.equal(plan.scope, scope);
    assert.deepEqual(plan.refs, refs);
    assert.ok(!detail.watchOnPickup);
  }
  const watch = { requestId, tool: 'watch_sources', sources: [book, page] };
  assert.ok(backgroundOptions.safeParse({ first: watch }).success);
  for (const first of [{ ...watch, instructions: 'custom' }, { ...watch, sources: [] }, { ...watch, sources: [book, book] },
    { ...watch, watch: false }, { ...input, questionSources: [] }, { ...input, questionSources: [page], searchIn: 'workspace' },
    { ...input, questionSources: [book], expectedTask: { pageId: page.id, index: 1, revision: 'a'.repeat(32) } }])
    assert.ok(!backgroundOptions.safeParse({ first }).success);
});

test('watch polling catches up in bounded batches even when both model calls are busy', async () => {
  let calls = 0, due = 39, jobs = 0;
  const poll = createPickupPoll({
    recover: async () => {},
    check: async () => {
      calls++;
      if (!due) return null;
      due--;
      return { enabled: true };
    },
    run: signal => new Promise(resolve => {
      jobs++;
      signal.addEventListener('abort', () => resolve(false), { once: true });
    }),
  });
  const finish = () => new Promise<void>(resolve => setImmediate(resolve));
  poll.tick();
  poll.tick();
  await finish();
  assert.deepEqual({ calls, due, jobs }, { calls: 20, due: 19, jobs: 2 });
  poll.tick();
  await finish();
  assert.deepEqual({ calls, due, jobs }, { calls: 40, due: 0, jobs: 2 });
  poll.tick();
  await finish();
  assert.equal(calls, 41); // Just one check when idle.
  await poll.stop();
  poll.tick();
  assert.equal(calls, 41);
});

test('a slow watch cannot delay assignments or overlap itself, and shutdown awaits its last read', async () => {
  let checks = 0, jobs = 0, stopped = false;
  let done!: () => void;
  const poll = createPickupPoll({
    recover: async () => {},
    check: () => new Promise(resolve => { checks++; done = () => resolve({ enabled: true }); }),
    run: async () => { jobs++; return false; },
  });
  poll.tick();
  await new Promise<void>(resolve => setImmediate(resolve));
  poll.tick();
  assert.deepEqual([checks, jobs], [1, 2]);
  const closing = poll.stop().then(() => { stopped = true; });
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.ok(!stopped);
  done();
  await closing;
  assert.equal(stopped, true);
  assert.equal(checks, 1);
});
