import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import Fastify from 'fastify';
import { pool } from '../src/db.js';
import { trainingSchema } from '../src/learning/import.js';
import { revisionRoutes } from '../src/learning/revision.js';
import { signToken } from '../src/lib/tokens.js';

const space = crypto.randomUUID(), path = crypto.randomUUID(), user = crypto.randomUUID();
const headers = { authorization: 'Bearer ' + signToken({ id: user, name: 'Editor', email: 'editor@example.invalid' }) };
const url = `/paths/${path}/revision-preview`;
const recall = { question: 'What goes first?', answer: 'Sort the cards.' };

async function fixture(t: TestContext) {
  const app = Fastify();
  t.after(() => app.close());
  await app.register(revisionRoutes);
  const state = { role: 'editor', enabled: true, reads: 0 };
  const steps: { id: string | null; title: string; markdown: string; item: { note?: string; recall?: typeof recall } }[] = [
    { id: crypto.randomUUID(), title: 'Prepare', markdown: 'Sort the cards.', item: { note: 'Pair up.', recall } },
    { id: crypto.randomUUID(), title: 'Finish', markdown: 'File the cards.', item: {} },
  ];
  const source = {
    title: 'Cards', titles: ['Cards'], description: 'A short guide', activities: false, comments: false, steps,
  };
  t.mock.method(pool, 'connect', (async () => assert.fail('Unexpected write transaction')) as any);
  t.mock.method(pool, 'query', (async (sql: string, params: string[]) => {
    assert.doesNotMatch(sql, /\b(?:INSERT|UPDATE|DELETE)\b/i);
    if (sql.startsWith('SELECT space_id FROM learning_paths')) {
      return { rows: [{ space_id: params[0] === path ? space : crypto.randomUUID() }] };
    }
    if (sql.includes('FROM memberships')) return { rows: params[0] === user && params[1] === space ? [{ role: state.role }] : [] };
    if (sql.includes('FROM settings')) {
      assert.deepEqual(params, [space]);
      return { rows: [{ data: { surfaces: { paths: state.enabled } } }] };
    }
    state.reads++;
    assert.deepEqual(params, [path, space]);
    assert.match(sql, /FROM learning_paths WHERE id = \$1 AND space_id = \$2/);
    assert.match(sql, /LEFT JOIN guidance_pages p ON p.space_id = lp.space_id/);
    assert.match(sql, /NOT p.superseded AND NOT p.is_template/);
    assert.match(sql, /managed.path_id=\$1/);
    assert.match(sql, /WITH ORDINALITY/);
    assert.match(sql, /ORDER BY pos/);
    return { rows: [source] };
  }) as any);
  return { app, state, source, preview: () => app.inject({ url, headers }) };
}

test('revision preview requires an editor in the owning space and enabled Learning Paths', async t => {
  const { app, state, preview } = await fixture(t);
  assert.equal((await app.inject({ url })).statusCode, 401);
  assert.equal((await app.inject({ url: url.replace(path, crypto.randomUUID()), headers })).statusCode, 404);
  state.role = 'viewer';
  assert.equal((await preview()).statusCode, 403);
  state.role = 'owner';
  state.enabled = false;
  assert.equal((await preview()).statusCode, 403);
  assert.equal(state.reads, 0);
  state.enabled = true;
  assert.equal((await preview()).statusCode, 200);
});

test('one read seeds an independent import draft with per-step notes, recall and omission warnings', async t => {
  const { state, source, preview } = await fixture(t);
  source.titles.push(' CARDS (Revision) ', 'Cards (revision 2)');
  source.activities = source.comments = true;
  source.steps[1].markdown = 'File the cards. See [[Prepare]].';
  source.steps.push({ ...source.steps[0], item: { note: 'Review alone.' } });
  const original = structuredClone(source);
  const { warnings, ...draft } = (await preview()).json();
  assert.deepEqual(draft, {
    title: 'Cards (revision 3)', description: source.description,
    lessons: [
      { title: 'Prepare', markdown: 'Sort the cards.', note: 'Pair up.', recall },
      { title: 'Finish', markdown: 'File the cards. See [[Prepare]].' },
      { title: 'Prepare', markdown: 'Sort the cards.', note: 'Review alone.' },
    ],
  });
  assert.ok(trainingSchema.safeParse({ ...draft, requestId: crypto.randomUUID() }).success);
  for (const pattern of [/wiki links/i, /H5P/, /comments/i, /separate lesson page/]) assert.match(warnings.join(' '), pattern);
  assert.deepEqual(source, original);
  assert.equal(state.reads, 1);
});

test('long names keep the revision suffix and simple lessons have no warnings', async t => {
  const { source, preview } = await fixture(t);
  source.title = 'A'.repeat(148) + '𝟙' + 'B'.repeat(10);
  const draft = (await preview()).json();
  assert.equal(draft.title, 'A'.repeat(148) + ' (revision)');
  assert.deepEqual(draft.warnings, []);
});

test('missing steps, invalid prompts, unsupported content and oversized drafts cannot silently lose lessons', async t => {
  const { source, preview } = await fixture(t);
  const [first, second] = source.steps;
  source.steps = [first, { ...second, id: null }];
  const missing = await preview();
  assert.equal(missing.statusCode, 409);
  assert.match(missing.json().error, /Lesson 2/);
  assert.doesNotMatch(missing.body, /Sort the cards/);
  for (const markdown of ['![Map](floor.png)', '// checkpoint: Sample', '   ']) {
    source.steps = [first, { ...second, markdown }];
    const result = await preview();
    assert.equal(result.statusCode, 400);
    assert.match(result.json().error, /Lesson 2/);
  }
  source.steps = [{ ...first, item: { recall: { ...recall, answer: '' } } }];
  assert.equal((await preview()).statusCode, 400);
  source.steps = [first, { ...second, markdown: 'x'.repeat(200_000) }];
  assert.equal((await preview()).statusCode, 400);
  source.steps = Array(41).fill(first);
  assert.equal((await preview()).statusCode, 400);
  source.steps = [];
  assert.equal((await preview()).statusCode, 400);
});
