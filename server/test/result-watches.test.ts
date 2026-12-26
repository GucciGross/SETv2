import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { shortcuts } from '../src/operations/background-access.js';
import { watchCounts } from '../src/operations/watch-counts.js';
import { watchChange } from '../src/operations/result-watches.js';
import { canWatch, replyChanges, requestedWatch, sourceInstructions, watchPlan } from '../src/operations/watch-plan.js';

const search = { instructions: 'cart', searchIn: 'pages' as const,
  results: { tool: 'find_passages', scope: 'pages', hits: [] } };
const task = { instructions: shortcuts.list_my_tasks, results: { tool: 'list_my_tasks', keys: [] } };
const agent = { policy: 'granted', pickup_mode: 'set', pickup_id: randomUUID(), grants: ['mcp:read mcp:reply'] };

test('matching typed local requests only, never a model prompt or external delegation', () => {
  const plan = watchPlan(task)!;
  assert.equal(plan.shortcut, 'list_my_tasks');
  assert.equal(watchPlan({ ...task, instructions: task.instructions + ' Draft a reply.' }), undefined);
  assert.equal(watchPlan({ ...task, sources: [randomUUID()] }), undefined);
  assert.equal(watchPlan({ ...task, results: { tool: 'list_my_tasks' } }), undefined);
  assert.equal(watchPlan({ ...task, results: search.results }), undefined);
  assert.equal(watchPlan({ ...search, searchIn: 'workspace' }), undefined);
  assert.equal(watchPlan({ ...search, questionSources: [{ kind: 'notebook', id: randomUUID() }] }), undefined);
  assert.equal(watchPlan({ ...search, instructions: '  ' }), undefined);
  const input = { version: 1, previous: null, enabled: true, pickupId: agent.pickup_id };
  assert.ok(watchChange.safeParse(input).success);
  assert.ok(!watchChange.safeParse({ ...input, instructions: 'read everything' }).success);
  assert.ok(canWatch(agent, plan));
  for (const override of [{ pickup_id: null }, { pickup_mode: 'client' }, { policy: 'paused' },
    { grants: ['mcp:read', 'mcp:reply'] }, { review_tools: ['list_my_tasks'] }, { allowed_tools: ['list_my_tasks'] }])
    assert.ok(!canWatch({ ...agent, ...override }, plan));
});

test('early watch consent is limited to the same local requests as delivery', () => {
  for (const detail of [task, search]) {
    const { results: _results, ...request } = detail;
    assert.equal(requestedWatch(request)?.signature, watchPlan(detail)!.signature);
  }
  assert.ok(requestedWatch({ instructions: shortcuts.get_next_learning_step }));
  for (const instructions of [shortcuts.list_pages, shortcuts.get_agent_permissions, 'Find these with my model.'])
    assert.equal(requestedWatch({ instructions }), undefined);
  assert.equal(requestedWatch({ ...search, sourceWatch: true }), undefined);
  assert.equal(requestedWatch({ ...task, sources: [randomUUID()] }), undefined);
  assert.equal(requestedWatch({ ...task, questionSources: [{ kind: 'page', id: randomUUID() }] }), undefined);
});

