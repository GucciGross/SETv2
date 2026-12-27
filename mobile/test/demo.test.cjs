const test = require('node:test');
const assert = require('node:assert/strict');
const { load, agenda } = require('./harness.cjs');

function client(inExpoGo) {
  return load('../demo.ts', {
    expo: { isRunningInExpoGo: () => inExpoGo },
    'expo-constants': { default: { executionEnvironment: inExpoGo ? 'bare' : 'storeClient' } },
  });
}

test('only Expo Go offers the demo, even when a development build reports storeClient', () => {
  assert.equal(client(true).go, true);
  assert.equal(client(false).go, false);
});

test('the demo keeps a new page and its edits until sign-out', () => {
  const { preview } = client(true);
  const pages = () => preview('/spaces/demo/pages', undefined, 'GET').pages;
  const original = pages();
  preview('/spaces/demo/capture', { requestId: 'proof', title: 'Proof', markdown: 'First' }, 'POST');
  const { page } = preview('/pages/proof', undefined, 'GET');
  preview('/pages/proof?markdownOnly=1', { revision: page.revision, markdown: 'Second' }, 'PATCH');
  assert.equal(pages().find(item => item.id === 'proof').markdown, 'Second');
  preview('/auth/logout', {}, 'POST');
  assert.deepEqual(pages(), original);
});

test('the demo path advances only the lesson shown, survives reopening and resets on exit', () => {
  const { preview, finishDemoLesson } = client(true);
  const tasks = () => preview('/spaces/demo/mytasks', undefined, 'GET');
  const path = () => tasks().paths[0];
  const home = () => agenda.homeAgenda('demo', tasks());
  const first = path();
  assert.equal(first.done, 0);
  assert.equal(first.total, 2);
  const secondId = preview('/spaces/demo/pages', undefined, 'GET').pages.find(p => p.id !== first.nextPageId).id;
  preview('/pages/' + first.nextPageId, undefined, 'GET');
  assert.equal(finishDemoLesson(secondId), false);
  assert.equal(path().done, 0);
  assert.equal(finishDemoLesson(first.nextPageId), true);
  assert.equal(finishDemoLesson(first.nextPageId), false);
  assert.equal(path().nextPageId, secondId);
  assert.equal(path().nextIndex, 1);
  assert.equal(home().finished, 0);
  assert.equal(finishDemoLesson(secondId), true);
  assert.equal(home().required.length, 0);
  assert.equal(home().finished, 1);
  assert.equal(path().nextPageId, null);
  preview('/auth/logout', {}, 'POST');
  assert.deepEqual(path(), first);
  assert.equal(client(false).finishDemoLesson(first.nextPageId), false);
});

test('demo activity opens the saved page and separates personal edits from the sample agent', () => {
  const { preview } = client(true);
  const activity = (filter = '') => preview('/spaces/demo/activity?limit=100' + filter, undefined, 'GET').activities;
  const sample = activity();
  assert.equal(sample[0].type, 'agent_edit');
  const open = event => preview('/pages/' + event.payload.pageId, undefined, 'GET').page;
  assert.equal(open(sample[0]).title, sample[0].payload.title);
  const draft = { requestId: 'proof', title: 'Proof', markdown: 'First' };
  for (let i = 0; i < 2; i++) preview('/spaces/demo/capture', draft, 'POST');
  assert.equal(activity()[0].type, 'page_created');
  preview('/pages/proof?markdownOnly=1', { revision: '1', markdown: 'Second' }, 'PATCH');
  assert.throws(() => preview('/pages/proof', { revision: '1', markdown: 'Old' }, 'PATCH'));
  assert.deepEqual(activity().map(e => e.type), ['page_updated', 'page_created', 'agent_edit']);
  assert.equal(open(activity()[0]).markdown, 'Second');
  assert.deepEqual(activity('&type=agent_edit'), sample);
  preview('/auth/logout', {}, 'POST');
  assert.deepEqual(activity(), sample);
});
