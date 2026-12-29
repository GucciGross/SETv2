import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allowed, reviewable } from '../src/operations/core.js';
import { formatCard } from '../src/operations/cards.js';
import { TOOLS, relatedTools } from '../src/mcp/tools.js';

test('both transports require the underlying source and action grants', () => {
  const claims = ['read_page', 'recall_observations', 'inspect_observation'];
  for (const name of ['read_sop_suggestion', 'prepare_sop_update'])
    assert.deepEqual(relatedTools(name, { evidence: {} }).reads, ['list_sops', ...claims]);
  for (const name of ['propose_observation_correction', 'read_observation_proposal'])
    assert.deepEqual(relatedTools(name, {}).reads, ['observation_source', ...claims]);
  assert.deepEqual(relatedTools('sync_surface_changes', { stream: 'procedures' }).reads, ['list_sops']);
  assert.deepEqual(relatedTools('handoff_issue', { assignee: { kind: 'agent' } }), {
    writes: ['update_issue', 'create_handoff'], reads: ['read_issue', 'list_workspace_agents'],
  });
  assert.deepEqual(relatedTools('handoff_issue', { assignee: { kind: 'person' } }).reads, ['read_issue']);
  const confirmSources = ['page', 'page', 'issue', 'activity'].map(kind => ({kind}));
  assert.deepEqual(relatedTools('apply_canvas_patch', { patch: { confirmSources } }).reads, [
    'read_canvas', 'preview_canvas_patch', 'list_canvas_sources', 'read_page', 'read_issue', 'h5p_list_activities',
  ]);
});

test('exact agent policies never expand grants or turn off read-only mode', () => {
  const p = {
    policy: 'granted',
    allowed_tools: ['read_document', 'update_document'],
    review_tools: ['update_document'],
  };
  assert.equal(allowed(p, 'read_document', true), true);
  assert.equal(allowed(p, 'update_document', false), false);
  assert.equal(allowed(p, 'update_document', false, true), true);
  assert.equal(allowed({ ...p, policy: 'observe' }, 'update_document', false, true), false);
  assert.equal(allowed({ ...p, policy: 'paused' }, 'read_document', true), false);
  assert.equal(allowed(p, 'share_to_slack', false, true), false);
  assert.equal(allowed({ ...p, allowed_tools: [] }, 'read_document', true), false);
  assert.equal(allowed({ policy: 'pages' }, 'create_training_rule', false), false);
  for (const name of reviewable) assert.equal(TOOLS.find((x) => x.name === name)?.scope, 'mcp:write');
});
test('Slack renders untrusted content literally with accessible text and version-bound actions', () => {
  const card = formatCard({
    title: '<!channel>',
    body: '<script>alert(1)</script>',
    path: '/app',
    fields: ['<@someone>'],
    work: { id: 'work', version: 3, buttons: ['approve', 'reject'] },
  });
  const wire = JSON.stringify(card.slack.blocks);
  assert.ok(wire.includes('work:3') && wire.includes('set_approve'));
  assert.ok(!wire.includes('"mrkdwn"'));
  assert.ok(!card.html.includes('<script>'));
  assert.ok(!card.slack.text.includes('<!channel>'));
  assert.deepEqual(card.discord.allowed_mentions.parse, []);
});
test('new write tools are protected on both catalogs', () => {
  for (const name of [
    'share_to_slack',
    'handle_slack_action',
    'request_approval',
    'create_training_rule',
    'create_handoff',
    'set_employee_department',
    'create_training_exam',
    'subscribe_handoffs',
  ]) {
    const t = TOOLS.find((t) => t.name === name);
    assert.equal(t?.scope, 'mcp:write');
    assert.equal(t?.annotations?.readOnlyHint, false);
  }
});
