// Synthetic invitations, procedure approvals and acknowledgements. Loopback disposable stacks only.
const assert = require('node:assert/strict');
const { randomUUID, randomBytes } = require('node:crypto');
const { load, calendar, agenda, offlineClient } = require('./test/harness.cjs');

const port = process.env.SET_TEST_PORT;
if (process.env.SET_DISPOSABLE_TEST !== '1' || !/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535)
  throw Error('Requires SET_DISPOSABLE_TEST=1 and SET_TEST_PORT on an isolated test stack.');
const origin = 'http://127.0.0.1:' + Number(port);
const phone = load('../connect.ts', {
  'react-native': { Platform: { OS: 'ios', isPad: false } },
  'expo-crypto': { getRandomBytes: randomBytes, randomUUID },
  'tweetnacl': { __esModule: true, default: require('tweetnacl') },
  'base64-js': require('base64-js'),
  './servers': {},
}, (url, options) => {
  assert.equal(url, origin + '/api/connect/rpc');
  return fetch(url, options);
});

async function request(user, path, body, method = body ? 'POST' : 'GET') {
  if (user?.connection) return phone.encrypted(user, path, method, body);
  const response = await fetch(origin + '/api' + path, {
    method, redirect: 'error', headers: { 'Content-Type': 'application/json',
      ...(user ? { Authorization: 'Bearer ' + user.token } : {}) }, body: JSON.stringify(body),
  });
  if (!response.ok) throw Object.assign(Error(method + ' ' + path + ' returned ' + response.status),
    { status: response.status });
  return response.json();
}
const intelligence = load('../intelligence.ts', {});
const mobile = load('../learning.ts', {
  '../web/src/lib/homeAgenda': agenda, '../web/src/lib/learningCalendar': calendar, './session': { request },
  './work': load('../work.ts', { '../web/src/lib/learningCalendar': calendar, './session': { request }, './offline': {} }),
  './reading': load('../reading.ts', {}),
  './offline': { cached: async (s, path, project = x => x) => project(await request(s, path)) },
});
const register = name => request(null, '/auth/register', { name, email: randomUUID() + '@example.test', password: randomUUID() });
const question = question => [{ question, options: ['A', 'B'], answerIndex: 0, explanation: 'Use the assigned cart.' }];

async function checkUploads(prefix, owner, reader) {
  function send(user, name, id = randomUUID(), marked = true) {
    const body = new FormData();
    body.append('file', new Blob(['Press proof'], { type: 'text/plain' }), name);
    return fetch(origin + '/api' + prefix + '/files', {
      method: 'POST', redirect: 'error', body, headers: {
        Authorization: 'Bearer ' + user.token, 'Idempotency-Key': id,
        ...(marked ? { 'X-SET-Filename-Encoding': 'percent' } : {}),
      },
    });
  }
  const name = 'Épreuve 50% final%20.txt';
  const encoded = encodeURIComponent(name);
  assert.equal((await send(reader, encoded)).status, 403);
  for (const invalid of ['bad%ZZ', 'bad%00.txt', '..%2Fproof', '..%5Cproof'])
    assert.equal((await send(owner, invalid)).status, 400);
  const key = randomUUID();
  const first = (await (await send(owner, encoded, key)).json()).files[0];
  assert.equal(first.name, name);
  assert.equal((await (await send(owner, encoded, key)).json()).files[0].id, first.id);
  const literal = (await (await send(owner, 'proof%20.txt', randomUUID(), false)).json()).files[0];
  assert.equal(literal.name, 'proof%20.txt');
  assert.equal((await request(owner, prefix + '/files')).files.length, 2);
}

