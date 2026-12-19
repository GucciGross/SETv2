// Only for an isolated disposable SET. Simulates a Hermes DM with synthetic data.
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
assert.equal(process.env.SET_DISPOSABLE_TEST, '1');
const port = Number(process.env.SET_TEST_PORT);
assert(Number.isInteger(port) && port > 0 && port < 65536);
const base = 'http://127.0.0.1:' + port + '/api';
async function api(user, path, data, method = data ? 'POST' : 'GET', status = 200) {
  const r = await fetch(base + path, {
    method,
    redirect: 'error',
    body: data ? JSON.stringify(data) : undefined,
    headers: {
      ...(user ? { authorization: 'Bearer ' + user.token } : {}),
      ...(data ? { 'content-type': 'application/json' } : {}),
    },
  });
  assert.equal(r.status, status, method + ' ' + path + ' returned ' + r.status);
  return r.json().catch(() => ({}));
}
const register = (name) =>
  api(null, '/auth/register', { name, email: randomUUID() + '@example.test', password: randomUUID() });
const owner = await register('Slack test owner'),
  learner = await register('Slack test learner');
const space = '/spaces/' + (await api(owner, '/spaces', { name: 'Astronomy club' })).space.id;
const spaceId = space.split('/')[2],
  path = space + '/hermes';
const tool = (name, args) => api(owner, '/v1' + space + '/tools/' + name, { arguments: args });
await api(owner, space + '/settings', { settings: { surfaces: { paths: true } } }, 'PATCH');
const title = 'Moon phases',
  markdown = 'The Moon reflects sunlight.';
const page = (await api(owner, '/pages', { spaceId, title, markdown })).page;
const course = (await api(owner, space + '/paths', { title: 'The night sky', items: [{ pageId: page.id }] }))
  .path;
await tool('create_training_exam', {
  title: 'Moonlight',
  items: [
    {
      type: 'mcq',
      question: 'Where does moonlight come from?',
      options: ['City lights', 'The Sun'],
      answerIndex: 1,
    },
  ],
});
await api(owner, space + '/invite', { email: learner.user.email, role: 'viewer' });
const courseUrl = '/v1' + space + '/courses/' + course.id;
const { digest } = await api(owner, courseUrl + '/review');
const { edition } = await api(owner, courseUrl + '/editions', { digest });
const editionUrl = courseUrl + '/editions/' + edition.id;
await api(owner, editionUrl + '/assignments', { assignees: [learner.user.id] }, 'PUT');
await tool('create_training_exam', {
  title: 'Open response',
  items: [
    {
      type: 'open',
      question: 'Why does the Moon appear to change shape?',
      answerReference: 'Private grading reference',
      points: 2,
    },
  ],
});
const grant = async (allowed) => {
  const a = await api(owner, space + '/access');
  await api(
    owner,
    space + '/access',
    {
      version: a.version,
      policy: a.policy,
      assignments: [{ id: learner.user.id, roles: [], overrides: { slackWorkspace: allowed } }],
    },
    'PUT',
  );
};
const team = 'TFIXTURE',
  ts = '1234567890.1234';
