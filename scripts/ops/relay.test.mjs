import test from 'node:test';
import assert from 'node:assert/strict';
import { configure, checkRelay, hostCommand } from './relay.mjs';
import { offlineCommand, sums, verify } from './recover.mjs';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

test('offline recovery uses a dedicated project, a loopback port, no pull and no build', () => {
  const { args, domain, port } = offlineCommand(['up', 'reserve.example.org'], {});
  assert.equal(domain, 'reserve.example.org');
  assert.equal(port, '8790');
  assert.deepEqual(args.slice(0, 3), ['compose', '-p', 'set-relay-recovery']);
  assert.deepEqual(args.slice(5), ['up', '-d', '--no-build', '--pull', 'never', '--wait', 'relay']);
  assert.throws(() => offlineCommand(['up', '*.example.org'], {}));
  assert.throws(() => offlineCommand(['revoke', 'wrong'], {}));
  assert.throws(() => offlineCommand(['up', 'relay.example.org'], { SET_RELAY_PROJECT: 'prod' }));
});

test('verify checks a fixed inventory, an independent checksum and all archive bytes', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'set-kit-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const put = (path, data) => writeFileSync(join(dir, path), data);
  const kit = { version: 1, platform: 'linux/amd64', image: 'set-relay-recovery:' + 'a'.repeat(32), fingerprint: 'b'.repeat(64) };
  put('relay-kit.json', JSON.stringify(kit));
  for (const file of ['recover.mjs', 'relay.mjs', 'README.md', 'Caddyfile.example', 'docker-compose.relay-standalone.yml', 'relay-image.tar'])
    put(file, 'fixture');
  const list = await sums(dir);
  const trusted = createHash('sha256').update(list).digest('hex');
  put('SHA256SUMS', list);
  assert.deepEqual(await verify(dir, trusted), kit);
  put('relay-image.tar', 'damaged');
  await assert.rejects(verify(dir), /checksum mismatch/);
  put('SHA256SUMS', await sums(dir));
  await assert.rejects(verify(dir, trusted), /checksum mismatch/);
  put('SHA256SUMS', list.split('\n').filter(row => !row.includes('.tar')).join('\n'));
  await assert.rejects(verify(dir), /checksum mismatch/);
});

test('the independent operator is isolated from the workspace Compose project', () => {
  const env = { COMPOSE_PROJECT_NAME: 'workspace', SET_RELAY_DOMAIN: 'previous.example.org' };
  const { args, domain } = hostCommand(['up', 'relay.example.org'], env);
  assert.deepEqual(args.slice(0, 5), ['compose', '-p', 'set-relay', '-f', 'docker-compose.relay-standalone.yml']);
  assert.equal(domain, 'relay.example.org');
  assert.deepEqual(hostCommand(['code'], env).args.slice(5), [
    'exec',
    '-T',
    'relay',
    'node',
    'dist/relay/standalone.js',
    'code',
  ]);
  assert.deepEqual(hostCommand(['stop'], env).args.slice(5), ['stop', 'relay']);
  assert.deepEqual(hostCommand(['revoke', 'a'.repeat(32)], env).args.slice(-2), ['revoke', 'a'.repeat(32)]);
  for (const inputs of [
    ['up'],
    ['up', 'https://relay.example.org'],
    ['up', '*.example.org'],
    ['revoke', '../state'],
    ['code', '--env'],
    ['down'],
  ])
    assert.throws(() => hostCommand(inputs, env));
  assert.throws(() => hostCommand(['up', 'relay.example.org'], { SET_RELAY_PROJECT: 'workspace' }));
});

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
  await assert.rejects(checkRelay(target[0], async () => { throw Error('offline'); }), /status endpoint/);
  await assert.rejects(checkRelay(target[0], async url => {
    if (url.startsWith(target[0])) return success(url, { redirect: 'error' });
    throw Error('could not resolve');
  }), /wildcard DNS/);
  await assert.rejects(checkRelay(target[0], async () => new Response('<html>')), /proxy upstream/);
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