async function checkPrivateNotes(workspace, owner, reader) {
  const space = { id: workspace.id, role: 'owner' };
  const s = { ...owner, origin: 'https://workspace.example.test', userId: owner.user.id };
  const root = '/spaces/' + space.id + '/notes';
  let lose = true;
  const transport = {
    async request(actor, path, body, method) {
      assert.ok(path === root || path.startsWith(root + '/'));
      const res = await request(actor, path, body, method);
      if (lose && body?.requestId) {
        lose = false;
        throw new TypeError('Lost private save receipt');
      }
      return res;
    },
  };
  const { sql, offline } = offlineClient(transport);
  const privateNotes = load('../notes.ts', { './session': transport, './offline': offline, 'expo-crypto': { randomUUID } });
  const { draftFor, prepareNote, savePrivateNote, findNotes, openNote } = privateNotes;
  try {
    const draft = { ...draftFor(s, space), title: 'Swallows', markdown: 'Two nests.\nLeave room.' };
    await assert.rejects(savePrivateNote(s, space, prepareNote(draft)), /Lost private/);
    assert.deepEqual(await offline.drafts(s, space.id), []);
    const [restore] = await offline.privateDrafts(s, space.id);
    const saved = await savePrivateNote(s, space, restore);
    const hits = await findNotes(s, space, 'nests');
    assert.deepEqual(hits.notes.map(n => n.id), [saved.id]);
    await assert.rejects(request(reader, root + '/' + saved.id), { status: 404 });
    assert.equal((await request(reader, root)).notes.length, 0);
    const path = root + '/' + saved.id;
    const original = await openNote(s, space, saved.id);
    const fromPhone = draftFor(s, space, original);
    await request(s, path, { requestId: randomUUID(), baseId: original.baseId, changes: { title: 'Barn swallows' } }, 'PATCH');
    const updated = await savePrivateNote(s, space, prepareNote({ ...fromPhone, markdown: 'Three nests.\nLeave room.' }));
    assert.equal(updated.title, 'Barn swallows');
    assert.equal(updated.markdown, 'Three nests.\nLeave room.');
    const stale = prepareNote({ ...fromPhone, markdown: 'Four nests.\nLeave room.' });
    await assert.rejects(savePrivateNote(s, space, stale), { status: 409 });
    assert.deepEqual(await offline.privateDrafts(s, space.id), [stale]);
    assert.equal((await openNote(s, space, saved.id)).baseId, updated.baseId);
    assert.equal((await request(s, path + '/history')).versions.length, 3);
    await offline.closeOfflineSession(s);
    assert.deepEqual(await offline.privateDrafts({ ...s }, space.id), []);
    console.log('PASS Private mobile capture, retry, separate queues, search, access, two writers and conflict recovery.');
  } finally { sql.close(); }
}

async function checkDraftRetries(space, owner, reader) {
  const editor = { ...owner, origin, userId: owner.user.id };
  const writes = [];
  const committed = new Set();
  const { sql, offline } = offlineClient({
    async request(user, path, body, method) {
      const result = await request(user, path, body, method);
      if (body) {
        // Lose the first reply only after the real server commits each write.
        writes.push(result);
        if (!committed.has(body.requestId)) {
          committed.add(body.requestId);
          throw new TypeError('Reply lost');
        }
      }
      return result;
    },
  });
  try {
    const title = 'Equipment list';
    const capture = '/spaces/' + space + '/capture';
    const note = await offline.enqueue(editor, space, title, 'Two maps');
    const sync = key => offline.syncDraft(editor, space, key);
    assert.equal((await sync(note)).blocked, 0);
    assert.equal(await sync(note), undefined);
    const id = writes[0].page_id;
    assert.equal(writes[0].created, true);
    assert.deepEqual(writes[1], { page_id: id, created: false });
    await assert.rejects(request(reader, capture, { requestId: randomUUID(), title, markdown: 'Denied' }), { status: 403 });
    const path = '/pages/' + id;
    const read = async () => (await request(owner, path)).page;
    const original = await read();
    const edit = (page, text) => offline.queueEdit(editor, space, id, title, text, offline.editBase(page));
    const saved = await edit(original, 'Three maps');
    assert.equal((await sync(saved)).blocked, 0);
    const updated = await read();
    assert.equal(updated.markdown, 'Three maps');
    assert.notEqual(updated.history_id, original.history_id);
    assert.equal(await sync(saved), undefined);
    assert.equal((await read()).history_id, updated.history_id);

    const conflict = await edit(updated, 'Four maps');
    await request(owner, path, { revision: updated.revision, markdown: 'Five maps' }, 'PATCH');
    assert.equal((await sync(conflict)).blocked, 1);
    assert.equal((await sync(conflict)).markdown, 'Four maps');
    assert.equal((await read()).markdown, 'Five maps');
    assert.equal(writes.length, 4);
    assert.deepEqual([...committed], [note, saved]);
    console.log('PASS Mobile retries kept one page and one edit. Viewer writes denied. Stale draft preserved.');
  } finally {
    sql.close();
  }
}

