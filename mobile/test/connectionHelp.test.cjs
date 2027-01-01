const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness.cjs');
const { connectionProblem, invitationSummary } = load('../connectionHelp.ts', {});

test('QR confirmation identifies only the included origins and keeps the Relay path private', () => {
  const local = 'http://192.168.1.42:8080', remote = 'https://desk.example.test';
  const relay = 'https://relay.example.test/v1/r/' + 'a'.repeat(64);
  assert.equal(invitationSummary({ local, remote, relay, ticket: 'private' }),
    'Local network · ' + local + '\nDirect HTTPS · ' + remote + '\nRelay · https://relay.example.test');
  assert.equal(invitationSummary({ local, remote: '', relay: '' }), 'Local network · ' + local);
  assert.equal(invitationSummary({ local: '', remote: '', relay }), 'Relay · https://relay.example.test');
});

test('invitation failures have different recovery steps from saved device failures', () => {
  assert.match(connectionProblem({ status: 401 }, 'pair'), /new one in Connect iPhone/);
  assert.match(connectionProblem({ status: 401 }, 'reconnect'), /Device access ended/);
  assert.match(connectionProblem({ status: 403 }, 'pair'), /scan the QR code/);
  assert.match(connectionProblem({ status: 403 }, 'reconnect'), /workspace owner/);
  assert.match(connectionProblem({ status: 429 }, 'pair'), /Wait a minute/);
  assert.match(connectionProblem({ status: 400 }, 'pair'), /date and time/);
});

test('lost replies do not imply revocation or suggest repeating an accepted invitation', () => {
  for (const error of [new TypeError('private'), new Error('private'), { status: 503 }, null]) {
    assert.match(connectionProblem(error, 'pair'), /Trusted devices/);
    assert.match(connectionProblem(error, 'paired'), /accepted the invitation/);
    const retry = connectionProblem(error, 'reconnect');
    assert.match(retry, /try opening it again/);
    assert.doesNotMatch(retry, /pair again|access ended|private/);
  }
});
