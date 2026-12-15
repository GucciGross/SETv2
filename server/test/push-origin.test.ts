import assert from 'node:assert/strict';
import test from 'node:test';
import { config } from '../src/config.js';
import { notifyUser, vapidPublicKey } from '../src/team/push.js';

test('an assignment can finish without push on a deployment with no canonical origin', async t => {
  const original = config.appUrl;
  t.after(() => { config.appUrl = original; });
  for (const origin of ['', 'invalid', 'file:///example']) {
    config.appUrl = origin;
    assert.equal(vapidPublicKey(), null);
    await notifyUser('10000000-0000-4000-8000-000000000001', { title: 'Assignment', body: 'New path' });
  }
});