async function checkLiveLesson(prefix, owner, learner, paired) {
  const pages = '/v1' + prefix + '/documents';
  const { id: pageId } = await request(owner, pages, { title: 'Press setup', markdown: 'Use the left tray.' });
  const { path } = await request(owner, prefix + '/paths', {
    title: 'Print a test sheet', items: [{ pageId }, { pageId }, { pageId, note: 'Compare the two prints.' }],
  });
  const base = '/paths/' + path.id;
  const step = async () => (await request(learner, prefix + '/mytasks')).paths.find(p => p.id === path.id);
  await request(owner, base + '/assign', { assignees: [learner.user.id] }, 'PATCH');
  const read = async () => (await request(learner, '/pages/' + pageId + '?lesson=1')).page;
  const first = await read();
  assert.deepEqual(first.lessons.map(l => l.textStep), [true, true, false]);
  const progress = base + '/progress';
  const body = { itemIndex: 0, pageId, expectedHistoryId: first.history_id, done: true };
  await assert.rejects(request(paired, progress, body), { status: 403 });
  await assert.rejects(request(owner, progress, body), { status: 409 });
  await assert.rejects(request(learner, progress, { ...body, itemIndex: 2 }), { status: 409 });
  const original = await request(owner, pages + '/' + pageId);
  await request(owner, pages + '/' + pageId, { revision: original.revision, markdown: 'Use the right tray.' }, 'PATCH');
  await assert.rejects(request(learner, progress, body), { status: 409 });
  assert.equal((await step()).done, 0);
  const revised = await read();
  assert.notEqual(revised.history_id, first.history_id);
  const save = { ...body, expectedHistoryId: revised.history_id };
  for (let i = 0; i < 2; i++) assert.equal((await request(learner, progress, save)).ok, true);
  assert.equal((await step()).done, 1);
  assert.equal((await step()).nextIndex, 1);
  assert.equal((await read()).lessons.find(l => l.index === 0).textStep, false);
  const space = path.space_id;
  const openNext = async user => {
    const home = await mobile.loadHome(user, space);
    const work = home.rows.find(row => row.step?.pathId === path.id);
    return mobile.loadPreview(user, space, work.step);
  };
  assert.equal((await openNext(paired)).completion, undefined);
  const next = await openNext(learner);
  assert.equal(next.completion.index, 1);
  assert.match(next.text, /right tray/);
  assert.equal((await step()).done, 1);
  await mobile.completeStep(learner, space, next);
  assert.equal((await step()).done, 2);
  assert.equal((await openNext(learner)).completion, undefined);
  console.log('PASS Personal text step, stale page, repeated page, duplicate request and paired restrictions.');
}

