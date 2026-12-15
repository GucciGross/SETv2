import assert from 'node:assert/strict';
import { randomBytes, randomUUID, createHmac } from 'node:crypto';
import test from 'node:test';
import { destination, signature, verify } from '../src/events/delivery.js';

const file = {
  spaceId: randomUUID(), secret: randomBytes(32).toString('hex'),
  url: 'https://receiver.example.test/events', types: ['course.published'],
};

test('event configuration binds workspace, destination, key and filter', () => {
  const { binding } = destination(file);
  for (const change of [
    { spaceId: randomUUID() }, { url: file.url + '/other' }, { secret: randomBytes(32).toString('hex') },
    { types: ['lesson.completed'] },
  ]) assert.notEqual(destination({ ...file, ...change }).binding, binding);
  assert.throws(() => destination({ ...file, types: ['not-supported'] }));
  assert.throws(() => destination({ ...file, secret: 'short' }));
  assert.throws(() => destination({ ...file, url: 'http://127.0.0.1:8080/test' }));
  for (const url of ['http://localhost:8080/hook', 'http://127.1:8080/hook', 'http://example.test/',
    'https://user@example.test/', 'https://example.test/?key=value', 'file:///test']) {
    assert.throws(() => destination({ ...file, url }, true));
  }
  assert.ok(destination({ ...file, url: 'http://127.0.0.1:8080/test' }, true));
});

test('receiver verifies exact bytes, freshness, workspace and event filter', () => {
  const t = destination(file);
  const time = String(Math.floor(Date.now() / 1000));
  const body = JSON.stringify({ version: 1, id: randomUUID(), spaceId: file.spaceId, type: 'course.published' });
  const mac = 'v1=' + createHmac('sha256', file.secret).update(time + '.' + body).digest('hex');
  assert.deepEqual(verify(t, time, mac, body), JSON.parse(body));
  assert.throws(() => verify(t, time, mac, body + ' '));
  const stale = String(Number(time) - 360);
  assert.throws(() => verify(t, stale, signature(t.secret, stale, body), body));
  assert.throws(() => verify(destination({ ...file, spaceId: randomUUID() }), time, mac, body));
  assert.throws(() => verify(destination({ ...file, types: ['lesson.completed'] }), time, mac, body));
});
