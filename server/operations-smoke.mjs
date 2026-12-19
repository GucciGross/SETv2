import assert from 'node:assert/strict';
import { randomUUID as uuid, createHmac } from 'node:crypto';
import Fastify from 'fastify';
import { pool, q, one } from './dist/db.js';
import { signToken } from './dist/lib/tokens.js';
import { issueTokenPair } from './dist/mcp/oauth.js';
import { mcpRoutes } from './dist/mcp/routes.js';
import { contentRoutes } from './dist/api/routes.js';
import { slackRoutes } from './dist/operations/slack.js';
import { tick } from './dist/operations/alerts.js';
import { config } from './dist/config.js';

if (
  process.env.SET_DISPOSABLE_TEST !== '1' ||
  process.env.DATABASE_URL !== 'postgres://postgres@127.0.0.1:5432/setops_test'
)
  throw Error('Use only the disposable operations test database.');
config.mcpEnabled = true;
const app = Fastify();
await app.register(
  async (api) => {
    await api.register(contentRoutes, { prefix: '/v1' });
    await mcpRoutes(api);
    await slackRoutes(api);
  },
  { prefix: '/api' },
);
const owner = uuid(),
  learner = uuid(),
  space = uuid(),
  other = uuid();
const userToken = (id) => signToken({ id, email: 'fixture@example.invalid', name: 'Test' });
const auth = userToken(owner),
  base = '/api/spaces/' + space;
async function post(url, payload, token = auth, status = 200) {
  const res = await app.inject({
    method: 'POST',
    url,
    payload,
    headers: { authorization: 'Bearer ' + token },
  });
  assert.equal(res.statusCode, status, url + ' ' + (res.statusCode !== status ? res.body.slice(0, 280) : ''));
  return res.json();
}
const tool = (name, args, token = auth, status = 200) =>
  post('/api/v1/spaces/' + space + '/tools/' + name, { arguments: args }, token, status).then(
    (r) => r.result,
  );