async function run() {
  assert.equal((await request(null, '/ready')).ok, true);
  assert.equal((await request(null, '/meta')).mobilePush, false, 'Use a test stack with push off.');
  const owner = await register('Phone manager'), reader = await register('Phone reader');
  const token = 'ExpoPushToken[' + randomUUID() + ']';
  await assert.rejects(request(owner, '/mobile/device', { token, enable: true }), { status: 409 });
  assert.equal((await request(owner, '/mobile/device', { token, enable: false })).ok, true);
  console.log('PASS Push off. Registration refused and revocation available.');
  const { space } = await request(owner, '/spaces', { name: 'Device workshop' });
  const prefix = '/spaces/' + space.id;
  const tasks = prefix + '/procedure-tasks';
  const connect = prefix + '/connect';
  await request(owner, prefix + '/settings', { settings: { surfaces: { paths: true } } }, 'PATCH');
  await request(owner, prefix + '/invite', { email: reader.user.email, role: 'viewer' });
  await checkUploads(prefix, owner, reader);
  await checkPrivateNotes(space, owner, reader);
  await checkDraftRetries(space.id, owner, reader);
  const doc = await request(owner, '/v1' + prefix + '/documents', { title: 'Cart choice', markdown: 'Check the cart.' });
  const { path } = await request(owner, prefix + '/paths', { title: 'Returns', items: [{ pageId: doc.id }] });
  const route = '/paths/' + path.id + '/procedure';
  async function assign(markdown) {
    const plan = { markdown, assignees: [reader.user.id], excludeIds: [],
      forms: { immediate: question('Which cart now?'), delayed: question('Which cart later?') } };
    const { digest } = await request(owner, route + '/preview', plan);
    return request(owner, route + '/activate', { plan, digest, requestId: randomUUID() });
  }
  const first = await assign('Select cart A for this return.');
  const { qr } = await request(reader, connect, {});
  // Do not use any advertised transport from the environment.
  const paired = await phone.pair({ ...qr, relay: '', remote: '', local: origin });
  const selected = (await mobile.loadHome(paired, space.id)).rows.find(row => row.kind === 'work');
  assert.equal(selected.procedure.releaseId, first.id);
  const text = await mobile.loadLesson(paired, space.id, selected.procedure);
  assert.match(text.lesson.markdown, /cart A/);
  const call = (path, body) => request(paired, prefix + path, body);
  const search = async () => (await intelligence.lookup(call, 'Search', 'cart choice')).sources
    .find(hit => hit.kind === 'page' && hit.id === doc.id);
  const cited = await search();
  assert.equal(cited.releaseId, first.id);
  const copy = '/v1' + prefix + '/documents/' + doc.id;
  const live = await request(owner, copy);
  await request(owner, copy, { revision: live.revision, markdown: 'Unpublished cart Z.' }, 'PATCH');
  assert.equal((await request(owner, copy)).workingCopy, true);
  const approved = await intelligence.citedPage(call, cited);
  assert.match(approved, /cart A/);
  assert.doesNotMatch(approved, /cart Z/);
  await assert.rejects(intelligence.citedPage(call, { ...cited, releaseId: null }), { status: 409 });
  await assert.rejects(intelligence.citedPage(call, { ...cited, releaseId: randomUUID() }), { status: 409 });
  await assert.rejects(request(paired, '/spaces/' + randomUUID() + '/intelligence/source',
    { id: cited.id, revision: cited.revision, releaseId: first.id }), { status: 403 });
  console.log('PASS Paired search opened the approved revision after a working edit. Wrong releases and workspaces denied.');
  const detail = tasks + '/' + first.id;
  await assert.rejects(mobile.acknowledge(paired, space.id, selected.procedure, text));
  await assert.rejects(request(paired, detail, { stage: 'ack' }), { status: 403 });
  await assert.rejects(request(paired, detail + '/report'), { status: 403 });
  await assert.rejects(request(paired, '/spaces/' + randomUUID() + '/procedure-tasks'), { status: 403 });
  assert.equal((await request(reader, detail)).task.lessonsDone, 0);
  console.log('PASS Encrypted phone reads its assigned lesson. Reports, writes and other workspaces denied.');
  // Use the same learner with an independent, direct synthetic login.
  const learner = { ...reader, origin: 'https://workspace.example.test', userId: reader.user.id };
  const reading = await mobile.loadLesson(learner, space.id, selected.procedure);
  await mobile.acknowledge(learner, space.id, selected.procedure, reading);
  assert.ok((await request(reader, detail)).task.form);
  const data = (await request(paired, detail)).task;
  assert.equal(data.lessonsDone, 1);
  assert.ok(!data.form && !data.feedback);
  assert.equal(JSON.stringify(data).includes('Which cart'), false);
  console.log('PASS Explicit online acknowledgement. Paired read excludes questions and feedback.');
  const [available]=(await request(reader,tasks)).tasks;
  const check=await mobile.openCheck(learner,space.id,available);
  await assert.rejects(mobile.openCheck(paired,space.id,available));
  const draft={stage:'immediate',draft:{version:0,choices:[0]}};
  assert.equal((await mobile.saveChoices(learner,space.id,check,draft)).draft.version,1);
  const resumed=await mobile.openCheck(learner,space.id,available);
  assert.deepEqual(resumed.form.draft,{version:1,choices:[0]});
  assert(!JSON.stringify(await request(paired,detail)).includes('choices'));
  await assert.rejects(mobile.saveChoices({...learner,userId:randomUUID()},space.id,resumed,draft));
  await assert.rejects(mobile.saveChoices(learner,randomUUID(),resumed,draft));
  const answer={stage:'immediate',answers:[0],draftVersion:1};
  const feedback=await mobile.submitChoices(learner,space.id,resumed,answer);
  assert.equal(feedback.items[0].correct,true);
  assert.deepEqual(await mobile.submitChoices(learner,space.id,resumed,answer),feedback);
  await assert.rejects(mobile.submitChoices(paired,space.id,resumed,answer));
  await assert.rejects(mobile.submitChoices(learner,space.id,resumed,{...answer,answers:[1]}),{status:409});
  console.log('PASS Personal decision draft resumed and submitted once. Paired phone and changed identity denied.');
  const replacement = await assign('Select cart B for this return.');
  await assert.rejects(intelligence.citedPage(call, cited), { status: 409 });
  const updated = await search();
  assert.equal(updated.releaseId, replacement.id);
  assert.match(await intelligence.citedPage(call, updated), /cart B/);
  await assert.rejects(mobile.acknowledge(learner, space.id, selected.procedure, reading));
  assert.equal((await request(paired, tasks + '/' + replacement.id)).task.lessonsDone, 0);
  const { rows } = await mobile.loadHome(paired, space.id);
  assert.equal(rows.find(row => row.kind === 'work').procedure.releaseId, replacement.id);
  assert.ok(rows.some(row => row.kind === 'record' && row.detail.includes('Acknowledged')));
  await checkLiveLesson(prefix, owner, learner, paired);
  await request(reader, connect + '/devices/' + paired.connection.device, undefined, 'DELETE');
  await assert.rejects(request(paired, tasks), { status: 401 });
  await assert.rejects(intelligence.citedPage(call, updated), { status: 401 });
  console.log('PASS Active assignment updated. Earlier acknowledgement isolated. Revoked phone denied.');
}
run().catch(error => { console.error(error.message, error.stack.split('\n').slice(1, 3).join('\n')); process.exitCode = 1; });
