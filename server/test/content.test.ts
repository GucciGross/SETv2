import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import Fastify from 'fastify';
import { contentRoutes } from '../src/api/routes.js';
import { issueGrant, scopes } from '../src/api/access.js';
import { readSession } from '../src/auth/session.js';
import { verifyMcpToken } from '../src/mcp/oauth.js';
import { verifyToken } from '../src/lib/tokens.js';
import { changedLessons, previewSnapshot, snapshotSchema } from '../src/learning/editions.js';

test('editions preserve repeated lessons, notes, questions and stable JSONB ordering', () => {
  const id = randomUUID();
  const path = { title: 'Color lesson', description: null, items: [
    { pageId: id, note: 'Before drying' },
    { pageId: id, recall: { question: 'Which layer?', answer: 'The first.' } },
  ] };
  const pages = [{ id, title: 'Wash', markdown: 'Let it dry.' }];
  const { digest, snapshot } = previewSnapshot(path, pages);
  assert.equal(snapshot.lessons.length, 2);
  assert.equal(snapshot.lessons[0].note, path.items[0].note);
  assert.equal(snapshot.lessons[1].recall?.answer, 'The first.');
  const reordered = { lessons: snapshot.lessons.map(lesson => Object.fromEntries(Object.entries(lesson).reverse())),
    title: snapshot.title, description: snapshot.description };
  assert.deepEqual(changedLessons(snapshot, snapshotSchema.parse(reordered)), []);
  assert.equal(previewSnapshot(path, pages).digest, digest);
  path.items[0].note = 'After drying';
  const edited = previewSnapshot(path, pages);
  assert.notEqual(edited.digest, digest);
  assert.deepEqual(changedLessons(edited.snapshot, snapshot), [0]);
  path.items.pop();
  assert.deepEqual(changedLessons(previewSnapshot(path, pages).snapshot, edited.snapshot), [1]);
});

test('reviews refuse missing, unsupported or oversized text before publication', () => {
  const pageId = randomUUID();
  const path = { title: 'Class', description: '', items: [{ pageId }] };
  assert.throws(() => previewSnapshot(path, []), /1–40 available lessons/);
  for (const markdown of ['![asset](https://example.invalid/image)', '<b>unreviewed</b>', 'x'.repeat(200001)]) {
    assert.throws(() => previewSnapshot(path, [{ id: pageId, title: 'Class', markdown }]));
  }
});

test('grants cannot outlive their parent or act as sessions, assets or MCP tokens', () => {
  const userId = randomUUID(), spaceId = randomUUID(), expires = Math.floor(Date.now() / 1000) + 60;
  const viewer = { userId, spaceId, role: 'viewer', session: { userId, version: 2, sessionId: randomUUID(), expires } };
  const grant = issueGrant(viewer, { scopes: ['courses:read', 'progress:write'], resourceId: randomUUID() });
  assert.equal(Date.parse(grant.expiresAt), expires * 1000);
  assert.equal(readSession(grant.token), null);
  assert.equal(readSession(grant.token, true), null);
  assert.equal(verifyToken(grant.token), null);
  assert.equal(verifyMcpToken(grant.token), null);
  for (const scope of ['documents:write', 'courses:create', 'courses:publish', 'courses:assign', 'courses:impact', 'canvas:write'] as const) {
    assert.throws(() => issueGrant(viewer, { scopes: [scope] }), /does not allow/);
  }
});

test('OpenAPI declares the enforced scope and only bearer access on every content operation', async t => {
  const app = Fastify();
  t.after(() => app.close());
  await app.register(contentRoutes, { prefix: '/api/v1' });
  const manifest = (await app.inject('/api/v1/')).json();
  const spec = (await app.inject(manifest.openapi)).json();
  assert.equal(spec.info.version, manifest.version);
  assert.equal(manifest.agentGuide, '/SET-AGENT.md');
  assert.equal(spec.externalDocs.url, manifest.agentGuide);
  const current = spec.paths[manifest.currentProcedure.slice('/api/v1'.length)];
  assert.deepEqual(Object.keys(current), ['get']);
  assert.equal(current.get['x-set-scope'], 'courses:read');
  const response = current.get.responses[200].content['application/json'].schema.properties.procedure;
  assert.deepEqual(response.required.sort(), ['editionId', 'markdown', 'pageId', 'releaseId', 'title', 'url']);
  const covered = new Set<string>();
  for (const [path, operations] of Object.entries<Record<string, any>>(spec.paths)) {
    for (const [method, operation] of Object.entries(operations)) {
      assert.deepEqual(operation.security, [{ bearer: [] }]);
      assert.ok(operation.responses[200].content['application/json'].schema);
      covered.add(operation['x-set-scope']);
      const url = '/api/v1' + path.replace(/\{\w+\}/g, randomUUID()) + '?token=invalid';
      const response = await app.inject({ method: method.toUpperCase() as 'GET' | 'POST' | 'PUT' | 'PATCH', url });
      assert.equal(response.statusCode, 401, method + ' ' + path);
      assert.match(String(response.headers['cache-control']), /no-store/);
    }
  }
  assert.deepEqual(covered, new Set(['session', ...scopes]));
});
