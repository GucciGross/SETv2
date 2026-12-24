import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import multipart from '@fastify/multipart';
import Fastify from 'fastify';
import { pool } from '../src/db.js';
import { trainingRoutes } from '../src/learning/import.js';
import { signToken } from '../src/lib/tokens.js';
import { docToMd } from '../src/lib/markdown.js';

const spaceId = crypto.randomUUID(), userId = crypto.randomUUID(), requestId = crypto.randomUUID();
const headers = { authorization: 'Bearer ' + signToken({ id: userId, name: 'Editor', email: 'editor@example.invalid' }) };
const base = '/spaces/' + spaceId + '/training/';
const checklist = '- [ ] Sort cards\n- [x] Count cards';
const draft = {
  requestId, title: 'Cards',
  lessons: [
    { title: 'Prepare', markdown: checklist + '\n\nContinue to [[Finish]].', note: 'Work in pairs.' },
    { title: 'Finish', markdown: 'File cards.', recall: { question: 'What comes last?', answer: 'Filing.' } },
  ],
};

async function fixture(t: TestContext) {
  const app = Fastify();
  t.after(() => app.close());
  await app.register(multipart);
  await app.register(trainingRoutes);
  const state = { role: 'editor', enabled: true, activities: 0 };
  t.mock.method(pool, 'query', (async (sql: string, params: unknown[]) => {
    if (sql.includes('FROM memberships')) {
      return { rows: params[0] === userId && params[1] === spaceId ? [{ role: state.role }] : [] };
    }
    if (sql.includes('FROM settings')) {
      assert.deepEqual(params, [spaceId]);
      return { rows: [{ data: { surfaces: { paths: state.enabled } } }] };
    }
    assert.match(sql, /INSERT INTO activities/);
    assert.deepEqual(params.slice(0, 3), [spaceId, userId, 'training_imported']);
    state.activities++;
    return { rows: [] };
  }) as any);
  const connect = t.mock.method(pool, 'connect', (async () => assert.fail('Unexpected database write')) as any);
  const save = (payload: object = draft) => app.inject({ method: 'POST', url: base + 'import', headers, payload });
  const preview = (...files: (string | { filename: string; text: string })[]) => {
    const boundary = 'set-training-boundary';
    const payload = files.map(file => {
      const { filename, text } = typeof file === 'string' ? { filename: 'Cards.md', text: file } : file;
      return '--' + boundary + '\r\nContent-Disposition: form-data; name="file"; filename="' + filename +
        '"\r\nContent-Type: application/octet-stream\r\n\r\n' + text + '\r\n';
    }).join('') + '--' + boundary + '--\r\n';
    return app.inject({ method: 'POST', url: base + 'preview', payload,
      headers: { ...headers, 'content-type': 'multipart/form-data; boundary=' + boundary } });
  };
  return { app, state, connect, save, preview };
}

test('both training endpoints gate membership, edit rights and Learning Paths before reading content', async t => {
  const { app, state, connect } = await fixture(t);
  for (const endpoint of ['preview', 'import']) {
    const request = { method: 'POST' as const, url: base + endpoint, payload: {} };
    assert.equal((await app.inject(request)).statusCode, 401);
    const url = request.url.replace(spaceId, crypto.randomUUID());
    assert.equal((await app.inject({ ...request, url, headers })).statusCode, 404);
    state.enabled = true;
    state.role = 'viewer';
    assert.equal((await app.inject({ ...request, headers })).statusCode, 403);
    state.role = 'editor';
    state.enabled = false;
    assert.equal((await app.inject({ ...request, headers })).statusCode, 403);
  }
  assert.equal(connect.mock.callCount(), 0);
});

