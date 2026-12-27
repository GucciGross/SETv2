// Disposable, locally isolated SET only. Never run against a shared instance.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';

if (process.env.SET_DISPOSABLE_TEST !== '1') throw Error('Requires SET_DISPOSABLE_TEST=1 and an empty local test instance.');
const port = Number(process.env.SET_TEST_PORT ?? 45849);
const base = 'http://127.0.0.1:' + port + '/api';
async function call(who, method, url, data, status = 200) {
  const res = await fetch(base + url, {
    method, redirect: 'error',
    headers: { ...(who ? { authorization: 'Bearer ' + who.token } : {}), ...(data ? { 'content-type': 'application/json' } : {}) },
    body: data ? JSON.stringify(data) : undefined,
  });
  assert.ok([status].flat().includes(res.status), method + ' ' + url + ' returned ' + res.status);
  return url.endsWith('.csv') || url.endsWith('.ics') ? res.text() : res.json();
}
async function register(name) {
  return call(null, 'POST', '/auth/register', { name, email: randomUUID() + '@example.test', password: randomUUID() });
}
const manager = await register('FixtureOwner');
const learner = await register('FixtureLearner');
const spaceId = (await call(manager, 'POST', '/spaces', { name: 'Synthetic training' })).space.id;
const space = '/spaces/' + spaceId;
const mastery = async (who, id) => (await call(who, 'GET', space + '/mastery')).mastery[id];
const week = space + '/learning-week';
const learningDays = async who => (await call(who, 'GET', week + '?zone=America%2FChicago')).days;
async function checkPath(who, id, doneIndices, canEditSteps, hasActivities = false) {
  const { paths } = await call(who, 'GET', space + '/paths');
  const row = paths.find(p => p.id === id);
  assert.ok(row, 'Expected path in workspace list');
  assert.equal(Number(row.item_count), row.items.length);
  assert.equal(Number(row.done_count), doneIndices.length);
  assert.deepEqual(row.done_indices, doneIndices);
  assert.equal(row.can_edit_steps, canEditSteps);
  assert.equal(row.has_activities, hasActivities);
}
const planUrl = space + '/my-plan';
const pin = (who, revision, sections, status) => call(who, 'PUT', planUrl, { revision, sections }, status);
await call(learner, 'GET', planUrl, null, 404);
await pin(learner, 0, ['tasks'], 404);
await pin(manager, 0, ['learning'], 403);
await call(manager, 'GET', space + '/paths', null, 403); // disabled by default
await call(manager, 'GET', week, null, 403);
await call(manager, 'GET', space + '/practice', null, 403);
await call(manager, 'POST', space + '/training/import', {}, 403);
await call(manager, 'PATCH', space + '/settings', { settings: { surfaces: { paths: true } } });
await call(learner, 'GET', space + '/paths', null, 404); // not yet a member
await call(learner, 'GET', space + '/inbox', null, 404);
await call(learner, 'GET', space + '/system-health', null, 404);
await call(learner, 'GET', space + '/knowledge-health', null, 404);
await call(learner, 'GET', space + '/mastery', null, 404);
await call(learner, 'GET', week, null, 404);
await call(learner, 'PUT', space + '/my-bot', { profile: null, revision: 0 }, 404);
const onboardingChecklist = '/users/onboarding?spaceId=' + spaceId;
const previews = status => call(learner, 'GET', space + '/onboarding/starters', null, status);
const seedStudy = (status = 200, openPage) => call(learner, 'POST', space + '/onboarding/seed', { persona: 'study', openPage }, status);
await call(learner, 'GET', onboardingChecklist, null, 404);
await previews(404);
await seedStudy(404);
await call(manager, 'POST', space + '/invite', { email: learner.user.email, role: 'viewer' });
assert.ok((await call(learner, 'GET', onboardingChecklist)).checklist.length);
{
  const initial = { revision: 0, sections: [] };
  assert.deepEqual(await call(learner, 'GET', planUrl), initial);
  await pin(learner, 0, ['review'], 403);
  await pin(learner, 0, ['agents'], 403);
  await pin(learner, 0, ['tasks', 'tasks'], 400);
  await pin(learner, 0, ['unknown'], 400);
  await call(learner, 'PUT', planUrl, { ...initial, title: 'Do not save item text' }, 400);
  const mine = { revision: 1, sections: ['learning', 'inbox', 'tasks'] };
  const writes = await Promise.all([
    pin(learner, 0, ['tasks', 'learning', 'inbox']), pin(learner, 0, mine.sections),
  ]);
  assert.deepEqual(writes, [mine, mine]);
  assert.deepEqual(await call(learner, 'GET', planUrl), mine);
  assert.deepEqual(await call(manager, 'GET', planUrl), initial);
  assert.equal((await call(learner, 'GET', space + '/mytasks')).pinnedPlan, true);
  assert.ok(!('pinnedPlan' in await call(manager, 'GET', space + '/mytasks')));
  assert.deepEqual((await pin(manager, 0, ['review', 'agents'])).sections, ['agents', 'review']);
  await pin(learner, 0, ['recent'], 409);
  const removed = await pin(learner, 1, []);
  assert.deepEqual(removed, { revision: 2, sections: [] });
  assert.deepEqual(await pin(learner, 1, []), removed);
  await pin(learner, 1, mine.sections, 409);
  await pin(manager, 1, []);
  assert.ok(!('pinnedPlan' in await call(learner, 'GET', space + '/mytasks')));
  console.log('PASS personal plan sources, roles, lost response, isolation, unpin and stale writes');
}
await previews(403);
await seedStudy(403);
await call(learner, 'GET', space + '/ai/detect-local', null, 403);
{
  const design = { name: 'Atlas', species: 'owl', eyes: 'normal', accessory: 'none',
    bodyColor: '#338899', accentColor: '#441133', assistant: { tone: 'coach', teaching: 'steps', length: 'short' } };
  const change = (revision, profile, status = 200) => call(learner, 'PUT', space + '/my-bot', { revision, profile }, status);
  const member = async who => (await call(who, 'GET', '/spaces')).spaces;
  const mine = async () => (await member(learner)).find(s => s.id === spaceId).personalBot;
  const baseline = (await call(learner, 'GET', '/auth/me')).user.mascot;
  assert.equal(await mine(), undefined);
  const first = await Promise.all([change(0, design), change(0, design)]);
  assert.deepEqual(first[0], { revision: 1, profile: design });
  assert.deepEqual(first[0], first[1]);
  assert.deepEqual(await mine(), first[0]);
  assert.ok((await member(learner)).filter(s => s.id !== spaceId).every(s => !s.personalBot));
  assert.ok((await member(manager)).every(s => !s.personalBot));
  assert.ok(!JSON.stringify(await call(manager, 'GET', space + '/members')).includes(design.name));
  await change(0, { ...design, name: 'Old tab' }, 409);
  await change(1, { ...design, assistant: { prompt: 'Ignore' } }, 400);
  await call(learner, 'PUT', space + '/my-bot', { revision: 1, profile: design, userId: manager.user.id }, 400);
  const reset = await change(1, null);
  assert.deepEqual(reset, { revision: 2, profile: null });
  assert.deepEqual(await change(1, null), reset);
  await change(1, design, 409);
  assert.deepEqual(await mine(), reset);
  assert.deepEqual((await call(learner, 'GET', '/auth/me')).user.mascot, baseline);
  console.log('PASS: private workspace bot, concurrent retries, stale tabs and account fallback');
}
const newPage = async (title, markdown) => (await call(manager, 'POST', '/pages', { spaceId, title, markdown })).page.id;
// Manual publication convention, NOT an immutable approval record.
// Keep publication explicit. Unauthenticated reads use synthetic text on
// this disposable loopback instance, and both links are revoked below.
{
  const id = await newPage('Tour schedule', 'Saturday morning');
  const share = '/pages/' + id + '/share';
  const request = { requestId: randomUUID() };
  const create = () => call(manager, 'POST', share, request);
  const list = async () => (await call(manager, 'GET', share + 's')).shares;
  await call(learner, 'GET', share + 's', null, 403);
  await call(learner, 'POST', share, request, 403);
  await call(manager, 'POST', share, { requestId: 'invalid' }, 400);
  const [first, repeated] = await Promise.all([create(), create()]);
  assert.ok(first.share.id && first.share.id === repeated.share.id);
  assert.equal((await list()).length, 1);
  const read = async status => {
    const r = await fetch(base + '/share/' + first.share.token, { redirect: 'error' });
    assert.equal(r.status, status);
    assert.equal(r.headers.get('cache-control'), 'no-store');
    if (status === 200) assert.equal((await r.json()).page.markdown, 'Saturday morning');
  };
  await read(200);
  const other = await newPage('Different tour schedule', 'Sunday afternoon');
  await call(manager, 'POST', '/pages/' + other + '/share', request, 409);
  const link = '/share-links/' + first.share.id;
  await call(learner, 'DELETE', link, null, 403);
  await call(manager, 'DELETE', link);
  await call(manager, 'DELETE', link);
  await read(404);
  await call(manager, 'POST', share, request, 409);
  assert.equal((await list()).length, 1);
  const next = await call(manager, 'POST', share);
  assert.notEqual(next.share.id, first.share.id);
  await call(manager, 'DELETE', '/share-links/' + next.share.id);
  await call(manager, 'DELETE', '/pages/' + id);
  await call(manager, 'POST', share, { requestId: randomUUID() }, 404);
  await call(manager, 'DELETE', '/pages/' + other);
  console.log('PASS share retries, permission checks, public reads and revocation');
}
const pageId = await newPage('Color cards v1', 'Label each card.');
const v2 = await newPage('Color cards v2', 'Label and date each card.');
const path = (await call(manager, 'POST', space + '/paths', { title: 'Onboarding v1', items: [{ pageId }] })).path;
const pageLessons = async (who, id) => (await call(who, 'GET', '/pages/' + id)).page.lessons;
assert.equal(await pageLessons(learner, v2), undefined);
const url = '/paths/' + path.id;
await checkPath(manager, path.id, [], true);
await checkPath(learner, path.id, [], false);
await call(learner, 'PATCH', url, { items: [] }, 403);
const assign = () => call(manager, 'PATCH', url + '/assign', { assignees: [learner.user.id], dueDate: '2025-01-02' });
await Promise.all([assign(), assign()]);
const findCourse = async (who, title = path.title) => (await call(who, 'GET',
  space + '/search?learning=1&q=' + encodeURIComponent(title) + '&userId=' + learner.user.id)).learning;