async function connect(who, suffix) {
  const member = 'UMEMBER' + suffix,
    channel = 'DCHANNEL' + suffix;
  const { binding, secret } = await api(who, path, { team, member, channel });
  const send = async (event, status = 200) => {
    const nonce = randomUUID(),
      time = Math.floor(Date.now() / 1000),
      body = JSON.stringify({ team, ...event });
    const signature = createHmac('sha256', secret)
      .update([binding, time, nonce, body].join('\n'))
      .digest('hex');
    return api(null, '/hermes/relay', { binding, time, nonce, body, signature }, 'POST', status);
  };
  const cards = [];
  async function next() {
    const { delivery } = await send({ type: 'next' });
    assert.ok(delivery);
    const { id, lease, version, blocks } = delivery;
    assert.equal(delivery.channel, channel);
    assert.equal(delivery.ts, cards.length ? ts : null);
    assert.ok(blocks.length <= 50);
    assert.ok(!JSON.stringify(blocks).includes('answerIndex'));
    await send({ type: 'sent', id, lease, version, ts });
    cards.push(blocks);
    return blocks;
  }
  const choices = () => cards.at(-1).flatMap((b) => b.elements ?? []);
  function click(label) {
    const button = choices().find((b) => b.text.text.includes(label));
    assert.ok(
      button,
      'Missing ' + label + ' among ' + choices().map((b) => b.text.text) + ' on ' + cards.at(-1)[0].text.text,
    );
    const [id, v, i] = button.value.split(':');
    return { type: 'workspace', member, channel, ts, id, version: Number(v), choice: Number(i) };
  }
  const press = async (label, input) => {
    await send({ ...click(label), input });
    return next();
  };
  await api(who, path + '/workspace', {});
  await next();
  return { cards, send, press, click, choices };
}
await api(learner, path + '/workspace', {}, 'POST', 403);
await grant(true);
await api(learner, path, { team, member: 'UMEMBER2', channel: 'CCHANNEL2' }, 'POST', 403);
const student = await connect(learner, '2');
assert(!student.choices().some((b) => b.text.text === 'Review requests'));
await student.press('Documents');
await student.press(title);
assert(!student.choices().some((b) => b.text.text === 'Edit document'));
await student.press('Workspace');
await student.press('Learning paths');
await student.press('Edition 1');
await student.press('Mark complete');
assert.equal((await api(learner, editionUrl)).edition.receipts.length, 1);
assert.equal((await api(learner, '/paths/' + course.id)).progress.length, 0);
const lesson = await student.press('0/1 · The night sky');
assert.ok(JSON.stringify(lesson).includes(markdown));
const done = student.click('Mark complete');
await student.send({ ...done, member: 'UWRONG1' }, 403);
await student.send({ ...done, ts: '1234567891.1234' }, 409);
await student.press('Mark complete');
await student.send(done, 409);
assert.equal((await api(learner, '/paths/' + course.id)).progress[0].done, true);
await student.press('Workspace');
await student.press('Quizzes');
await student.press('Moonlight');
await student.press('The Sun');
const score = await student.press('Submit quiz');
assert.ok(JSON.stringify(score).includes('Score · 1 of 1'));
await student.press('All quizzes');
const question = await student.press('Open response');
assert(!JSON.stringify(question).includes('Private grading reference'));
await student.press('Save answer', 'We see different parts of its sunlit half.');
const submitted = await student.press('Submit quiz');
assert.ok(JSON.stringify(submitted).includes('Submitted for grading'));
await grant(false);
await student.send(student.click('Workspace'), 403);
console.log('PASS signed Slack lessons and quiz grading, DM isolation, retries, viewer and revoked access');
const editor = await connect(owner, '1');
await editor.press('Documents');
await editor.press(title);
await editor.press('Edit document');
const changed = 'The Moon reflects sunlight. Its phases change as it orbits Earth.';
const save = editor.click('Save changes');
await editor.press('Save changes', changed);
await editor.send({ ...save, input: 'Repeated' }, 409);
const current = async () => (await api(owner, '/pages/' + page.id)).page;
assert.equal((await current()).markdown, changed);
await editor.press('Edit document');
await api(
  owner,
  '/pages/' + page.id,
  { revision: (await current()).revision, markdown: 'Concurrent edit' },
  'PATCH',
);
await editor.press('Save changes', 'Stale');
assert.equal((await current()).markdown, 'Concurrent edit');
const proposal = async (name) =>
  tool('request_approval', {
    requestId: randomUUID(),
    summary: name,
    action: {
      tool: 'update_document',
      arguments: {
        documentId: page.id,
        body: { revision: (await current()).revision, markdown: 'Approved update' },
      },
    },
  });
await proposal('Review Moon notes');
await editor.press('Review requests');
await editor.press('Review Moon notes');
await editor.press('Reject');
assert.equal((await current()).markdown, 'Concurrent edit');
await proposal('Final review');
await editor.press('Workspace');
await editor.press('Review requests');
await editor.press('Final review');
await editor.press('Approve');
assert.equal((await current()).markdown, 'Approved update');
await editor.press('End session');
assert.equal(editor.choices().length, 0);
console.log('PASS Slack document edits, stale revision protection, human rejection, approval and session close');
