// Local only. Run with Node 22 --experimental-strip-types.
import assert from 'node:assert/strict';
import { randomUUID as id } from 'node:crypto';
import { contentClient, SetError } from '../../../examples/content/set.mjs';
import {
  approvedEvidence,
  applyReviewedCard,
  previewPageCard,
  resumeIssues,
} from '../../../examples/content/connected.mts';

const port = Number(process.env.SET_TEST_PORT);
assert(process.env.SET_DISPOSABLE_TEST === '1' && Number.isInteger(port) && port > 1023 && port <= 65535);
const origin = 'http://127.0.0.1:' + port;
let token = '';
async function local(path: string, body?: unknown, method = body ? 'POST' : 'GET') {
  const response = await fetch(origin + '/api' + path, {
    method,
    redirect: 'error',
    headers: {
      ...(token && { authorization: 'Bearer ' + token }),
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  assert.ok(response.ok, method + ' ' + path + ' ' + response.status);
  return response.json();
}
assert.equal((await local('/ready')).ok, true);
token = (await local('/auth/register', { email: id() + '@example.test', password: id(), name: 'SDK tester' }))
  .token;
const space = (await local('/spaces')).spaces[0].id;
const root = '/spaces/' + space;
await local(root + '/settings', { settings: { surfaces: { canvas: true } } }, 'PATCH');
const { page } = await local('/pages', {
  spaceId: space,
  title: 'Seed journal',
  markdown: 'Six seeds germinated.',
});
const grant = await local('/v1' + root + '/grants', {
  scopes: ['tools:call'],
  toolNames: [
    'read_page',
    'read_canvas',
    'preview_canvas_patch',
    'apply_canvas_patch',
    'create_private_note',
    'read_private_note',
    'observation_source',
    'recall_observations',
    'retain_observation',
    'find_issue_sources',
    'create_issue',
    'read_issue',
    'update_issue',
    'sync_surface_changes',
  ],
});
const client = contentClient(origin, space, grant.token);
const capture = { requestId: id(), title: 'Personal research', markdown: 'Compare sprout counts this week.' };
const receipt = await client.tool('create_private_note', capture);
assert.deepEqual(await client.tool('create_private_note', capture), receipt);
await assert.rejects(
  client.tool('read_private_note', { noteId: receipt.noteId }),
  (e) => e instanceof SetError && e.status === 404,
);
const proposed = await previewPageCard(client, page.id, id(), 36, 78);
assert.equal(proposed.preview.changes[0].action, 'added');
assert.equal((await client.tool('read_canvas')).board.objects.length, 0);
const key = id();
const saved = await applyReviewedCard(client, proposed, key);
assert.deepEqual(await applyReviewedCard(client, proposed, key), saved);
assert.equal(saved.version, (await client.tool('read_canvas')).version);
console.log('PASS typed client capture with no read grant, reviewed page card and exact retries');

await assert.rejects(approvedEvidence(client, page.id, id(), page.markdown), /approved procedure/);
const source = await client.tool('observation_source', { sourceKind: 'page', sourceId: page.id });
assert.equal(source.releaseId, null);
// JavaScript clients may forward the null release of an ordinary page.
// @ts-expect-error This intentionally checks the runtime boundary.
await assert.rejects(approvedEvidence(client, page.id, source.releaseId, page.markdown), /approved procedure/);
const observation = await client.tool('retain_observation', {
  requestId: id(),
  scope: 'agent',
  sourceKind: 'page',
  sourceId: page.id,
  revision: source.revision,
  releaseId: source.releaseId,
  kind: 'observation',
  topic: 'Sprouts',
  statement: 'Six seeds germinated.',
  evidence: 'Six seeds germinated.',
});
const memory = await client.tool('recall_observations', {
  scope: 'agent',
  sourceId: page.id,
  sourceKind: 'page',
});
assert.equal(memory.observations[0].observationId, observation.observationId);
const [sourceRef] = (await client.tool('find_issue_sources', { sourceId: page.id })).sources;
const issue = await client.tool('create_issue', {
  requestId: id(),
  fields: { title: 'Check count', sources: [sourceRef.ref] },
});
const change = await client.tool('update_issue', {
  issueId: issue.issueId,
  requestId: id(),
  version: issue.version,
  changes: { priority: 'high' },
});
assert.deepEqual(change.changes, { priority: 'high' });
const ids = new Set<string>();
const cursor = await resumeIssues(client, undefined, async (events) => {
  for (const event of events) ids.add(event.eventId);
});
assert.deepEqual(ids, new Set([issue.eventId, change.eventId]));
await resumeIssues(client, cursor, async (events) => assert.equal(events.length, 0));
console.log('PASS typed memory, unapproved fallback refused, issue revision, exact events and reconnect');
