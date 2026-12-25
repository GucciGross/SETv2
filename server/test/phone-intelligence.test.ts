import test from 'node:test';
import assert from 'node:assert/strict';
import { phoneIntelligenceRoute } from '../src/connect/intelligence.js';
const check = (path: string, method = 'GET', grant = false, owner = false) =>
  phoneIntelligenceRoute('one', method, '/spaces/one' + path, grant, owner);
test('paired intelligence permissions are allowlisted, workspace scoped and role checked', () => {
  assert.ok(check('/intelligence'));
  assert.ok(check('/intelligence/ask', 'POST'));
  assert.equal(check('/intelligence/source', 'POST'), '/spaces/:spaceId/intelligence/source');
  assert.equal(check('/intelligence/source', 'GET', true, true), undefined);
  assert.equal(check('/intelligence/source?all=1', 'POST', true, true), undefined);
  assert.equal(phoneIntelligenceRoute('one', 'POST', '/spaces/two/intelligence/source', true, true), undefined);
  assert.ok(check('/intelligence/maintenance?offset=50'));
  for (const path of [
    '/intelligence/maintenance?offset=-1',
    '/intelligence/maintenance?offset=0&other=1',
    '/intelligence/../providers',
    '/auth/me',
    '/connect',
  ])
    assert.equal(check(path, 'GET', true, true), undefined);
  assert.equal(phoneIntelligenceRoute('one', 'GET', '/spaces/two/intelligence', true, true), undefined);
  for (const [method, path] of [
    ['GET', '/intelligence/models'],
    ['POST', '/providers'],
    ['POST', '/intelligence/settings'],
    ['POST', '/intelligence/test'],
    ['POST', '/intelligence/configure'],
    ['GET', '/ai/detect-local'],
  ]) {
    assert.equal(check(path, method, false, true), undefined);
    assert.equal(check(path, method, true, false), undefined);
    assert.ok(check(path, method, true, true));
  }
  assert.ok(check('/intelligence/review', 'POST', true));
  assert.equal(check('/intelligence/review', 'POST'), undefined);
});