test('preview accepts one multipart document and validates edited lesson text again before writing', async t => {
  const { preview, save, connect } = await fixture(t);
  const result = await preview('# Cards\n## Prepare\n' + checklist + '\n## Finish\nFile cards.');
  assert.equal(result.statusCode, 200);
  assert.deepEqual(result.json(), {
    title: 'Cards', lessons: [{ title: 'Prepare', markdown: checklist }, { title: 'Finish', markdown: 'File cards.' }], warnings: [],
  });
  assert.equal((await preview('One', 'Two')).statusCode, 400);
  assert.equal((await preview('x'.repeat(10 * 1024 * 1024 + 1))).statusCode, 413);
  const unsafe = '![Image](https://example.invalid/file)';
  assert.equal((await preview(unsafe)).statusCode, 400);
  const invalid = await save({ ...draft, lessons: [draft.lessons[0], { title: 'Finish', markdown: unsafe }] });
  assert.equal(invalid.statusCode, 400);
  assert.match(invalid.json().error, /Lesson 2/);
  for (const change of [
    { requestId: 'invalid' }, { title: ' ' }, { assignees: [userId] }, { lessons: [] },
    { lessons: [{ ...draft.lessons[0], pageId: crypto.randomUUID() }] },
    { lessons: [{ ...draft.lessons[1], recall: { question: 'Missing answer' } }] },
    { lessons: draft.lessons.map(lesson => ({ ...lesson, markdown: 'x'.repeat(100_001) })) },
  ]) assert.equal((await save({ ...draft, ...change })).statusCode, 400);
  assert.equal(connect.mock.callCount(), 0);
});

test('TSV preview rejects a later row with an incomplete question without exposing text or writing pages', async t => {
  const { preview, state, connect } = await fixture(t);
  const file = { filename: 'Cards.tsv', text: 'Lesson title\tLesson text\tQuestion\tAnswer\nA\tRead\t\t\nB\tCount\tHow many?\t' };
  const result = await preview(file);
  assert.equal(result.statusCode, 400);
  assert.match(result.json().error, /Row 3.*Answer/);
  assert.doesNotMatch(result.body, /How many/);
  state.role = 'viewer';
  assert.equal((await preview(file)).statusCode, 403);
  assert.equal(connect.mock.callCount(), 0);
});

test('a failed path insert rolls back the page writes and releases the connection', async t => {
  const { connect, save, state } = await fixture(t);
  const steps: string[] = [];
  connect.mock.mockImplementation(async () => ({
    async query(sql: string) {
      if (sql.includes("set_config('set.writer'")) { steps.push('writer'); return; }
      if (sql.includes('INSERT INTO training_imports')) return { rowCount: 1 };
      if (sql.includes('UPDATE training_drafts')) { steps.push('consume'); return { rowCount: 1 }; }
      if (sql.includes('INSERT INTO pages')) {
        steps.push('page');
        return { rows: [{ id: crypto.randomUUID() }] };
      }
      if (sql.includes('INSERT INTO learning_paths')) {
        steps.push('path');
        throw new Error('Simulated database interruption');
      }
      steps.push(sql);
    },
    release() { steps.push('release'); },
  }));
  assert.equal((await save({ ...draft, draftVersion: 2, lessons: [draft.lessons[1]] })).statusCode, 500);
  assert.deepEqual(steps, ['BEGIN', 'writer', 'consume', 'page', 'path', 'ROLLBACK', 'release']);
  assert.equal(state.activities, 0);
});

test('publish rejects a newer draft or a saved draft opened without a version before any pages are created', async t => {
  const { connect, save, state } = await fixture(t);
  const rollbacks: string[] = [];
  connect.mock.mockImplementation(async () => ({
    async query(sql: string, args: unknown[]) {
      if (sql === 'BEGIN') return;
      if (sql.includes("set_config('set.writer'")) return;
      if (sql === 'ROLLBACK') { rollbacks.push(sql); return; }
      if (sql.includes('INSERT INTO training_imports')) return { rowCount: 1 };
      if (sql.includes('UPDATE training_drafts')) {
        assert.deepEqual(args, [spaceId, userId, requestId, 2]);
        assert.match(sql, /version = \$4 AND content IS NOT NULL/);
      } else {
        assert.match(sql, /INSERT INTO training_drafts/);
        assert.deepEqual(args, [spaceId, userId, requestId]);
      }
      return { rowCount: 0 };
    },
    release() {},
  }));
  assert.equal((await save({ ...draft, draftVersion: 2 })).statusCode, 409);
  assert.equal((await save()).statusCode, 409);
  assert.equal(rollbacks.length, 2);
  assert.equal(state.activities, 0);
});

