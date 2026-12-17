import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { createRelay } from '../src/connect/relay.js';
import { setTimeout as sleep } from 'node:timers/promises';

test('relay binds delivery to the approved connector and rejects reply replay', async (t) => {
  const token = randomBytes(32).toString('hex');
  const id = createHash('sha256').update(token).digest('hex');
  const relay = createRelay([id]);
  t.after(() => relay.close());
  const auth = { authorization: 'Bearer ' + token };
  const path = '/v1/r/' + id;
  const post = (url: string, payload = {}, headers = {}) =>
    relay.inject({ url, method: 'POST', payload, headers });
  assert.equal((await post('/v1/poll')).statusCode, 403);
  assert.equal((await post(path)).statusCode, 503);
  assert.equal((await post(path, {}, { origin: 'https://example.org' })).statusCode, 403);
  const poll = post('/v1/poll', {}, auth).then((r) => r.json());
  const packet = { box: 'opaque' };
  let result;
  for (let tries = 0; tries < 10; tries++) {
    await sleep(5);
    const attempt = post(path, packet).then((r) => r);
    if (await Promise.race([attempt.then((r) => r.statusCode === 503), poll.then(() => false)])) continue;
    result = attempt;
    break;
  }
  assert.ok(result);
  const job = await poll;
  assert.deepEqual(job.packet, packet);
  const payload = { id: job.id, response: { box: 'reply' } };
  assert.equal((await post('/v1/reply', payload)).statusCode, 403);
  assert.equal((await post('/v1/reply', payload, auth)).statusCode, 204);
  assert.deepEqual((await result).json(), payload.response);
  assert.equal((await post('/v1/reply', payload, auth)).statusCode, 404);
});
