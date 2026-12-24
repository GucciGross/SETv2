// Synthetic invitations, procedure approvals and acknowledgements. Loopback disposable stacks only.
const assert = require('node:assert/strict');
const { randomUUID, randomBytes } = require('node:crypto');
const { load, calendar, agenda } = require('./test/harness.cjs');

const port = process.env.SET_TEST_PORT;
if (process.env.SET_DISPOSABLE_TEST !== '1' || !/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535)
  throw Error('Requires SET_DISPOSABLE_TEST=1 and SET_TEST_PORT on an isolated test stack.');
const origin = 'http://127.0.0.1:' + Number(port);
const phone = load('../connect.ts', {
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
  if (!response.ok) throw Error(method + ' ' + path + ' returned ' + response.status);
  return response.json();
}
const mobile = load('../learning.ts', {
  '../web/src/lib/homeAgenda': agenda, '../web/src/lib/learningCalendar': calendar, './session': { request },
  './offline': { cached: async (s, path, project = x => x) => project(await request(s, path)) },
});
const register = name => request(null, '/auth/register', { name, email: randomUUID() + '@example.test', password: randomUUID() });
const question = question => [{ question, options: ['A', 'B'], answerIndex: 0, explanation: 'Use the assigned cart.' }];

async function run() {
  assert.equal((await request(null, '/ready')).ok, true);
  const owner = await register('Phone manager'), reader = await register('Phone reader');
  const { space } = await request(owner, '/spaces', { name: 'Device workshop' });
  const prefix = '/spaces/' + space.id;
  const tasks = prefix + '/procedure-tasks';
  const connect = prefix + '/connect';
  await request(owner, prefix + '/settings', { settings: { surfaces: { paths: true } } }, 'PATCH');
  await request(owner, prefix + '/invite', { email: reader.user.email, role: 'viewer' });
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
  const detail = tasks + '/' + first.id;
  await assert.rejects(mobile.acknowledge(paired, space.id, selected.procedure, text));
  await assert.rejects(request(paired, detail, { stage: 'ack' }), { status: 403 });
  await assert.rejects(request(paired, detail + '/report'), { status: 403 });
  await assert.rejects(request(paired, '/spaces/' + randomUUID() + '/procedure-tasks'), { status: 403 });
  assert.equal((await request(reader, detail)).task.lessonsDone, 0);
  console.log('PASS Encrypted phone reads its assigned lesson. Reports, writes and other workspaces denied.');
  // Use the same learner with an independent, direct synthetic login.
  const learner = { ...reader, origin: 'https://workspace.example.test' };
  const reading = await mobile.loadLesson(learner, space.id, selected.procedure);
  await mobile.acknowledge(learner, space.id, selected.procedure, reading);
  assert.ok((await request(reader, detail)).task.form);
  const data = (await request(paired, detail)).task;
  assert.equal(data.lessonsDone, 1);
  assert.ok(!data.form && !data.feedback);
  assert.equal(JSON.stringify(data).includes('Which cart'), false);
  console.log('PASS Explicit online acknowledgement. Paired read excludes questions and feedback.');
  const replacement = await assign('Select cart B for this return.');
  await assert.rejects(mobile.acknowledge(learner, space.id, selected.procedure, reading));
  assert.equal((await request(paired, tasks + '/' + replacement.id)).task.lessonsDone, 0);
  const { rows } = await mobile.loadHome(paired, space.id);
  assert.equal(rows.find(row => row.kind === 'work').procedure.releaseId, replacement.id);
  assert.ok(rows.some(row => row.kind === 'record' && row.detail.includes('Acknowledged')));
  await request(reader, connect + '/devices/' + paired.connection.device, undefined, 'DELETE');
  await assert.rejects(request(paired, tasks), { status: 401 });
  console.log('PASS Active assignment updated. Earlier acknowledgement isolated. Revoked phone denied.');
}
run().catch(error => { console.error(error.message, error.stack.split('\n').slice(1, 3).join('\n')); process.exitCode = 1; });