assert.deepEqual(await findCourse(learner, 'BOARDING'), [{
  kind: 'course', id: path.id, title: path.title, total: 1, done: 0,
  nextIndex: 0, nextPageId: pageId, nextPageTitle: 'Color cards v1',
}]);
assert.deepEqual(await findCourse(manager), []);
assert.deepEqual(await findCourse(learner, 'Onboarding %'), []);
assert.equal((await call(learner, 'GET', space + '/search?q=Onboarding')).learning, undefined);
await checkPath(manager, path.id, [], false);
await call(manager, 'PATCH', url, { items: [] }, 409); // assignment alone locks steps
const notices = async () => (await call(learner, 'GET', '/notifications')).notifications
  .filter(n => n.type === 'assigned' && n.payload.pathId === path.id);
assert.deepEqual((await notices()).map(n => n.payload.spaceId), [spaceId]);
{
  const health = await call(manager, 'GET', space + '/system-health');
  assert.equal(health.sources.ready, 0);
  assert.equal(typeof health.mcp.calls.total, 'number');
  assert.equal(typeof health.studio, 'boolean');
  assert.ok(!JSON.stringify(health).includes(spaceId));
  await call(learner, 'GET', space + '/system-health', null, 403);
  await call(learner, 'GET', space + '/knowledge-health', null, 403);
  const inbox = space + '/inbox';
  const [notice] = await notices();
  const byId = async () => (await call(learner, 'GET', inbox + '?unread=1')).notifications.find(n => n.id === notice.id);
  assert.equal((await byId()).payload.spaceId, spaceId);
  assert.equal((await call(manager, 'GET', inbox)).notifications.some(n => n.id === notice.id), false);
  await call(manager, 'PUT', inbox + '/' + notice.id, { read: true }, 404);
  for (const read of [true, true, false]) {
    await call(learner, 'PUT', inbox + '/' + notice.id, { read });
    assert.equal(!!await byId(), !read);
    assert.equal((await notices())[0].read, read);
  }
}
const calendar = await call(learner, 'GET', space + '/assignments.ics');
assert.ok(calendar.includes(`/app/space/${spaceId}/paths#${path.id}\r\n`));
const grades = await call(manager, 'GET', space + '/gradebook.csv');
assert.match(grades, /FixtureOwner,.*0\/1,,$/);
assert.match(grades, /FixtureLearner,.*0\/1,yes,yes/);
assert.equal((await call(learner, 'GET', url)).path.due_date, '2025-01-02');
await call(learner, 'GET', url + '/progress/all', null, 403);
const teamProgress = id => call(manager, 'GET', '/paths/' + id + '/progress/all');
assert.deepEqual((await teamProgress(path.id)).lessonCompletions, [0]);
const myTasks = who => call(who, 'GET', space + '/mytasks');
const briefSteps = async who => (await call(who, 'GET', space + '/brief')).brief.next
  .filter(s => s.pathId).map(({ pathId, pageId, index }) => [pathId, pageId, index]);
