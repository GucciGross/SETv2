import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { backgroundPlan, shortcuts } from '../src/operations/background-access.js';
import { modelReply, NeedsReview, shortcutReply } from '../src/operations/background-replies.js';
import { backgroundOptions, pickupOptions, pickupState } from '../src/operations/pickup.js';

test('only the four exact task buttons are model-free, including the server-only lesson link', () => {
  const ui = readFileSync(new URL('../../web/src/components/connections/AssignedWork.tsx', import.meta.url), 'utf8');
  const buttons = Object.fromEntries([...ui.matchAll(/tool: '([^']+)', label: '[^']+',\s+text: '([^']+)'/g)]
    .map(([, name, text]) => [name, text]));
  assert.deepEqual(buttons, shortcuts);
  const questionSources = [{ kind: 'notebook', id: randomUUID() }, { kind: 'page', id: randomUUID() }];
  for (const [tool, instructions] of Object.entries(shortcuts)) {
    assert.deepEqual(backgroundPlan({ instructions }), { shortcut: tool, tools: [tool], refs: [] });
    assert.equal(backgroundPlan({ instructions: instructions + ' Add a note.' }).shortcut, undefined);
    const custom = backgroundPlan({ instructions, questionSources });
    assert.equal(custom.shortcut, undefined);
    assert.deepEqual(custom.tools, ['read_page', 'search_knowledge']);
    assert.throws(() => backgroundPlan({ instructions, sources: [randomUUID()] }));
    assert.throws(() => backgroundPlan({ instructions, questionSources: [{ kind: 'url', id: randomUUID() }] }));
  }
  assert.throws(() => backgroundPlan({ instructions: ' ' }));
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
    { message: { content: JSON.stringify({ ...answer, results: { tool: 'list_pages' } }) } },
    { message: { content: JSON.stringify({ outcome: 'needs_person' }) } }, null,
  ];
  for (choice of invalid) {
    await assert.rejects(send(), e => e instanceof NeedsReview && !e.message.includes('PRIVATE DETAIL'));
  }
  assert.equal(requests.length, 1 + invalid.length);
});
