// node --experimental-strip-types --test web/scripts/home-continuation-check.mjs
// With server dependencies installed, Node builds without TypeScript support can use
// (cd server && node --import tsx --test ../web/scripts/home-continuation-check.mjs)
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  capturedNote, captureDestination, homeContinuation, readRecent, recentKey, recentLinks,
} from '../src/lib/recentWork.ts';
import { workspaceLink } from '../src/lib/workspaceLink.ts';
import { captureKey, captureLoad, clearCapturedDraft, restoreCapture, storeCapture } from '../src/notes/capture.ts';

test('Home offers a private capture only in its original workspace, outside stored and assistant history', () => {
  const space = { id: '10000000-0000-4000-8000-000000000001' };
  const base = '/app/space/' + space.id;
  const note = '20000000-0000-4000-8000-000000000002';
  const page = '30000000-0000-4000-8000-000000000003';
  const key = recentKey('reader', space.id);
  // No write methods. Even an injected private route can't become a workspace recent.
  let stored = 'notes/' + note + ',page/' + page;
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true, value: { getItem: k => k === key ? stored : null },
  });
  const receipt = capturedNote('reader', space.id, note);
  const target = base + '/notes/' + note;
  assert.deepEqual(receipt, { key, path: target });
  assert.deepEqual(capturedNote('reader', space.id, note), receipt, 'a confirmed retry gives the same shortcut');
  assert.equal(capturedNote('reader', undefined, note), undefined, 'no capture access');
  assert.equal(workspaceLink(target), target);
  for (const route of [base, base + '/work', base + '/notes/new', base + '/notes/' + page,
    target + '?edition=' + page, target + '#fragment']) {
    assert.deepEqual(captureDestination(receipt, 'reader', space.id, route), { path: target, atNote: false });
  }
  for (const route of [target, target + '/']) {
    assert.deepEqual(captureDestination(receipt, 'reader', space.id, route), { path: target, atNote: true },
      'arriving at the route keeps the receipt until the note loads');
  }
  assert.equal(captureDestination(receipt, 'other', space.id, base), undefined);
  assert.equal(captureDestination(receipt, 'reader', 'other', base), undefined);
  assert.equal(captureDestination(receipt, 'reader', undefined, base), undefined);
  for (const bad of [undefined, 'new', '../work', note + '?share=1', { id: note }])
    assert.equal(capturedNote('reader', space.id, bad), undefined);

  const items = recentLinks(readRecent(key), [{ id: page, title: 'Desk guide' }], []);
  assert.deepEqual(items, [{ kind: 'page', route: 'page/' + page, title: 'Desk guide' }]);
  const state = { captured: true, ready: true, scheduled: false };
  const home = homeContinuation(space, null, undefined, state);
  assert.equal(home.returning, true);
  assert.equal(home.shortcut, null);
  assert.equal(home.relaySettings, base + '/settings?tab=relay');
  const cloud = homeContinuation({ ...space, cloud: {} }, null, undefined, state);
  assert.equal(cloud.relaySettings, undefined);
  assert.equal(cloud.returning, false);
  assert.equal(homeContinuation(space, null, items[0], state).shortcut.url, base + '/page/' + page);

  const task = { source: 'page', url: base + '/page/' + page, action: 'Open Desk guide' };
  assert.equal(homeContinuation(space, task, undefined, state).checklistBelow, true);
  assert.equal(homeContinuation(space, task, items[0], { ...state, captured: false }).checklistBelow, true);
  assert.equal(homeContinuation(space, task, undefined, { ...state, captured: false }).focus, task);
  assert.equal(homeContinuation(space, task, items[0], { ...state, ready: false }).focus, task);
  assert.equal(homeContinuation(space, task, items[0], { ...state, scheduled: true }).focus, task);
  const lesson = { source: 'required', url: task.url + '?path=' + space.id + '&step=2', action: 'Resume lesson' };
  const learning = homeContinuation(space, lesson, items[0], { ...state, scheduled: true });
  assert.equal(learning.focus, lesson);
  assert.equal(learning.shortcut.url, lesson.url);
  const edition = base + '/paths?path=' + page + '&edition=40000000-0000-4000-8000-000000000004';
  assert.equal(homeContinuation(space, { ...lesson, url: edition }, items[0], state).shortcut.url, edition);

  stored = 'paused';
  assert.equal(capturedNote('reader', space.id, note), undefined);
  delete globalThis.localStorage;
  assert.equal(capturedNote('reader', space.id, note), undefined);
});

test('only a completed detail read of the captured note and revision confirms an open', () => {
  const id = '20000000-0000-4000-8000-000000000002';
  const baseId = 'saved-version';
  const note = { id, baseId, archived: false, markdown: 'Shelf label' };
  const read = { loading: false, data: { note } };
  assert.equal(captureLoad(id, baseId, { loading: true }), 'loading');
  assert.equal(captureLoad(id, baseId, { ...read, loading: true }), 'loading');
  assert.equal(captureLoad(id, baseId, { ...read, error: new Error('Offline') }), 'failed');
  assert.equal(captureLoad(id, baseId, { loading: false }), 'failed');
  for (const change of [{ id: '30000000-0000-4000-8000-000000000003' }, { baseId: 'different' },
    { archived: true }, { markdown: undefined }, { id: '' }]) {
    assert.equal(captureLoad(id, baseId, { loading: false, data: { note: { ...note, ...change } } }), 'failed');
  }
  assert.equal(captureLoad(id, baseId, read), 'loaded', 'the same note can succeed on retry');
});

test('a late open only removes the matching private attempt in this tab', t => {
  const drafts = new Map();
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true, value: {
      getItem: key => drafts.get(key) ?? null,
      setItem: (key, value) => drafts.set(key, value),
      removeItem: key => drafts.delete(key),
    },
  });
  t.after(() => { delete globalThis.sessionStorage; });
  const key = captureKey('reader', 'library');
  assert.equal(key, 'set_capture:reader:library');
  const sent = { text: 'Shelf label', attempt: { requestId: 'first' } };
  const others = [captureKey('other', 'library'), captureKey('reader', 'other')];
  for (const k of others) storeCapture(k, sent);
  for (const draft of [
    { text: 'Still writing' },
    { text: 'Next note', attempt: { requestId: 'next' } },
    { text: 'Shared', attempt: { requestId: 'first', inbox: null, time: '09:00' } },
  ]) {
    storeCapture(key, draft);
    clearCapturedDraft(key, 'first');
    assert.deepEqual(restoreCapture(key), draft);
  }
  storeCapture(key, sent);
  assert.equal(drafts.get(key), JSON.stringify(sent), 'the tab draft keeps its existing shape');
  clearCapturedDraft(key, 'first');
  assert.equal(drafts.has(key), false);
  for (const k of others) assert.deepEqual(restoreCapture(k), sent);
});
