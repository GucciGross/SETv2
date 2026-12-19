import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test, type TestContext } from 'node:test';
import Fastify from 'fastify';
import { pool } from '../src/db.js';
import { signToken } from '../src/lib/tokens.js';
import { pageRoutes } from '../src/pages/routes.js';

const revisionOf = (text: string) => createHash('md5').update(text).digest('hex');
const original = '- [ ] Read notes';

async function fixture(t: TestContext) {
  const id = crypto.randomUUID(), spaceId = crypto.randomUUID(), userId = crypto.randomUUID();
  const page = { id, space_id: spaceId, markdown: original, is_template: false };
  const lesson = { pathId: crypto.randomUUID(), title: 'Training', index: 2, total: 3, assigned: true, done: false };
  const lessons = [lesson, { ...lesson, pathId: crypto.randomUUID(), assigned: false }, { ...lesson, index: 0, done: true }];
  const state = { role: 'editor', writes: 0, versions: 0, concurrentEdit: '', enabled: false, deleted: false, lessons, lessonReads: 0 };
  t.mock.method(pool, 'query', (async (sql: string, params: string[]) => {
    if (sql.includes('LEFT JOIN workspace_access')) return { rows: [{ role: state.role, overrides: {} }] };
    if (sql.startsWith('WITH targets(kind,id)')) return { rows: [] };
    if (sql.includes('FROM memberships')) {
      assert.deepEqual(params, [userId, spaceId]);
      return { rows: state.role ? [{ role: state.role }] : [] };
    }
    if (sql.includes('FROM share_links s JOIN pages p')) {
      assert.doesNotMatch(sql, /learning_paths|path_progress|lessons/);
      return { rows: [{ id, markdown: page.markdown }] };
    }
    if (sql.includes('UPDATE pages SET content')) {
      assert.equal(params[0], id);
      assert.equal(params[3], spaceId);
      if (params[4] !== null) {
        assert.match(sql, /deleted_at IS NULL AND NOT is_template AND markdown = \$5/);
        assert.equal(params[4], page.markdown);
        if (state.concurrentEdit) page.markdown = state.concurrentEdit;
        if (page.markdown !== params[4]) return { rows: [] };
      }
      assert.match(sql, /INSERT INTO page_versions/);
      if (page.markdown !== params[2]) state.versions++;
      state.writes++;
      page.markdown = params[2];
      return { rows: [{ id }] };
    }
    if (sql.includes('FROM pages')) {
      if (sql.includes('AND NOT is_template')) {
        assert.deepEqual(params, [id, spaceId]);
        if (page.is_template) return { rows: [] };
      }
      const revision = /md5\((?:p\.)?markdown\)/.test(sql) && !page.is_template ? revisionOf(page.markdown) : null;
      if (sql.includes('AS lessons')) {
        state.lessonReads++;
        assert.deepEqual(params, [id, spaceId, userId]);
        assert.match(sql, /p.id = \$1 AND p.space_id = \$2 AND p.deleted_at IS NULL/);
        assert.match(sql, /NOT p.is_template AND EXISTS/);
        assert.match(sql, /s.space_id = p.space_id AND s.data @> '{"surfaces":{"paths":true}}'/);
        assert.match(sql, /lp.space_id = p.space_id AND lp.items @>/);
        assert.match(sql, /step.item ->> 'pageId' = p.id::text/);
        assert.match(sql, /m.space_id = lp.space_id AND m.user_id = \$3/);
        assert.match(sql, /pp.path_id = lp.id AND pp.user_id = m.user_id AND pp.item_index = step.pos - 1/);
        assert.match(sql, /ORDER BY lesson.done, lesson.assigned DESC, lesson.title, lesson."pathId", lesson."index"/);
        assert.doesNotMatch(sql, /recall|lp\.\*|pp\.\*|DISTINCT|LIMIT/);
        const matches = state.enabled && !page.is_template && state.lessons.length ? state.lessons : null;
        return { rows: state.deleted ? [] : [{ ...page, revision, lessons: matches }] };
      }
      return { rows: [{ ...page, revision }] };
    }
    return { rows: [] };
  }) as any);
  const app = Fastify();
  t.after(() => app.close());
  await app.register(pageRoutes);
  const token = signToken({ id: userId, name: 'Editor', email: 'editor@example.invalid' });
  const request = { url: '/pages/' + id, headers: { authorization: 'Bearer ' + token } };
  const get = async () => (await app.inject(request)).json().page;
  const patch = (payload: object) => app.inject({ ...request, method: 'PATCH', payload });
  return { app, request, state, page, get, patch };
}