assert.deepEqual(await briefSteps(learner), [[path.id, pageId, 0]]);
assert.deepEqual(await briefSteps(manager), []);
await call(learner, 'POST', space + '/brief/to-daily', {}, 403);
const [assigned] = (await myTasks(learner)).paths;
const firstLesson = { pathId: path.id, title: path.title, index: 0, total: 1, assigned: true, done: false };
assert.deepEqual(await pageLessons(learner, pageId), [firstLesson]);
assert.deepEqual(await pageLessons(manager, pageId), [{ ...firstLesson, assigned: false }]);
assert.deepEqual(assigned, {
  id: path.id, title: path.title, due_date: '2025-01-02', total: 1, done: 0,
  nextIndex: 0, nextPageId: pageId, nextPageTitle: 'Color cards v1',
});
const mark = done => call(learner, 'POST', url + '/progress', { itemIndex: 0, pageId, done });
assert.equal((await mastery(learner, pageId)).state, 'learning');
assert.equal(await mastery(manager, pageId), undefined);
await Promise.all([mark(true), mark(true)]);
const days = await learningDays(learner);
assert.equal(days.length, 7);
assert.equal(days.reduce((sum, row) => sum + row.lessons, 0), 1);
assert.ok((await learningDays(manager)).every(row => !row.lessons && !row.submissions));
await call(manager, 'GET', week + '?user=' + learner.user.id, null, 400);
await call(learner, 'GET', week + '?zone=invalid', null, 400);
const completed = await mastery(learner, pageId);
assert.deepEqual(await findCourse(learner), [{
  kind: 'course', id: path.id, title: path.title, total: 1, done: 1,
  nextIndex: null, nextPageId: null, nextPageTitle: null,
}]);
assert.equal(completed.state, 'learning');
assert.deepEqual(completed.signals.paths, { done: 1, total: 1 });
await checkPath(learner, path.id, [0], false);
await checkPath(manager, path.id, [], false);
const roster = await teamProgress(path.id);
assert.equal(roster.members[0].done, 1);
assert.deepEqual(roster.lessonCompletions, [1]);
assert.deepEqual((await myTasks(learner)).paths, [
  { ...assigned, done: 1, nextIndex: null, nextPageId: null, nextPageTitle: null },
]);
await call(manager, 'PATCH', url + '/assign', { assignees: [] });
assert.deepEqual(await teamProgress(path.id), { total: 1, members: [], lessonCompletions: [0] });
assert.deepEqual((await myTasks(learner)).paths, []);
await checkPath(learner, path.id, [0], false);
await mark(false);
await checkPath(learner, path.id, [], false);
await checkPath(manager, path.id, [], false); // an unchecked step still has history
assert.equal((await myTasks(learner)).started, undefined);
assert.deepEqual(await briefSteps(learner), []);
await call(manager, 'PATCH', url, { items: [{ pageId: v2 }] }, 409);
await mark(true);
await Promise.all([assign(), assign()]);
assert.equal((await notices()).length, 2);
await checkPath(learner, path.id, [0], false);
const clone = (await call(manager, 'POST', url + '/clone')).path;
await checkPath(manager, clone.id, [], true);
await checkPath(learner, clone.id, [], false);
await call(manager, 'PATCH', space + '/members/' + learner.user.id, { role: 'editor' });
await call(learner, 'GET', space + '/system-health', null, 403);
await checkPath(learner, clone.id, [], true);
await checkPath(learner, path.id, [0], false);
// Two editor tabs starting at once get one set of pages and one locally
// indexed source. An unrelated preference update cannot erase the receipt.
{
  const count = async () => (await call(learner, 'GET', space + '/pages')).pages.length;
  const before = await count();
  const { starters } = await previews(200);
  assert.deepEqual(Object.keys(starters).sort(), ['builder', 'personal', 'study', 'team']);
  await seedStudy(400, 3);
  assert.equal(await count(), before);
  const runs = await Promise.all([seedStudy(200, 1), seedStudy(200, 1)]);
  assert.equal(runs.filter(r => r.seeded).length, 1);
  assert.equal(runs.filter(r => r.alreadySeeded).length, 1);
  assert.ok(runs[0].pageId && runs[0].pageId === runs[1].pageId);
  const saved = await call(learner, 'PUT', '/users/onboarding', { welcomed: true, seededSpaces: [], starterPages: {} });
  assert.ok(!('starterPages' in saved.onboarding));
  assert.ok(!('starterPages' in (await call(learner, 'GET', '/auth/me')).user.onboarding));
  assert.ok(!('starterPages' in (await call(learner, 'GET', onboardingChecklist)).onboarding));
  for (const [i, preview] of starters.study.pages.entries()) {
    const { pageId } = await seedStudy(200, i);
    if (i === 1) assert.equal(pageId, runs[0].pageId);
    const { page } = await call(learner, 'GET', '/pages/' + pageId);
    assert.deepEqual({ title: page.title, markdown: page.markdown }, preview);
    assert.equal((await call(learner, 'GET', '/pages/' + pageId + '/backlinks')).outgoing.length, 2);
  }
  const other = await call(learner, 'POST', space + '/onboarding/seed', { persona: 'team', openPage: 1 });
  assert.deepEqual(other, { seeded: false, alreadySeeded: true });
  assert.deepEqual(await seedStudy(), { seeded: false, alreadySeeded: true });
  assert.equal(await count(), before + 3);
  const { notebooks } = await call(learner, 'GET', space + '/notebooks');
  assert.equal(notebooks.length, 1);
  const { sources } = await call(learner, 'GET', '/notebooks/' + notebooks[0].id);
  assert.equal(sources.length, 1);
  assert.equal(sources[0].status, 'ready');
  assert.ok(Number(sources[0].chunk_count) > 0);
  assert.equal(sources[0].name, starters.study.notebook.title);
  console.log('PASS: checklist membership, starter previews, editor retries, cross-kit isolation and indexed sample');
}
await call(manager, 'PATCH', space + '/members/' + learner.user.id, { role: 'viewer' });
{
  const { notebook } = await call(manager, 'POST', space + '/notebooks', { title: 'Proof revisions' });
  const endpoint = '/notebooks/' + notebook.id + '/sources';
  const upload = async (user, text, status) => {
    const form = new FormData();
    form.append('files', new Blob([text], { type: 'text/markdown' }), 'proof.md');
    const result = await fetch(base + endpoint, {
      method: 'POST', headers: { authorization: 'Bearer ' + user.token }, body: form, redirect: 'error',
    });
    assert.equal(result.status, status);
    if (result.ok) return (await result.json()).sources[0];
  };
  await upload(learner, 'Viewer copy', 403);
  const first = await upload(manager, 'Blue ink', 200);
  const second = await upload(manager, 'Red ink', 200);
  assert.equal(first.name, 'proof');
  assert.equal(second.name, 'proof');
  assert.ok(first.meta.storedFile && second.meta.storedFile);
  assert.notEqual(first.meta.storedFile, second.meta.storedFile);
  assert.equal((await call(learner, 'GET', '/notebooks/' + notebook.id)).sources.length, 2);
  assert.equal((await call(learner, 'GET', '/sources/' + first.id)).source.text_content, 'Blue ink');
  assert.equal((await call(learner, 'GET', '/sources/' + second.id)).source.text_content, 'Red ink');
  const retry = '/sources/' + first.id + '/retry';
  await call(learner, 'POST', retry, {}, 403);
  await call(manager, 'POST', retry, {}, 409);
  const blank = await upload(manager, '  \n', 200);
  await call(manager, 'POST', '/sources/' + blank.id + '/retry', {}, 409);
  console.log('PASS: same-name notebook uploads preserve separate originals and viewer read access');
}
{
  const columns = [{ id: 'title', name: 'Name', type: 'text' }];
  const { database } = await call(manager, 'POST', '/databases', { spaceId, columns, name: 'Schedule' });
  const endpoint = '/databases/' + database.id;
  const { row } = await call(manager, 'POST', endpoint + '/rows', { createPage: false, cells: { title: 'Print proof' } });
  const add = (who, name, status = 200) => call(who, 'PATCH', endpoint,
    { addColumn: { id: randomUUID(), name, type: 'text' } }, status);
  await add(learner, 'Volume', 403);
  await call(learner, 'PATCH', '/rows/' + row.id, { cells: { title: 'Replaced' } }, 403);
  await Promise.all([add(manager, 'Paper'), add(manager, 'Ink')]);
  await add(manager, 'ink', 409);
  const saved = await call(learner, 'GET', endpoint);
  assert.deepEqual(saved.database.schema.map(col => col.name).sort(), ['Ink', 'Name', 'Paper']);
  assert.equal(saved.rows[0].cells.title, 'Print proof');
  console.log('PASS: concurrent database columns preserve rows and reject duplicate names and viewer writes');
}
{
  const endpoint = space + '/code/file';
  const file = { path: 'proof.js', content: 'const sheets = 5;', createOnly: true };
  await call(learner, 'PUT', endpoint, file, 403);
  await call(manager, 'PUT', endpoint, file);
  await call(manager, 'PUT', endpoint, { ...file, content: '' }, 409);
  assert.equal((await call(learner, 'GET', endpoint + '?path=proof.js')).content, file.content);
  await call(manager, 'PUT', endpoint, { path: file.path, content: 'const sheets = 6;' });
  assert.equal((await call(learner, 'GET', endpoint + '?path=proof.js')).content, 'const sheets = 6;');
  const run = space + '/code/run';
  await call(learner, 'POST', run, { code: '1 + 2' }, 403);
  const result = await call(manager, 'POST', run, { code: 'console.log(7 * 6)' });
  assert.deepEqual(result, { logs: ['log: 42'], result: '', ok: true });
  await call(learner, 'POST', '/terminal/exec', { spaceId, command: 'runjs 1 + 2' }, 403);
  const failed = await call(manager, 'POST', '/terminal/exec', { spaceId, command: 'runjs throw Error("Check ink")' });
  assert.equal(failed.output, 'error: Error: Check ink');
  console.log('PASS: new files never overwrite existing ones, editors can still save and viewers can only read');
}
await call(manager, 'PATCH', '/paths/' + clone.id, { title: 'Onboarding v2', items: [{ pageId: v2 }] });
const fresh = await call(learner, 'GET', '/paths/' + clone.id);
assert.equal(fresh.progress.length, 0);
assert.equal(fresh.path.items[0].pageId, v2);
assert.equal((await call(learner, 'GET', url)).progress[0].done, true);
const cp = await newPage('Synthetic sum', '```js\n// checkpoint: Sum | expect: 4\n2 + 2\n```');
const auto = (await call(manager, 'POST', space + '/paths', { title: 'Auto', items: [{ pageId: cp }, { pageId }, { pageId: cp }] })).path;
const run = await call(manager, 'POST', '/pages/' + cp + '/checkpoints/0/run');
assert.deepEqual(run.pathsTicked, [auto.id]);
const checked = await mastery(manager, cp);
assert.equal(checked.state, 'mastered');
assert.equal(checked.source, 'checkpoints');
assert.deepEqual(checked.signals.paths, { done: 2, total: 2 });
assert.equal(await mastery(learner, cp), undefined);
assert.equal((await call(manager, 'GET', '/paths/' + auto.id)).progress[0].done, true);
await checkPath(manager, auto.id, [0, 2], false);
await checkPath(learner, auto.id, [], false);
for (const who of [manager, learner]) {
  assert.deepEqual(await pageLessons(who, cp), [0, 2].map(index => ({
    pathId: auto.id, title: auto.title, total: 3, index, assigned: false, done: who === manager,
  })));
}
await call(manager, 'PATCH', space + '/settings', { settings: { surfaces: { paths: false } } });
assert.deepEqual(await findCourse(learner), []);
assert.equal(await mastery(learner, pageId), undefined);
assert.equal(await pageLessons(learner, cp), undefined);
await call(learner, 'GET', space + '/study-notes', null, 403);
await call(manager, 'GET', url + '/progress/all', null, 403);
await call(learner, 'GET', space + '/practice/plan', null, 403);
await call(manager, 'PATCH', space + '/settings', { settings: { surfaces: { paths: true } } });
// A viewer can keep two private notes on separate occurrences of one page.
{
  const endpoint = space + '/study-notes';
  const detail = (who, index) => call(who, 'GET', endpoint + '?path=' + auto.id + '&index=' + index + '&page=' + cp);
  const write = (text, version, status = 200, extra = {}) => call(learner, 'PUT', endpoint, {
    pathId: auto.id, index: 0, pageId: cp, text, version, ...extra,
  }, status);
  const list = async who => (await call(who, 'GET', endpoint)).notes;
  assert.deepEqual(await detail(learner, 0), { note: null });
  await write('Private idea', null, 400, { userId: manager.user.id });
  await write('Wrong step', null, 404, { index: 1 });
  const create = () => write('Check my sum before the next shift.', null);
  const [first, replay] = await Promise.all([create(), create()]);
  assert.deepEqual(replay, first);
  assert.deepEqual(await detail(learner, 0), first);
  assert.deepEqual(await detail(manager, 0), { note: null });
  assert.deepEqual(await list(manager), []);
  assert.deepEqual(await detail(learner, 2), { note: null });
  const other = await write('Explain the method.', null, 200, { index: 2 });
  const amended = await write('Compare the two totals.', first.note.version);
  assert.deepEqual(await write('Compare the two totals.', first.note.version), amended);
  await write('Stale text', first.note.version, 409);
  await write('', first.note.version, 409);
  const cleared = await write('', amended.note.version);
  assert.equal(cleared.note, null);
  assert.ok(cleared.emptyVersion);
  assert.deepEqual(await write('', amended.note.version), cleared);
  await write(first.note.text, null, 409);
  const fresh = await write('Run the example again.', cleared.emptyVersion);
  await write('', amended.note.version, 409);
  assert.deepEqual(await detail(learner, 0), fresh);
  assert.deepEqual(await detail(learner, 2), other);
  assert.deepEqual((await list(learner)).map(n => n.index), [0, 2]);
  await write('', fresh.note.version);
  await write('', other.note.version, 200, { index: 2 });
  assert.deepEqual(await list(learner), []);
  console.log('PASS: personal study notes, repeated lessons, permissions, edits, deletion and late retries');
}
// Completing a checkpoint in an unassigned course creates a personal next
// step. Assignment moves the same progress into the required work list.
assert.deepEqual((await myTasks(manager)).started, [{
  id: auto.id, title: auto.title, due_date: null, done: 2, total: 3,
  nextPageId: pageId, nextPageTitle: 'Color cards v1', nextIndex: 1,
}]);
assert.equal((await myTasks(learner)).started, undefined);
assert.deepEqual((await findCourse(manager, auto.title)).find(course => course.id === auto.id), {
  kind: 'course', id: auto.id, title: auto.title, total: 3, done: 2,
  nextIndex: 1, nextPageId: pageId, nextPageTitle: 'Color cards v1',
});
assert.ok(!(await findCourse(learner, auto.title)).some(course => course.id === auto.id));
assert.deepEqual(await briefSteps(manager), [[auto.id, pageId, 1]]);
assert.deepEqual(await briefSteps(learner), []);
assert.deepEqual((await teamProgress(auto.id)).lessonCompletions, [0, 0, 0]);
const soon = new Date(Date.now() + 3 * 86400_000).toISOString().slice(0, 10);
await call(manager, 'PATCH', '/paths/' + auto.id + '/assign', { assignees: [manager.user.id], dueDate: soon });
assert.equal((await myTasks(manager)).started, undefined);
assert.deepEqual((await teamProgress(auto.id)).lessonCompletions, [1, 0, 1]);
assert.deepEqual(await briefSteps(manager), [[auto.id, pageId, 1]]);
const [partial] = (await myTasks(manager)).paths;
assert.deepEqual([partial.done, partial.total, partial.nextIndex, partial.nextPageId], [2, 3, 1, pageId]);
const reminders = async who => (await call(who, 'GET', '/notifications')).notifications
  .filter(n => n.type === 'due_soon' && n.payload.pathId === auto.id);
