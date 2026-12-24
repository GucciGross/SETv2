// Only in isolated test containers. Capture a synthetic recipient's link on
// the server filesystem. Never send a request to a mail transport.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';

const env = process.env;
assert.equal(env.SET_DISPOSABLE_TEST, '1');
assert.equal(env.FORWARDEMAIL_API_KEY, 'fixture');
assert.equal(env.SMTP_HOST, '');
assert.match(env.APP_URL, /^https:\/\/127\.0\.0\.1:\d+$/);
const local = globalThis.fetch;
const failed = new Set();
globalThis.fetch = async (url, options) => {
  if (url === 'https://api.forwardemail.net/v1/emails') {
    const { to, text } = JSON.parse(options.body);
    if (to.endsWith('@north.training.example.invalid')) {
      assert.match(to, /^[a-z0-9+-]+@north\.training\.example\.invalid$/);
      const token = text.match(/\/reset\?token=([0-9a-f]{64})/);
      assert.ok(token && text.includes(env.APP_URL + token[0]), 'Expected a local setup or recovery link');
      if (to.startsWith('retry-') && !failed.has(to)) {
        failed.add(to);
        return new Response('Synthetic mail outage', { status: 503 });
      }
      writeFileSync('/tmp/' + to, token[1], { mode: 0o600 });
      return new Response('{}');
    }
    // The Cloud fixture captures the remaining example.invalid deliveries.
    assert.equal(env.NODE_OPTIONS, '--import=/app/cloud-preload.mjs');
  }
  if (env.NODE_OPTIONS !== '--import=/app/cloud-preload.mjs') assert.equal(new URL(url).hostname, '127.0.0.1');
  return local(url, options);
};