test('a task brief needs every read and compares each reference against its own task', () => {
  const ref = { kind: 'page', id: randomUUID(), revision: '/a', start: 1 };
  const keys = ['a'.repeat(64), 'b'.repeat(64)];
  const result = { tool: 'prepare_my_tasks', keys, references: [ref, null] };
  const data = { instructions: shortcuts.prepare_my_tasks, results: result };
  const plan = watchPlan(data)!;
  assert.ok(plan && canWatch(agent, plan));
  assert.notEqual(plan.signature, watchPlan(task)!.signature);
  for (const tool of ['list_my_tasks', 'read_page', 'search_knowledge', 'search_workspace', 'prepare_my_tasks'])
    assert.ok(!canWatch({ ...agent, review_tools: [tool] }, plan));
  assert.ok(!watchPlan({ ...data, instructions: task.instructions }));
  assert.ok(!watchPlan({ ...data, results: { ...result, references: [ref] } }));
  assert.ok(!watchPlan({ ...data, results: { ...result, references: [{ ...ref, excerpt: 'private' }, null] } }));
  const diff = (results: unknown) => replyChanges(plan, '', { note: 'ready', results });
  assert.equal(diff(result), null);
  const basic = { kind: 'priorities', fewer: 0 };
  assert.deepEqual(diff({ ...result, keys: [...keys].reverse(), references: [null, ref] }),
    { ...basic, changes: [null, null] });
  assert.deepEqual(diff({ ...result, references: [{ ...ref, revision: '/b' }, null] }),
    { ...basic, changes: ['reference', null] });
  assert.deepEqual(diff({ ...result, references: [null, ref] }), { ...basic, changes: ['reference', 'reference'] });
});

test('source watches keep the exact selection and compare availability without exposing revision tokens', () => {
  const refs = [{ kind: 'page', id: randomUUID() }, { kind: 'notebook', id: randomUUID() }];
  const result = (...revisions: (string | null)[]) => ({ tool: 'watch_sources', revisions });
  const detail = { instructions: sourceInstructions, questionSources: refs, sourceWatch: true,
    results: result('version', null) };
  const plan = watchPlan(detail)!;
  assert.ok(canWatch(agent, plan));
  assert.equal(plan.signature, watchPlan({ ...detail, questionSources: [...refs].reverse() })!.signature);
  assert.ok(!canWatch({ ...agent, review_tools: ['search_knowledge'] }, plan));
  assert.ok(!canWatch({ ...agent, pickup_mode: 'client' }, plan));
  assert.equal(watchPlan({ ...detail, results: result(null) }), undefined);
  assert.equal(watchPlan({ ...detail, sourceWatch: false }), undefined);
  assert.equal(watchPlan({ ...detail, instructions: 'Do something else.' }), undefined);
  assert.equal(watchPlan({ ...detail, searchIn: 'workspace' }), undefined);
  assert.equal(watchPlan({ ...task, sourceWatch: true }), undefined);
  const diff = (...values: (string | null)[]) => replyChanges(plan, '', { note: '', results: result(...values) });
  assert.equal(diff('version', null), null);
  assert.deepEqual(diff('newer', null), { kind: 'sources', changes: ['updated', null] });
  assert.deepEqual(diff(null, 'ready'), { kind: 'sources', changes: ['unavailable', 'available'] });
});

test('the same selection is one watch, changed sources and new priorities produce updates', () => {
  const refs = [randomUUID(), randomUUID()].map(id => ({ kind: 'page', id }));
  const spec = (questionSources: unknown[]) => watchPlan({ ...search, questionSources })!.signature;
  assert.equal(spec(refs), spec([...refs].reverse()));
  assert.notEqual(spec(refs), spec(refs.slice(0,1)));
  assert.notEqual(spec(refs), watchPlan(search)!.signature);
  const hit = { start: 3, kind: 'page', id: refs[0].id, revision: '1' };
  const hits = (v: string) => ({ tool: 'find_passages', scope: 'pages', hits: [{ ...hit, revision: v }] });
  const first = watchPlan({ ...search, results: hits('1') })!;
  assert.ok(!replyChanges(first, 'One', { note: 'One match', results: hits('1') }));
  assert.ok(replyChanges(first, 'One', { note: 'One', results: hits('2') }));
  assert.ok(replyChanges(first, 'One', { note: 'None', results: search.results }));
  assert.ok(replyChanges(watchPlan(task)!, '', { note: 'One', results: { tool: 'list_my_tasks', keys: ['a'.repeat(64)] } }));
  const lesson = { instructions: shortcuts.get_next_learning_step, results: { tool: 'get_next_learning_step', stepUrl: null } };
  assert.ok(replyChanges(watchPlan(lesson)!, 'No lesson', { note: '2 reviews', results: lesson.results }));
  assert.throws(() => replyChanges(first, 'One', { note: 'No lesson', results: lesson.results }));
});