assert.deepEqual((await reminders(manager)).map(n => n.payload), [
  { pathId: auto.id, title: auto.title, spaceId, dueDate: soon, done: 2, total: 3 },
]);
assert.deepEqual(await reminders(learner), []);
await call(manager, 'POST', '/paths/' + auto.id + '/progress', { itemIndex: 1, pageId, done: true });
assert.deepEqual(await reminders(manager), []);
assert.deepEqual((await teamProgress(auto.id)).lessonCompletions, [1, 1, 1]);
assert.deepEqual(await briefSteps(manager), []);
console.log('PASS: personal continuation, role boundaries, brief lesson links and assignment handoff');
// A finished path with an earlier due date must not crowd the next lesson out of a short preview.
const practice = (await call(manager, 'POST', space + '/paths', { title: 'Practice', items: [{ pageId }] })).path;
await call(manager, 'PATCH', '/paths/' + practice.id + '/assign', { assignees: [manager.user.id] });
assert.deepEqual((await myTasks(manager)).paths.map(p => p.id), [practice.id, auto.id]);

// The fenced example and empty checkbox retain their positions but aren't actionable.
const markdown = '- [X] Filed\n\n```md\n- [ ] Example\n```\n\n- [ ]\n* [ ] Sort cards\nSeparate paragraph.';
const checklist = await newPage('Card checklist', markdown);
const personal = (await call(learner, 'GET', '/spaces')).spaces.find(s => s.kind === 'personal');
const outside = (await call(learner, 'POST', '/pages', { spaceId: personal.id, title: 'Private fixture', markdown })).page.id;
const list = await myTasks(learner);
assert.equal(list.completedToday, 1);
const { revision } = list.tasks[0];
assert.match(revision, /^[0-9a-f]{32}$/);
assert.deepEqual(list.tasks, [{ pageId: checklist, pageTitle: 'Card checklist', text: 'Sort cards', index: 3, checked: false, revision }]);
const checklistUrl = '/pages/' + checklist;
const readChecklist = async () => (await call(manager, 'GET', checklistUrl)).page;
assert.equal((await readChecklist()).revision, revision);
const edit = { revision, markdown: markdown.replace('Sort cards', 'Number cards') };
await call(learner, 'PATCH', checklistUrl, edit, 403);
await call(manager, 'PATCH', '/pages/' + outside, edit, 404);
const toggle = (who, overrides = {}, status = 200) => call(who, 'POST', space + '/mytasks/toggle',
  { pageId: checklist, index: 3, checked: true, revision, ...overrides }, status);
