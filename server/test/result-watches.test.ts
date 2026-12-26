import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { shortcuts } from '../src/operations/background-access.js';
import { watchChange } from '../src/operations/result-watches.js';
import { canWatch, changedReply, watchPlan } from '../src/operations/watch-plan.js';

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

test('the same selection is one watch, changed sources and new priorities produce updates', () => {
  const refs = [randomUUID(), randomUUID()].map(id => ({ kind: 'page', id }));
  const spec = (questionSources: unknown[]) => watchPlan({ ...search, questionSources })!.signature;
  assert.equal(spec(refs), spec([...refs].reverse()));
  assert.notEqual(spec(refs), spec(refs.slice(0,1)));
  assert.notEqual(spec(refs), watchPlan(search)!.signature);
  const hit = { start: 3, kind: 'page', id: refs[0].id, revision: '1' };
  const hits = (v: string) => ({ tool: 'find_passages', scope: 'pages', hits: [{ ...hit, revision: v }] });
  const first = watchPlan({ ...search, results: hits('1') })!;
  assert.ok(!changedReply(first, 'One', { note: 'One match', results: hits('1') }));
  assert.ok(changedReply(first, 'One', { note: 'One', results: hits('2') }));
  assert.ok(changedReply(first, 'One', { note: 'None', results: search.results }));
  assert.ok(changedReply(watchPlan(task)!, '', { note: 'One', results: { tool: 'list_my_tasks', keys: ['a'.repeat(64)] } }));
  const lesson = { instructions: shortcuts.get_next_learning_step, results: { tool: 'get_next_learning_step', stepUrl: null } };
  assert.ok(changedReply(watchPlan(lesson)!, 'No lesson', { note: '2 reviews', results: lesson.results }));
  assert.throws(() => changedReply(first, 'One', { note: 'No lesson', results: lesson.results }));
});