test('watch summaries count only typed changes for the delivered tool, without positions or private fields', () => {
  const hit = { kind: 'page', id: randomUUID(), revision: '/b', start: 1 };
  const result = watchPlan({ ...search, results: { ...search.results, hits: [hit] } })!.result;
  const diff = { kind: 'passages', changes: ['new'], gone: 1, previousRequest: randomUUID(), excerpt: 'private' };
  assert.deepEqual(watchCounts(result, diff), { kind: 'passages', added: 1, updated: 0, gone: 1 });
  for (const value of [null, { ...diff, changes: [] }, { ...diff, gone: 6 }, { ...diff, changes: ['private'] },
    { kind: 'sources', changes: ['updated'] }, { kind: 'lesson', step: 'next' }]) {
    assert.equal(watchCounts(result, value), undefined);
  }
  const refs = { kind: 'priorities', changes: ['reference'], fewer: 0 };
  const keys = ['a'.repeat(64)];
  assert.deepEqual(watchCounts({ tool: 'prepare_my_tasks', keys, references: [null] }, refs),
    { kind: 'priorities', changed: 0, references: 1, fewer: 0 });
  assert.equal(watchCounts({ tool: 'list_my_tasks', keys }, refs), undefined);
  assert.deepEqual(watchCounts({ tool: 'watch_sources', revisions: ['/a', null] },
    { kind: 'sources', changes: [null, 'unavailable'], compare: [0] }), { kind: 'sources', changed: 1 });
  const lesson = { tool: 'get_next_learning_step' as const, stepUrl: null };
  assert.deepEqual(watchCounts(lesson, { kind: 'lesson', step: 'none' }), { kind: 'lesson', step: 'none' });
  assert.equal(watchCounts(lesson, { kind: 'lesson', step: 'private' }), undefined);
});

test('watch comparisons identify changed positions without copying prior content or claiming a deletion', () => {
  const hit = { kind: 'page', id: randomUUID(), start: 1, revision: 'older' };
  const second = { ...hit, id: randomUUID() };
  const result = (hits: unknown[]) => ({ tool: 'find_passages', scope: 'pages', hits });
  const plan = watchPlan({ ...search, results: result([hit, second]) })!;
  const compare = (hits: unknown[]) => replyChanges(plan, 'Private note', { note: 'Updated', results: result(hits) });
  assert.deepEqual(compare([second, hit]), { kind: 'passages', changes: [null, null], gone: 0 });
  assert.deepEqual(compare([{ ...hit, revision: 'different' }, { ...second, id: randomUUID() }]),
    { kind: 'passages', changes: ['updated', 'new'], gone: 1 });
  assert.deepEqual(compare([]), { kind: 'passages', changes: [], gone: 2 });
  assert.deepEqual(compare([{ ...second, start: 52 }]), { kind: 'passages', changes: ['updated'], gone: 1 });

  const priority = (...keys: string[]) => ({ tool: 'list_my_tasks', keys: keys.map(k => k.repeat(64)) });
  const list = watchPlan({ ...task, results: priority('a', 'b', 'c') })!;
  assert.deepEqual(replyChanges(list, '', { note: '', results: priority('a', 'c') }),
    { kind: 'priorities', changes: [null, null], fewer: 1 });
  assert.deepEqual(replyChanges(list, '', { note: '', results: priority('b', 'a', 'd') }),
    { kind: 'priorities', changes: [null, null, 'different'], fewer: 0 });
  const lesson = (stepUrl: string | null) => ({ tool: 'get_next_learning_step', stepUrl });
  const course = watchPlan({ instructions: shortcuts.get_next_learning_step, results: lesson('/private') })!;
  for (const [target, step] of [['/private', 'details'], ['/another', 'next'], [null, 'none']]) {
    assert.deepEqual(replyChanges(course, 'Lesson', { note: 'Changed', results: lesson(target) }), { kind: 'lesson', step });
  }
});