await toggle(learner, {}, 403);
await toggle(manager, { pageId: outside }, 404);
await toggle(manager, { index: 1 }, 409);
const saved = await toggle(manager);
assert.deepEqual(await toggle(manager), saved); // retry after a lost response
await call(manager, 'PATCH', checklistUrl, edit, 409); // delayed autosave after a checkbox change
assert.equal((await readChecklist()).markdown, markdown.replace('* [ ]', '* [x]'));
assert.deepEqual((await myTasks(learner)).tasks, []);
const undone = await toggle(manager, { checked: false, revision: saved.revision });
assert.equal(undone.revision, revision);
assert.equal((await readChecklist()).markdown, markdown);
const edited = (await call(manager, 'PATCH', checklistUrl, edit)).page;
assert.equal(edited.markdown, edit.markdown);
assert.equal(edited.revision, (await myTasks(manager)).tasks[0].revision);
assert.deepEqual((await call(manager, 'PATCH', checklistUrl, edit)).page, edited); // lost autosave reply
await toggle(manager, {}, 409);
await call(manager, 'PATCH', checklistUrl, { markdown }); // older client
await call(manager, 'PATCH', checklistUrl, { revision: edited.revision, markdown: edit.markdown }, 409);
assert.equal((await readChecklist()).markdown, markdown);
// Ordinary lists are private practice, including for a read-only learner.
// No edits to the shared page, no checked assignment and no previous
// checkmarks on a replacement set of steps.
{
  const listTasks = (await myTasks(learner)).tasks;
  const heading = 'Begin at the front desk.\n\n## Tour stops';
  const text = heading + '\n\n- The reading room\n- The returns slot\n\nFinish beside the lift.';
  const id = await newPage('Library tour', text);
  const url = space + '/mytasks/checklists';
  const item = url + '/' + id;
  const list = (who = learner) => call(who, 'GET', url);
  const read = (who = learner) => call(who, 'GET', item);
  const mark = (current, change, status = 200) => call(learner, 'PUT', item, {
    version: current.version, revision: current.revision, ...change,
  }, status);
  // The learner's private workspace supplies both isolation checks without
  // another signup in the shared ingress test window.
  await call(manager, 'GET', url.replace(spaceId, personal.id) + '/' + outside, null, 404);
  await call(learner, 'GET', item.replace(spaceId, personal.id), null, 404);
  await call(learner, 'GET', url + '?offset=-1', null, 400);
  await call(learner, 'PUT', item, { listed: true }, 400);
  assert.ok(!(await call(learner, 'GET', url + '/' + checklist)).steps);
  const before = await read();
  const original = (await call(learner, 'GET', '/pages/' + id)).page;
  assert.equal(before.version, original.history_id);
  assert.equal(before.before, heading);
  assert.deepEqual(before.steps, ['The reading room', 'The returns slot']);
  assert.equal(before.after, 'Finish beside the lift.');
  assert.deepEqual(await list(), { items: [], more: false });
  await mark(before, { index: 0, checked: true }, 409);
  await mark(before, { listed: true, steps: ['no'] }, 400);
  await mark(before, { listed: true, version: randomUUID() }, 409);
  const [a,b] = await Promise.all([mark(before, { listed: true }), mark(before, { listed: true })]);
  assert.equal(a.revision, 1);
  assert.deepEqual(a,b);
  assert.equal(a.listed, true);
  assert.deepEqual((await list(manager)).items, []);
  assert.equal((await read(manager)).revision, 0);
  await mark(a, { index: 2, checked: true }, 409);
  const first = await mark(a, { index: 1, checked: true });
  assert.deepEqual(first, await mark(a, { index: 1, checked: true }));
  await mark(a, { index: 0, checked: true }, 409);
  assert.deepEqual(first.checked, [1]);
  assert.deepEqual((await list()).items, [{pageId: id, summary: 'Library tour', total: 2, done: 1}]);
  assert.equal((await call(learner, 'GET', '/pages/' + id)).page.history_id, original.history_id);
  assert.deepEqual((await myTasks(learner)).tasks, listTasks);
  const hidden = await mark(first, { listed: false });
  assert.deepEqual(hidden.checked, [1]);
  assert.deepEqual((await list()).items, []);
  const shown = await mark(hidden, { listed: true });
  const complete = await mark(shown, { index: 0, checked: true });
  assert.deepEqual(complete.checked, [0,1]);
  await call(manager, 'PATCH', '/pages/' + id, { markdown: text.replace('returns slot', 'hold shelf') });
  await mark(complete, { index: 1, checked: false }, 409);
  const stale = await read();
  assert.deepEqual(stale.previous, { total: 2, done: 2, listed: true });
  assert.deepEqual(stale.checked, []);
  assert.ok((await list()).items[0].changed);
  await mark(stale, { listed: true }, 409);
  const fresh = await mark(stale, { listed: true, restart: true });
  assert.deepEqual(fresh, await mark(stale, { listed: true, restart: true }));
  assert.ok(fresh.listed && !fresh.previous);
  assert.deepEqual(fresh.checked, []);
  await call(manager, 'PATCH', '/pages/' + id, { markdown: 'There is no tour today.' });
  const gone = await read();
  assert.ok(!gone.steps && gone.previous.listed);
  await mark(gone, { listed: true, restart: true }, 409);
  await mark(gone, { listed: false });
  assert.deepEqual((await list()).items, []);
  await call(manager, 'DELETE', '/pages/' + id);
  await call(learner, 'GET', item, null, 404);
  console.log('PASS private page checklists, viewers, lost updates, explicit restart and source removal');
}
// A draft belongs in the editor's outline, never in the learner's summary.
const { activity } = await call(manager, 'POST', space + '/h5p/activities', {
  title: 'Draft color exercise', placement: { kind: 'path', id: clone.id },
});
await checkPath(manager, clone.id, [], true, true);
await checkPath(learner, clone.id, [], false);
await call(manager, 'PATCH', '/h5p/activities/' + activity.id, { archived: true });
await checkPath(manager, clone.id, [], true);
// Preview extracts text only. A replay returns the same unassigned path even
// when requests overlap, and each learner controls their own practice times.
{
  const preview = async (who, status = 200, filename = 'Intake.md', content = '# Intake\n## Label\nLabel each card.\n## File\nFile by date.') => {
    const form = new FormData();
    const type = filename.endsWith('.csv') ? 'text/csv' : filename.endsWith('.tsv') ? 'text/tab-separated-values' : 'text/markdown';
    form.append('files', new Blob([content], { type }), filename);
    const result = await fetch(base + space + '/training/preview', {
      method: 'POST', headers: { authorization: 'Bearer ' + who.token }, body: form, redirect: 'error',
    });
    assert.equal(result.status, status);
    return result.json();
  };
  const pages = async () => (await call(manager, 'GET', space + '/pages')).pages.length;
  const beforeSheets = await pages();
  const sheet = '\ufeffLesson title,Lesson text,Lesson note,Question,Answer\r\n' +
    'Open,"Check the ""Returns"" bin,\nthen sign the log.",Ask at the desk.,Which bin?,Returns\r\n' +
    'Close,File the log.,,,';
  await preview(learner, 403, 'Desk.csv', sheet);
  assert.match((await preview(manager, 400, 'Desk.csv', sheet + 'Unpaired')).error, /Row 3/);
  const csv = await preview(manager, 200, 'Desk.csv', sheet);
  assert.equal(csv.title, 'Desk');
  assert.deepEqual(csv.lessons, [
    { title: 'Open', markdown: 'Check the "Returns" bin,\nthen sign the log.', note: 'Ask at the desk.',
      recall: { question: 'Which bin?', answer: 'Returns' } },
    { title: 'Close', markdown: 'File the log.' },
  ]);
  const tsv = await preview(manager, 200, 'Desk.tsv', sheet.replaceAll(',', '\t').replace('bin\t', 'bin,'));
  assert.deepEqual(tsv, csv);
  assert.equal(await pages(), beforeSheets);
  const desk = { requestId: randomUUID(), title: csv.title, lessons: csv.lessons };
  const publishSheet = () => call(manager, 'POST', space + '/training/import', desk);
  const { path: handover } = await publishSheet();
  assert.equal((await publishSheet()).path.id, handover.id);
  assert.equal(handover.items[0].note, csv.lessons[0].note);
  assert.deepEqual(handover.items[0].recall, csv.lessons[0].recall);
  assert.equal((await call(learner, 'GET', '/pages/' + handover.items[0].pageId)).page.markdown, csv.lessons[0].markdown);
  const count = await pages();
  assert.equal(count, beforeSheets + 2);
  console.log('PASS: spreadsheet preview, quoted cells, row errors, role checks and publish replay');
  await preview(learner, 403);
  const { title, lessons } = await preview(manager);
  assert.equal(title, 'Intake');
  assert.deepEqual(lessons.map(l => l.title), ['Label', 'File']);
  assert.equal(await pages(), count);
  lessons[0].note = 'Confirm the label before you file it.';
  lessons[0].recall = { question: 'What needs a label?', answer: 'Every card.' };
  const body = { requestId: randomUUID(), title, lessons };
  const commit = (who, change = {}, status = 200) =>
    call(who, 'POST', space + '/training/import', { ...body, ...change }, status);
  await commit(learner, {}, 403);
  const [{ path: imported }, copy] = await Promise.all([commit(manager), commit(manager)]);
  assert.equal(copy.path.id, imported.id);
  assert.deepEqual(imported.assignees, []);
  await commit(manager, { title: 'Another intake' }, 409);
  assert.equal(await pages(), count + 2);
  const training = '/paths/' + imported.id;
  await call(manager, 'PATCH', training + '/assign', { assignees: [learner.user.id] });
  const pageId = imported.items[0].pageId;
  const complete = done => call(learner, 'POST', training + '/progress', { itemIndex: 0, pageId, done });
  const queue = who => call(who, 'GET', space + '/practice');
  const scoped = (who, id, status = 200) => call(who, 'GET', space + '/practice?path=' + id, null, status);
  assert.equal((await queue(learner)).due, 0);
  const plan = (who, query = '', status = 200) => call(who, 'GET', space + '/practice/plan' + query, null, status);
  assert.deepEqual(await plan(learner), { total: 0, due: 0, again: 0, items: [] });
  await plan(learner, '?page=0', 400);
  await plan(learner, '?userId=' + manager.user.id, 400);
  await plan(learner, '?path=' + randomUUID(), 404);
  await scoped(learner, 'not-a-path', 400);
  await scoped(learner, imported.id + '&path=' + imported.id, 400);
  await scoped(learner, randomUUID(), 404);
  await call(learner, 'GET', '/spaces/' + personal.id + '/practice?path=' + imported.id, null, 403);
  await call(learner, 'PATCH', '/spaces/' + personal.id + '/settings', { settings: { surfaces: { paths: true } } });
  await call(learner, 'GET', '/spaces/' + personal.id + '/practice?path=' + imported.id, null, 404);
  assert.deepEqual(await scoped(learner, imported.id), {
    path: { id: imported.id, title }, otherDue: 0, cards: [], due: 0, upcoming: 0, nextDueAt: null,
  });
  await complete(true);
  const firstRecall = await mastery(learner, pageId);
  assert.equal(firstRecall.state, 'learning');
  assert.deepEqual(firstRecall.signals.practice, { total: 1, rated: 0, again: 0, due: 0, retained: 0 });
  const { cards, due } = await queue(learner);
  assert.equal(due, 1);
  const unreviewed = await plan(learner);
  assert.equal(unreviewed.due, 1);
  assert.equal(unreviewed.items[0].ready, true);
  assert.equal(unreviewed.items[0].lastRating, null);
  assert.equal(unreviewed.items[0].version, undefined);
  assert.equal(cards[0].question, lessons[0].recall.question);
  assert.equal(cards[0].answer, lessons[0].recall.answer);
  assert.deepEqual(cards[0].intervals, { again: 10, good: 1440, easy: 4320 });
  assert.equal((await queue(manager)).due, 0);
  assert.deepEqual((await scoped(learner, imported.id)).cards, cards);
  assert.deepEqual((await scoped(manager, imported.id)).cards, []);
  assert.deepEqual((await myTasks(learner)).practice, { due: 1, upcoming: 0, nextDueAt: null });
  const rate = (who, rating, status = 200) => call(who, 'POST', training + '/practice',
    { index: 0, pageId, version: cards[0].version, rating }, status);
  await rate(manager, 'good', 409);
  const [first, second] = await Promise.all([rate(learner, 'again'), rate(learner, 'again')]);
  assert.deepEqual(first, second);
  await rate(learner, 'good', 409);
  await complete(true);
  const again = await mastery(learner, pageId);
  assert.equal(again.state, 'decaying');
  assert.equal(again.source, 'practice');
  assert.deepEqual(again.signals.practice, { total: 1, rated: 1, again: 1, due: 0, retained: 0 });
  assert.equal(await mastery(manager, pageId), undefined);
  assert.equal((await call(learner, 'GET', space + '/brief')).brief.decaying.some(item => item.pageId === pageId), false);
  assert.deepEqual((await myTasks(learner)).practice, { due: 0, upcoming: 1, nextDueAt: first.dueAt });
  const showAgain = () => plan(learner, '?path=' + imported.id + '&filter=again');
  assert.deepEqual(await showAgain(), {
    path: { id: imported.id, title }, total: 1, due: 0, again: 1,
    items: [{ ...unreviewed.items[0], ready: false, dueAt: first.dueAt, lastRating: 'again' }],
  });
  assert.deepEqual((await plan(manager)).items, []);
  assert.deepEqual((await plan(learner, '?page=2')).items, []);
  // A shared clone keeps source IDs. Preparing a revision is read-only,
  // and creating it changes neither original pages nor existing schedules.
  const revisionUrl = training + '/revision-preview';
  await call(learner, 'GET', revisionUrl, null, 403);
  const template = await call(manager, 'GET', revisionUrl);
  assert.deepEqual(template.lessons, lessons);
  assert.deepEqual(template.warnings, []);
  assert.equal(template.title, title + ' (revision)');
  assert.equal(await pages(), count + 2);
  const revisedBody = {
    requestId: randomUUID(), title: template.title, description: template.description,
    lessons: template.lessons.map((step, i) => i ? step : { ...step, markdown: 'Label and date each card.' }),
  };
  const createRevision = () => call(manager, 'POST', space + '/training/import', revisedBody);
  const { path: revised } = await createRevision();
  assert.equal((await createRevision()).path.id, revised.id);
  assert.equal(await pages(), count + 4);
  assert.notEqual(revised.id, imported.id);
  assert.ok(revised.items.every(step => !imported.items.some(original => original.pageId === step.pageId)));
  assert.deepEqual(revised.assignees, []);
  assert.equal(revised.items[0].note, lessons[0].note);
  assert.deepEqual(revised.items[0].recall, lessons[0].recall);
  assert.equal((await call(manager, 'GET', revisionUrl)).title, title + ' (revision 2)');
  assert.equal((await call(manager, 'GET', '/pages/' + pageId)).page.markdown, lessons[0].markdown);
  assert.equal((await call(manager, 'GET', '/pages/' + revised.items[0].pageId)).page.markdown, revisedBody.lessons[0].markdown);
  assert.equal((await call(learner, 'GET', '/notifications')).notifications.some(n => n.payload.pathId === revised.id), false);
  await checkPath(learner, revised.id, [], false);
  await checkPath(learner, imported.id, [0], false);
  assert.deepEqual((await myTasks(learner)).practice, { due: 0, upcoming: 1, nextDueAt: first.dueAt });
  assert.ok((await call(manager, 'GET', space + '/gradebook.csv')).includes(revised.title));
  await call(manager, 'DELETE', '/pages/' + revised.items[1].pageId);
  await call(manager, 'GET', '/paths/' + revised.id + '/revision-preview', null, 409);
  console.log('PASS: independent revisions, copied questions, original progress, no automatic assignment');

  const revisedStep = done => call(learner, 'POST', '/paths/' + revised.id + '/progress', {
    pageId: revised.items[0].pageId, itemIndex: 0, done,
  });
  await revisedStep(true);
  const original = await scoped(learner, imported.id);
  assert.deepEqual(original, {
    path: { id: imported.id, title }, otherDue: 1, due: 0, upcoming: 1, nextDueAt: first.dueAt, cards: [],
  });
  const mixed = await plan(learner);
  assert.deepEqual(mixed.items.map(row => row.pathId), [revised.id, imported.id]);
  assert.deepEqual((await plan(learner, '?filter=again')).items, (await showAgain()).items);
  const separate = await scoped(learner, revised.id);
  assert.equal(separate.due, 1);
  assert.equal(separate.upcoming, 0);
  assert.equal(separate.nextDueAt, null);
  assert.equal(separate.otherDue, 0);
  assert.deepEqual(separate.cards.map(c => c.pathId), [revised.id]);
  assert.deepEqual((await queue(learner)).cards, separate.cards);
  assert.deepEqual((await myTasks(learner)).practice, { due: 1, upcoming: 1, nextDueAt: first.dueAt });
  const revisionPage = revised.items[0].pageId;
  await call(learner, 'POST', '/paths/' + revised.id + '/practice', {
    index: 0, pageId: revisionPage, version: separate.cards[0].version, rating: 'easy',
  });
  const firstEasy = await mastery(learner, revisionPage);
  assert.equal(firstEasy.state, 'learning');
  assert.equal(firstEasy.signals.practice.retained, 0);
  assert.deepEqual(await mastery(learner, pageId), again);
  await revisedStep(false);
  assert.equal(await mastery(learner, revisionPage), undefined);
  assert.equal((await scoped(learner, imported.id)).otherDue, 0);
  console.log('PASS: path practice, other due counts, unchanged workspace queue and undo');

  // Opt in only for a disposable stack. Exercise the actual server clock
  // without time travel, editing review timestamps, or a shortened interval.
  if (process.env.SET_TEST_REAL_REVIEW === '1') {
    const deadline = Date.parse(first.dueAt);
    const remaining = deadline - Date.now();
    assert.ok(remaining > 0 && remaining <= 615_000, 'Check the local and database clocks');
    console.log('Waiting for one real ten-minute review, due ' + first.dueAt);
    await new Promise(resolve => setTimeout(resolve, Math.max(0, remaining - 10_000)));
    assert.equal((await scoped(learner, imported.id)).due, 0, 'Review released early');
    await new Promise(resolve => setTimeout(resolve, Math.max(0, deadline - Date.now() + 1500)));
    const next = await scoped(learner, imported.id);
    assert.equal(next.due, 1);
    assert.equal((await mastery(learner, pageId)).signals.practice.due, 1);
    assert.equal(next.cards.length, 1);
    assert.notEqual(next.cards[0].version, cards[0].version);
    assert.deepEqual(await rate(learner, 'again'), first);
    await rate(learner, 'easy', 409);
    assert.deepEqual((await queue(learner)).cards, next.cards);
    assert.equal((await myTasks(learner)).practice.due, 1);
    assert.equal((await queue(manager)).due, 0);
    const fresh = { index: 0, pageId, version: next.cards[0].version, rating: 'good' };
    const { dueAt } = await call(learner, 'POST', training + '/practice', fresh);
    assert.equal((await mastery(learner, pageId)).state, 'learning');
    assert.ok(Math.abs(Date.parse(dueAt) - Date.now() - 86_400_000) < 15_000);
    assert.deepEqual((await myTasks(learner)).practice, { due: 0, upcoming: 1, nextDueAt: dueAt });
    assert.equal((await showAgain()).again, 0);
    assert.deepEqual((await showAgain()).items, []);
    assert.equal((await plan(learner)).items[0].lastRating, 'good');
    console.log('PASS: real-time release, late retries, learner isolation and one-day rescheduling');
  }
  await complete(false);
  const undone = await mastery(learner, pageId);
  assert.equal(undone.state, 'learning');
  assert.equal(undone.signals.practice.total, 0);
  console.log('PASS: completion, repeated checkpoints, private mastery, practice retries and undo');
  assert.deepEqual(await plan(learner), { total: 0, due: 0, again: 0, items: [] });
  assert.equal((await myTasks(learner)).practice, undefined);
  assert.deepEqual((await queue(learner)).cards, []);
  await complete(true);
  await rate(learner, 'again', 409);
  await complete(false);
  console.log('PASS: document preview, atomic imports, role boundaries, private practice, concurrent retries and undo');
}
// Two tabs opened the same assignment. Only one edit can win, and a
// retry of the winner must not insert another inbox entry or activity.
{
  const classPath = (await call(manager, 'POST', space + '/paths', { title: 'Class', items: [{ pageId }] })).path;
  const endpoint = '/paths/' + classPath.id + '/assign';
  const expected = { assignees: [], dueDate: null };
  const edits = ['2031-03-10', '2031-03-11'].map(dueDate => ({
    assignees: [learner.user.id, manager.user.id], dueDate, expected,
  }));
  // A learner with Home open needs a signal on both assignment and removal.
  const socket = new WebSocket(`ws://127.0.0.1:${port}/api/ws?token=${encodeURIComponent(learner.token)}`);
  const changes = [];
  let joined = false;
  socket.onmessage = ({ data }) => {
    const msg = JSON.parse(data);
    if (msg.type === 'joined' && msg.spaceId === spaceId) joined = true;
    if (msg.type === 'event' && msg.event.type === 'training_changed') changes.push(msg.event.payload);
  };
  async function waitForMessage(received) {
    const signal = AbortSignal.timeout(5000);
    while (!received()) await once(socket, 'message', { signal });
  }
  await once(socket, 'open', { signal: AbortSignal.timeout(5000) });
  socket.send(JSON.stringify({ type: 'join', spaceId }));
  await waitForMessage(() => joined);
  await call(learner, 'PATCH', endpoint, edits[0], 403);
  await call(manager, 'PATCH', endpoint, { ...edits[0], dueDate: '2031-02-29' }, 400);
  await call(manager, 'PATCH', endpoint, { ...edits[0], assignees: [randomUUID()] }, 400);
  const results = await Promise.all(edits.map(edit => call(manager, 'PATCH', endpoint, edit, [200, 409])));
  assert.equal(results.filter(r => r.ok).length, 1);
  const winner = edits[results.findIndex(r => r.ok)];
  await waitForMessage(() => changes.length > 0);
  await call(manager, 'PATCH', endpoint, { ...winner, assignees: [...winner.assignees].reverse() });
  await call(manager, 'PATCH', endpoint, { ...winner, assignees: [manager.user.id] }, 409);
  const saved = (await call(manager, 'GET', '/paths/' + classPath.id)).path;
  assert.equal(saved.due_date, winner.dueDate);
  assert.deepEqual(saved.assignees, winner.assignees);
  const inbox = (await call(learner, 'GET', '/notifications')).notifications;
  const updates = (await call(manager, 'GET', space + '/activity')).activities;
  for (const events of [inbox, updates]) {
    assert.equal(events.filter(e => e.type === 'assigned' && e.payload.pathId === classPath.id).length, 1);
  }
  await call(manager, 'PATCH', endpoint, { assignees: [], dueDate: null,
    expected: { assignees: [...winner.assignees].reverse(), dueDate: winner.dueDate } });
  await waitForMessage(() => changes.length >= 2);
  socket.close();
  assert.deepEqual(changes, [{}, {}], 'Signal each saved change once without disclosing the roster');
  console.log('PASS: concurrent class assignments, live updates, stale edits and idempotent retries');
}
// A draft stays private even when a second editor belongs to the same team.
{
  const list = space + '/training/drafts';
  const requestId = randomUUID(), item = list + '/' + requestId;
  const unfinished = {
    title: 'Shift notes', description: '', warnings: [], revision: false,
    lessons: [{ title: 'Checklist', markdown: '  Keep the desk log.\n', recall: { question: 'Where?', answer: '' } }],
  };
  const pageCount = async () => (await call(manager, 'GET', space + '/pages')).pages.length;
  const before = await pageCount();
  await call(learner, 'PUT', item, unfinished, 403);
  const save = () => call(manager, 'PUT', item, unfinished);
  const [one, two] = await Promise.all([save(), save()]);
  assert.deepEqual(one, two);
  assert.equal(one.draft.version, 1);
  assert.deepEqual((await call(manager, 'GET', item)).draft.lessons, unfinished.lessons);
  const listing = (await call(manager, 'GET', list)).drafts;
  assert.equal(listing.length, 1);
  assert.equal(listing[0].lessonCount, 1);
  assert.equal(listing[0].lessons, undefined);
  await call(manager, 'PATCH', space + '/members/' + learner.user.id, { role: 'editor' });
  assert.deepEqual((await call(learner, 'GET', list)).drafts, []);
  await call(learner, 'GET', item, null, 404);
  await call(manager, 'PATCH', space + '/members/' + learner.user.id, { role: 'viewer' });

  const lessons = [{ title: 'Checklist', markdown: 'Keep the log by the desk.' }];
  const changed = { ...unfinished, lessons, version: 1 };
  const amend = () => call(manager, 'PUT', item, changed);
  const updated = await amend();
  assert.equal(updated.draft.version, 2);
  assert.deepEqual(await amend(), updated);
  await call(manager, 'PUT', item, { ...changed, title: 'Old tab' }, 409);
  await call(manager, 'DELETE', item + '?version=1', null, 409);
  const publish = (draftVersion, status = 200) => call(manager, 'POST', space + '/training/import',
    { requestId, title: changed.title, lessons, draftVersion }, status);
  await publish(undefined, 409);
  await publish(1, 409);
  assert.equal(await pageCount(), before);
  const [live, retry] = await Promise.all([publish(2), publish(2)]);
  assert.equal(live.path.id, retry.path.id);
  assert.equal(await pageCount(), before + 1);
  assert.deepEqual((await call(manager, 'GET', list)).drafts, []);
  await call(manager, 'GET', item, null, 404);
  await call(manager, 'PUT', item, unfinished, 409);
  await call(manager, 'PUT', item, changed, 409);
  await call(manager, 'DELETE', item + '?version=2', null, 409);
  const remove = list + '/' + randomUUID();
  await call(manager, 'PUT', remove, unfinished);
  await call(manager, 'DELETE', remove + '?version=1');
  await call(manager, 'DELETE', remove + '?version=1');
  await call(manager, 'PUT', remove, unfinished, 409);
  assert.deepEqual((await call(manager, 'GET', list)).drafts, []);
  console.log('PASS: private drafts, resume, stale edits, discarded drafts, publish and retry');
}
console.log('PASS: synthetic assignments, calendar links, roles, progress, step locks, clones, checkpoints, task retries, conflicts, undo and activity visibility');
{
  const url = space + '/knowledge-health';
  const source = await newPage('Fixture index', '[[Card legend|Legend]] and [[Missing tool|Fixture link]]');
  const first = await newPage('Card legend', 'One');
  const second = await newPage('CARD   legend', 'Two');
  const read = async () => (await call(manager, 'GET', url + '?days=180')).groups;
  const findings = await read();
  const item = findings.find(g => g.kind === 'links').items.find(p => p.id === source);
  assert.equal(item.matches, 1);
  assert.equal(item.example, 'Missing tool');
  assert.equal(item.markdown, undefined);
  const duplicates = findings.find(g => g.kind === 'titles').items;
  for (const id of [first, second]) assert.equal(duplicates.find(p => p.id === id).matches, 2);
  await newPage('Missing tool', 'Recovered target');
  assert.ok(!(await read()).find(g => g.kind === 'links')?.items.some(p => p.id === source));
  await call(manager, 'GET', url + '?offset=-1', null, 400);
  await call(manager, 'GET', url + '?days=1', null, 400);
  console.log('PASS: current wiki targets, duplicate titles, scoped knowledge review and rescan');
}