test('only authenticated page reads return the member’s repeated lesson positions', async t => {
  const { app, request, state, page, get, patch } = await fixture(t);
  state.enabled = true;
  assert.equal((await app.inject({ url: request.url })).statusCode, 401);
  state.role = '';
  assert.equal((await app.inject(request)).statusCode, 404);
  assert.equal(state.lessonReads, 0);
  for (const role of ['viewer', 'editor', 'owner']) {
    state.role = role;
    assert.deepEqual(await get(), { ...page, revision: revisionOf(original), lessons: state.lessons });
  }
  const saved = await patch({ markdown: 'Update', revision: revisionOf(original) });
  assert.equal(saved.statusCode, 200);
  assert.equal(saved.json().page.lessons, undefined);
  const shared = await app.inject({ url: '/share/synthetic-public-link' });
  assert.deepEqual(shared.json(), { page: { id: page.id, markdown: 'Update' } });
  assert.equal(state.lessonReads, 3);
});

test('disabled paths, templates and unrelated pages omit lesson data and deleted pages stay unavailable', async t => {
  const { state, page, get } = await fixture(t);
  assert.equal('lessons' in await get(), false);
  state.enabled = true;
  page.is_template = true;
  assert.equal('lessons' in await get(), false);
  page.is_template = false;
  state.deleted = true;
  assert.equal(await get(), null);
  state.deleted = false;
  state.lessons = [];
  assert.equal('lessons' in await get(), false);
});

test('Markdown autosaves require editor access and replay a lost reply without another write', async t => {
  const { state, get, patch } = await fixture(t);
  state.role = 'viewer';
  const { revision } = await get();
  assert.equal(revision, revisionOf(original));
  const edit = { markdown: '', revision };
  assert.equal((await patch(edit)).statusCode, 403);
  state.role = 'editor';
  const saved = await patch(edit);
  assert.equal(saved.statusCode, 200);
  assert.equal(saved.json().page.revision, revisionOf(''));
  assert.deepEqual((await patch(edit)).json(), saved.json());
  assert.equal((await patch({ ...edit, markdown: 'Outdated' })).statusCode, 409);
  assert.equal(state.writes, 1);
  assert.equal(state.versions, 1);
});

test('a concurrent checkbox edit wins, and an identical concurrent save counts as success', async t => {
  const { state, get, patch } = await fixture(t);
  const edit = { revision: (await get()).revision, markdown: 'Updated notes' };
  state.concurrentEdit = '- [x] Read notes';
  assert.equal((await patch(edit)).statusCode, 409);
  assert.equal((await get()).markdown, state.concurrentEdit);
  const retry = { revision: (await get()).revision, markdown: original };
  state.concurrentEdit = original;
  assert.equal((await patch(retry)).statusCode, 200);
  assert.equal(state.writes, 0);
});

test('invalid revision requests never fall back to unguarded writes, and templates still save', async t => {
  const { state, page, get, patch } = await fixture(t);
  const revision = (await get()).revision;
  assert.equal((await patch({ markdown: 'Update', revision: 'invalid' })).statusCode, 400);
  assert.equal((await patch({ markdown: 'Update', title: 'Rename', revision })).statusCode, 400);
  page.is_template = true;
  assert.equal((await get()).revision, null);
  assert.equal((await patch({ markdown: 'Update', revision })).statusCode, 404);
  assert.equal(state.writes, 0);
  assert.equal((await patch({ markdown: 'Template' })).statusCode, 200);
  assert.equal((await get()).markdown, 'Template');
});
