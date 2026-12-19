import test from 'node:test';
import assert from 'node:assert/strict';
import { configure, checkRelay } from './relay.mjs';

const target = ['https://cloud.example.org', 'relay.example.org'];
test('Relay opt-in is repeatable and off preserves operator fields and CRLF', () => {
  for (const eol of ['\n', '\r\n']) {
    const original = 'SET_PORT=8081' + eol + '# SET_RELAY_DOMAIN=disabled' + eol;
    const on = configure(original, target);
    assert.equal(configure(on, target), on);
    assert.equal(configure(on, null), original);
    assert.equal(configure(original, null), original);
    assert.throws(() => configure(on, ['https://other.example.org', target[1]]));
    assert.throws(() => configure(original + 'export SET_RELAY_DOMAIN=manual', target));
    assert.throws(() => configure(on.replace('SET_RELAY_CLOUD_URL', 'OTHER_SETTING'), null));
  }
});
test('Relay check validates the Cloud operator and refuses an unexpected listener', async () => {
  const success = async (url, options) => {
    assert.equal(options.redirect, 'error');
    if (url === target[0] + '/api/relay/status') return Response.json({ available: true, domain: target[1] });
    assert.match(url, /^https:\/\/[a-f0-9]{32}\.relay\.example\.org\/$/);
    return new Response(null, {
      status: 403,
      headers: {
        'cache-control': 'no-store',
        'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
      },
    });
  };
  assert.equal(await checkRelay(target[0], success), target[1]);
  for (const url of ['http://localhost', 'https://cloud.example.org/host', 'https://user@cloud.example.org'])
    await assert.rejects(checkRelay(url, success), /trusted HTTPS/);
  await assert.rejects(
    checkRelay(target[0], async () => Response.json({ available: false })),
    /unavailable/,
  );
  await assert.rejects(
    checkRelay(target[0], async () => Response.json({ available: true, domain: 'other/path' })),
    /unavailable/,
  );
  await assert.rejects(
    checkRelay(target[0], async () => Response.json({ available: true, domain: target[1] })),
    /listener/,
  );
});