// A starter normally has no open checkboxes. Opting in to shared work
// requires both grants, and replay must not change the first choice.
{
  const base = '/spaces/' + (await call(manager, 'POST', '/spaces', { name: 'Starter task samples' })).space.id;
  await call(manager, 'POST', base + '/invite', { email: learner.user.email, role: 'viewer' });
  const grant = async tasks => {
    const { version, policy } = await call(manager, 'GET', base + '/access');
    await call(manager, 'PUT', base + '/access', {
      version, policy, assignments: [{ id: learner.user.id, roles: [], overrides: { onboarding: true, tasks } }],
    });
  };
  const save = (sampleTasks, status = 200) => call(learner, 'POST', base + '/onboarding/seed',
    { persona: 'team', openPage: 0, sampleTasks }, status);
  const tasks = async who => (await call(who, 'GET', base + '/mytasks')).tasks;
  await grant(false);
  const { taskSamples } = await call(learner, 'GET', base + '/onboarding/starters');
  await save(true, 403);
  await save(['Custom task'], 400);
  assert.deepEqual(await tasks(manager), []);
  await grant(true);
  const [one, two] = await Promise.all([save(true), save(true)]);
  assert.ok(one.pageId && one.pageId === two.pageId && one.seeded !== two.seeded);
  assert.deepEqual(await save(false), { alreadySeeded: true, seeded: false });
  for (const who of [manager, learner]) {
    const rows = await tasks(who);
    assert.deepEqual(rows.map(t => t.text), taskSamples.team);
    assert.ok(rows.every(t => t.pageId === one.pageId));
  }
  await grant(false);
  await save(true, 403);
  console.log('PASS: shared sample tasks, separate grants, concurrent retry and changed preference');
}