try {
  for (const id of [owner, learner])
    await q("INSERT INTO users(id,email,name,password_hash) VALUES($1,$2,'Test','unused')", [
      id,
      id + '@example.invalid',
    ]);
  for (const id of [space, other])
    await q("INSERT INTO spaces(id,name,owner_id) VALUES($1,'Test',$2)", [id, owner]);
  await q("INSERT INTO memberships(space_id,user_id,role) VALUES($1,$2,'owner'),($1,$3,'viewer')", [
    space,
    owner,
    learner,
  ]);
  await q(
    'INSERT INTO settings(space_id,data) VALUES($1,$2) ON CONFLICT(space_id) DO UPDATE SET data=excluded.data',
    [space, { surfaces: { paths: true } }],
  );
  const grant = async (label) =>
    (await issueTokenPair(owner, space, label, 'mcp:read mcp:write')).access_token;
  const hermes = await grant('test-hermes'),
    codex = await grant('test-codex');
  async function rpc(name, args = {}, token = hermes, error = false) {
    if (name === 'create_document' || name === 'create_course') args = { body: args };
    const { result } = await post(
      '/api/mcp',
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
      token,
    );
    assert.equal(
      result.isError,
      error,
      name + ' ' + (result.isError ? result.content[0].text : 'unexpected success'),
    );
    return result.structuredContent;
  }
  const catalog = (await app.inject('/api/mcp/docs.json')).json().tools;
  assert.deepEqual(
    catalog.map((t) => t.name),
    (await app.inject('/api/v1/tools')).json().tools.map((t) => t.name),
  );
  console.log('Matching tools', catalog.length);
  const agents = (await rpc('list_workspace_agents')).agents;
  const h = await one("SELECT id FROM workspace_agents WHERE space_id=$1 AND client_id='test-hermes'", [
    space,
  ]);
  const to = agents.find((x) => x.id !== h.id);
  assert.equal((await rpc('get_agent_permissions')).id, h.id);
  const subscription = await post(
    '/api/mcp',
    { jsonrpc: '2.0', method: 'resources/subscribe', id: 9, params: { uri: 'set://operations' } },
    hermes,
  );
  assert.deepEqual(subscription.result, {});
  const { token: readOnly } = await post('/api/v1/spaces/' + space + '/grants', {
    scopes: ['tools:call'],
    toolNames: ['get_agent_inbox'],
  });
  assert.ok(await tool('get_agent_inbox', {}, readOnly));
  await tool('create_handoff', {}, readOnly, 403);
  const page = await rpc('create_document', { title: 'Policy', markdown: 'Initial policy' });
  const revision = page.revision,
    documentId = page.id;
  const edits = [{ documentId, revision, markdown: 'Updated policy' }];
  assert.equal((await rpc('bulk_update_documents', { edits })).preview, true);
  await rpc(
    'bulk_update_documents',
    { edits: [...edits, { ...edits[0], documentId: uuid() }], preview: false },
    hermes,
    true,
  );
  assert.equal((await rpc('read_document', { documentId })).revision, revision);
  const change = await rpc('bulk_update_documents', { edits, preview: false });
  assert.equal((await rpc('list_document_revisions', { documentId })).revisions[0].agent_id, h.id);
  await rpc('restore_document_revision', {
    documentId,
    versionId: change.pages[0].versionId,
    revision: change.pages[0].revision,
  });
  const job = {
    recipientId: owner,
    agentId: to.id,
    requestId: uuid(),
    summary: 'Verify',
    instructions: 'Verify wording',
    sources: [{ documentId, revision }],
    dueAt: new Date(Date.now() + 60000).toISOString(),
  };
  const work = await rpc('create_handoff', job);
  assert.equal((await rpc('create_handoff', job)).id, work.id);
  await rpc('accept_handoff', { id: work.id, version: 1, note: 'Wrong actor' }, hermes, true);
  await rpc('accept_handoff', { id: work.id, version: 1, note: 'Started' }, codex);
  await rpc('complete_handoff', { id: work.id, version: 1, note: 'Stale' }, codex, true);
  await rpc('complete_handoff', { id: work.id, version: 2, note: 'Done' }, codex);
  assert.equal((await rpc('get_handoff_history', { id: work.id })).work.state, 'completed');
  console.log('Revision checks, bulk changes, restore and handoffs passed');
  const route = base + '/hermes',
    team = 'T12345678',
    member = 'U12345678',
    channel = 'D12345678';
  const { binding, secret } = await post(route, { team, member, channel });
  const seal = (event) => {
    const time = Math.floor(Date.now() / 1000),
      nonce = uuid(),
      body = JSON.stringify({ team, ...event });
    return {
      binding,
      time,
      nonce,
      body,
      signature: createHmac('sha256', secret).update([binding, time, nonce, body].join('\n')).digest('hex'),
    };
  };
  const relay = (data, status = 200) => post('/api/hermes/relay', seal(data), '', status);
  await q("UPDATE workspace_agents SET review_tools=ARRAY['update_document'] WHERE id=$1", [h.id]);
  const edit = { documentId, body: { revision, markdown: 'Reviewed policy' } };
  await rpc('update_document', edit, hermes, true);
  const proposal = {
    requestId: uuid(),
    summary: 'Review',
    action: { tool: 'update_document', arguments: edit },
  };
  const approval = await rpc('request_approval', proposal);
  await rpc('decide_approval', { id: approval.id, version: 1, decision: 'approve' }, hermes, true);
  const msg = { requestId: uuid(), card: { kind: 'work', id: approval.id } };
  const card = await rpc('share_to_slack', msg);
  assert.equal(card.id, (await rpc('share_to_slack', msg)).id);
  const item = (await relay({ type: 'next' })).delivery;
  assert.equal(item.id, card.id);
  assert.ok(JSON.stringify(item.blocks).includes('set_approve'));
  assert.equal((await relay({ type: 'next' })).delivery, null);
  const ts = '1234567890.00001';
  await relay({ type: 'sent', id: item.id, lease: item.lease, version: item.version, ts });
  const click = { type: 'action', channel, member, ts, workId: approval.id, version: 1, action: 'approve' };
  await relay({ ...click, member: 'U00000000' }, 403);
  await relay({ ...click, channel: 'D00000000' }, 403);
  const proof = seal(click);
  await post('/api/hermes/relay', { ...proof, signature: '0'.repeat(64) }, '', 403);
  assert.equal((await post('/api/hermes/relay', proof, '')).state, 'completed');
  await post('/api/hermes/relay', proof, '', 409);
  const reviewed = await rpc('read_document', { documentId });
  assert.equal(reviewed.markdown, edit.body.markdown);
  const retry = await rpc('request_approval', proposal);
  assert.equal(retry.id, approval.id);
  assert.equal(retry.state, 'completed');
  const updated = (await relay({ type: 'next' })).delivery;
  assert.equal(updated.ts, ts);
  await relay({ type: 'sent', id: updated.id, lease: updated.lease, version: updated.version, ts });
  await rpc('subscribe_handoffs', { topics: ['approval', 'knowledge', 'training', 'conflict'] });
  const requestId = uuid();
  await rpc('request_approval', { ...proposal, requestId }, hermes, true);
  assert.equal((await relay({ type: 'next' })).delivery, null);
  // A later edit can still invalidate an approval that was current when submitted.
  const pending = await rpc('request_approval', {
    requestId,
    summary: 'Follow-up',
    action: { tool: 'update_document', arguments: { documentId, body: { revision: reviewed.revision, markdown: 'Follow-up' } } },
  });
  const queued = (await relay({ type: 'next' })).delivery;
  assert.ok(JSON.stringify(queued.blocks).includes(pending.id));
  const secondTs = '1234567890.00002';
  await relay({ type: 'sent', id: queued.id, lease: queued.lease, version: queued.version, ts: secondTs });
  await rpc('update_document', { documentId, body: { revision: reviewed.revision, markdown: 'Newer edit' } }, codex);
  assert.equal((await relay({ ...click, workId: pending.id, ts: secondTs })).state, 'failed');
  assert.equal((await rpc('read_document', { documentId })).markdown, 'Newer edit');
  const queuedUpdate = (await relay({ type: 'next' })).delivery;
  await relay({
    type: 'sent',
    id: queued.id,
    lease: queuedUpdate.lease,
    version: queuedUpdate.version,
    ts: secondTs,
  });
  console.log('Signed delivery, click, sender, replay, approval and refresh passed');
  const course = await rpc('create_course', {
    requestId: uuid(),
    title: 'Safety',
    lessons: [{ title: 'Safety', markdown: 'Safety training must be completed within 14 days.' }],
  });
  const pathId = course.id;
  const { digest } = await rpc('review_course_changes', { pathId });
  const { edition } = await rpc('publish_course_edition', { pathId, body: { digest } });
  const quiz = await rpc('create_training_exam', {
    title: 'Check',
    items: [{ type: 'mcq', question: 'Deadline?', options: ['14 days', '30 days'], answerIndex: 0 }],
  });
  const rule = {
    requestId: uuid(),
    editionId: edition.id,
    quizId: quiz.id,
    department: 'Test',
    audience: 'viewer',
    dueDays: 5,
    repeatDays: 30,
    remindDaysBefore: 2,
  };
  const { ruleId, assigned } = await rpc('create_training_rule', rule);
  assert.equal(assigned, 0);
  await rpc('set_employee_department', { userIds: [learner], department: 'Test' });
  await tick();
  assert.equal((await tool('get_training_report', { ruleId })).total, 1);
  assert.ok((await rpc('get_training_report', { ruleId, format: 'slack_blocks' })).slack.blocks.length >= 2);
  await tool('get_training_report', {}, userToken(learner), 403);
  assert.equal((await tool('get_my_training', {}, userToken(learner))).assignments[0].quiz, quiz.id);
  assert.ok(Array.isArray((await rpc('get_live_training_report')).assignments));
  assert.ok(
    (await rpc('render_workspace_card', { card: { kind: 'training_report', ruleId } })).slack.text.includes(
      '1',
    ),
  );
  await q("UPDATE training_cycles SET due=now()-interval '1 minute' WHERE rule=$1", [ruleId]);
  const run = await rpc('run_training_rule', { ruleId });
  assert.equal(run.assigned, 0);
  assert.equal(run.reminders, 1);
  assert.equal((await rpc('send_training_reminders', { ruleId })).reminders, 0);
  await q('INSERT INTO edition_receipts(edition_id,user_id,lesson_index) VALUES($1,$2,0)', [
    edition.id,
    learner,
  ]);
  await q(
    "INSERT INTO quiz_attempts(deck_id,space_id,user_id,status,total_points,final_score) VALUES($1,$2,$3,'graded',10,9)",
    [quiz.id, space, learner],
  );
  assert.equal((await rpc('get_training_report', { ruleId })).completed, 1);
  await q("UPDATE training_cycles SET starts=now()-interval '31 days' WHERE rule=$1", [ruleId]);
  await tick();
  assert.equal((await rpc('get_training_report', { ruleId })).completed, 0);
  await rpc('watch_knowledge', { query: 'Safety training' });
  await rpc('create_document', {
    title: 'Safety',
    markdown: 'Safety training must be completed within 30 days.',
  });
  await tick();
  const { alerts } = await rpc('get_agent_updates');
  assert.ok(alerts.some((a) => a.category === 'conflict'));
  assert.ok(alerts.some((a) => a.category === 'training'));
  assert.ok((await relay({ type: 'next' })).delivery);
  await rpc('subscribe_handoffs', { topics: [] });
  assert.equal(
    (await rpc('acknowledge_agent_alerts', { ids: alerts.map((x) => x.id) })).count,
    alerts.length,
  );
  await q('UPDATE workspace_agents SET allowed_tools=$2 WHERE id=$1', [h.id, ['read_document']]);
  await rpc('create_document', { title: 'Blocked', markdown: 'Blocked' }, hermes, true);
  assert.equal((await rpc('read_document', { documentId })).markdown, 'Newer edit');
  console.log('Training enrollment, recurrence, reminders, exam results, alerts and scoped tools passed');
} finally {
  await app.close();
  await pool.end();
}