test('a CSV preview publishes and replays one ordered import with checklists, forward links, notes and recall intact', async t => {
  const { connect, preview, save, state } = await fixture(t);
  const result = await preview({
    filename: 'Cards.csv',
    text: '\ufeffLesson title,Lesson text,Lesson note,Question,Answer\r\n' +
      'Prepare,"' + checklist + '\n\nContinue to [[Finish]].",Work in pairs.,,\r\nFinish,File cards.,,What comes last?,Filing.',
  });
  assert.equal(result.statusCode, 200);
  const { title, lessons } = result.json();
  assert.deepEqual({ requestId, title, lessons }, draft);
  assert.equal(connect.mock.callCount(), 0);
  const pages: { id: string; title: string; markdown: string; content: string }[] = [];
  const links: string[][] = [];
  let hash = '', commits = 0, paths = 0, releases = 0;
  const path = { id: crypto.randomUUID(), items: [] };
  connect.mock.mockImplementation(async () => ({
    async query(sql: string, params: string[]) {
      if (sql === 'BEGIN') return;
      if (sql.includes("set_config('set.writer'")) {
        const writer = JSON.parse(params[0]);
        assert.deepEqual([writer.user, writer.key], [userId, requestId]);
        return;
      }
      if (sql === 'COMMIT') { commits++; return; }
      if (sql.startsWith('INSERT INTO training_imports')) {
        assert.match(sql, /ON CONFLICT DO NOTHING/);
        assert.deepEqual(params.slice(0, 3), [spaceId, userId, requestId]);
        if (hash) return { rowCount: 0 };
        hash = params[3];
        assert.match(hash, /^[0-9a-f]{64}$/);
        return { rowCount: 1 };
      }
      if (sql.includes('FROM training_imports')) {
        assert.deepEqual(params.slice(0, 3), [spaceId, userId, requestId]);
        assert.match(sql, /ti\.body_hash = \$4/);
        return { rows: params[3] === hash ? [path] : [] };
      }
      if (sql.startsWith('INSERT INTO training_drafts')) {
        assert.deepEqual(params, [spaceId, userId, requestId]);
        assert.match(sql, /ON CONFLICT DO NOTHING/);
        return { rowCount: 1 };
      }
      if (sql.startsWith('INSERT INTO pages')) {
        assert.deepEqual([params[0], params[4]], [spaceId, userId]);
        const id = crypto.randomUUID();
        pages.push({ id, title: params[1], markdown: params[2], content: params[3] });
        return { rows: [{ id }] };
      }
      if (sql.startsWith('DELETE FROM links')) return { rows: [] };
      if (sql.includes('FROM pages')) return { rows: pages };
      if (sql.startsWith('INSERT INTO links')) { links.push(params); return { rows: [] }; }
      if (sql.startsWith('INSERT INTO learning_paths')) {
        assert.deepEqual(params.slice(0, 3), [spaceId, 'Cards', '']);
        path.items = JSON.parse(params[3]);
        paths++;
        return { rows: [path] };
      }
      assert.match(sql, /UPDATE training_imports/);
      assert.deepEqual(params, [spaceId, userId, requestId, path.id]);
    },
    release() { releases++; },
  }));
  const saved = await save({ requestId, title, lessons });
  assert.equal(saved.statusCode, 200, saved.body);
  assert.deepEqual((await save()).json(), saved.json());
  assert.equal((await save({ ...draft, title: 'Changed' })).statusCode, 409);
  assert.deepEqual([commits, releases, paths, pages.length, state.activities], [3, 3, 1, 2, 1]);
  assert.deepEqual(pages.map(page => page.markdown), draft.lessons.map(lesson => lesson.markdown));
  assert.equal(docToMd(JSON.parse(pages[0].content)), draft.lessons[0].markdown);
  assert.deepEqual(links, [[spaceId, pages[0].id, pages[1].id, 'Finish']]);
  assert.deepEqual(saved.json().path.items, [
    { pageId: pages[0].id, note: draft.lessons[0].note }, { pageId: pages[1].id, recall: draft.lessons[1].recall },
  ]);
});
